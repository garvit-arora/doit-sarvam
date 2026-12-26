// Gapless linear16 player for streaming Bulbul replies.
// Schedules PCM as soon as the first chunk arrives so speech starts before synthesis finishes.

export class PcmTtsPlayer {
  private ctx: AudioContext | null = null
  private sources: AudioBufferSourceNode[] = []
  private leftover = new Uint8Array(0)
  private nextTime = 0
  private sampleRate = 24000
  private playId = 0
  playingUntil = 0

  async start(sampleRate: number, playId: number): Promise<void> {
    this.stop()
    this.playId = playId
    this.sampleRate = sampleRate || 24000
    const ctx = await this.ensure()
    this.nextTime = ctx.currentTime + 0.015
    this.playingUntil = performance.now() + 400
  }

  async push(pcm: Uint8Array, playId: number): Promise<void> {
    if (playId !== this.playId || pcm.length === 0) return
    const ctx = await this.ensure()
    const merged = new Uint8Array(this.leftover.length + pcm.length)
    merged.set(this.leftover, 0)
    merged.set(pcm, this.leftover.length)
    const even = merged.length - (merged.length % 2)
    this.leftover = merged.subarray(even)
    if (even < 2) return

    const samples = even / 2
    const floats = new Float32Array(samples)
    const view = new DataView(merged.buffer, merged.byteOffset, even)
    for (let i = 0; i < samples; i++) {
      floats[i] = view.getInt16(i * 2, true) / 32768
    }

    const buffer = ctx.createBuffer(1, samples, this.sampleRate)
    buffer.copyToChannel(floats, 0)
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(ctx.destination)
    const startAt = Math.max(this.nextTime, ctx.currentTime + 0.005)
    source.start(startAt)
    this.nextTime = startAt + buffer.duration
    this.sources.push(source)
    source.onended = () => {
      this.sources = this.sources.filter((item) => item !== source)
    }
    this.playingUntil = performance.now() + Math.max(0, this.nextTime - ctx.currentTime) * 1000 + 340
  }

  finish(playId: number): void {
    if (playId !== this.playId) return
    const ctx = this.ctx
    if (!ctx) {
      this.playingUntil = performance.now() + 340
      return
    }
    this.playingUntil = performance.now() + Math.max(0, this.nextTime - ctx.currentTime) * 1000 + 340
  }

  stop(): void {
    for (const source of this.sources) {
      try {
        source.stop()
      } catch {
        // already stopped
      }
    }
    this.sources = []
    this.leftover = new Uint8Array(0)
    this.nextTime = 0
    this.playingUntil = 0
  }

  private async ensure(): Promise<AudioContext> {
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioContext()
    }
    if (this.ctx.state !== 'running') await this.ctx.resume()
    return this.ctx
  }
}

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}
