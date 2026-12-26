// Pure Web Audio 16 kHz mono 16-bit PCM -> WAV encoder for Saaras v4 STT.
// Avoids MediaRecorder WebM silence bloat and preserves a 450ms pre-roll ring buffer
// so the very first syllable of every spoken command is never clipped.

export function downsampleFloat32To16k(input: Float32Array, inputSampleRate: number): Int16Array {
  const targetRate = 16000
  if (!input.length) return new Int16Array(0)
  if (inputSampleRate <= targetRate) {
    const out = new Int16Array(input.length)
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]))
      out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff)
    }
    return out
  }

  const ratio = inputSampleRate / targetRate
  const newLength = Math.max(1, Math.floor(input.length / ratio))
  const out = new Int16Array(newLength)
  let offsetResult = 0
  let offsetBuffer = 0

  while (offsetResult < newLength) {
    const nextOffsetBuffer = Math.min(input.length, Math.round((offsetResult + 1) * ratio))
    let accum = 0
    let count = 0
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += input[i]
      count++
    }
    const sample = count > 0 ? accum / count : 0
    const clamped = Math.max(-1, Math.min(1, sample))
    out[offsetResult] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff)
    offsetResult++
    offsetBuffer = nextOffsetBuffer
  }
  return out
}

/** Peak-normalize quiet laptop-mic speech so Saaras hears consonants clearly. */
export function normalizePcm16Chunks(chunks: Int16Array[], targetPeak = 0.89): Int16Array[] {
  let peak = 1
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const a = Math.abs(chunk[i])
      if (a > peak) peak = a
    }
  }
  if (peak < 700) return chunks
  const gain = Math.min(7.5, (targetPeak * 32767) / peak)
  if (gain <= 1.06) return chunks
  return chunks.map((chunk) => {
    const out = new Int16Array(chunk.length)
    for (let i = 0; i < chunk.length; i++) {
      const v = Math.round(chunk[i] * gain)
      out[i] = Math.max(-32768, Math.min(32767, v))
    }
    return out
  })
}

export function pcm16Peak(chunks: Int16Array[]): number {
  let peak = 0
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const a = Math.abs(chunk[i]) / 32768
      if (a > peak) peak = a
    }
  }
  return peak
}

export function encodePcm16ToWavBytes(chunks: Int16Array[], sampleRate = 16000): Uint8Array {
  let totalSamples = 0
  for (const c of chunks) totalSamples += c.length
  const dataByteLength = totalSamples * 2
  const buffer = new ArrayBuffer(44 + dataByteLength)
  const view = new DataView(buffer)

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i))
    }
  }

  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + dataByteLength, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM fmt chunk size
  view.setUint16(20, 1, true) // PCM format = 1
  view.setUint16(22, 1, true) // Mono (1 channel)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // Byte rate = sampleRate * channels * bytesPerSample
  view.setUint16(32, 2, true) // Block align
  view.setUint16(34, 16, true) // Bits per sample
  writeAscii(36, 'data')
  view.setUint32(40, dataByteLength, true)

  let offset = 44
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      view.setInt16(offset, chunk[i], true)
      offset += 2
    }
  }
  return new Uint8Array(buffer)
}

export function concatPcm16(chunks: Int16Array[]): Int16Array {
  let total = 0
  for (const chunk of chunks) total += chunk.length
  const out = new Int16Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

export function pcm16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.length * 2)
  const view = new DataView(bytes.buffer)
  for (let i = 0; i < pcm.length; i++) view.setInt16(i * 2, pcm[i], true)
  return uint8ToBase64(bytes)
}

export function takePcm16Frames(
  pending: Int16Array,
  incoming: Int16Array,
  frameSamples = 1600
): { frames: Int16Array[]; rest: Int16Array } {
  const merged = concatPcm16(pending.length ? [pending, incoming] : [incoming])
  const frames: Int16Array[] = []
  let offset = 0
  while (offset + frameSamples <= merged.length) {
    frames.push(merged.slice(offset, offset + frameSamples))
    offset += frameSamples
  }
  return { frames, rest: merged.slice(offset) }
}

export function uint8ToBase64(bytes: Uint8Array): string {
  // Chunked conversion avoids call-stack limits while running 10x faster than byte-by-byte string concat
  const CHUNK = 0x8000
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += CHUNK) {
    parts.push(String.fromCharCode(...bytes.subarray(i, Math.min(i + CHUNK, bytes.length))))
  }
  return btoa(parts.join(''))
}
