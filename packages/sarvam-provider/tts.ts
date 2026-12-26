// Low-latency Bulbul TTS helpers for DOIT.
// HTTP streaming returns linear16 PCM so playback can start on the first chunk.

export const TTS_STREAM_SAMPLE_RATE = 24000
export const TTS_STREAM_CODEC = 'linear16'
export const TTS_DEFAULT_MODEL = 'bulbul:v4-flash'
export const TTS_FALLBACK_MODEL = 'bulbul:v3'

export type TtsLanguage = 'hi-IN' | 'en-IN'

export interface TtsRequestOptions {
  language?: string
  speaker?: string
  pace?: number
  model?: string
}

export function normalizeTtsModel(model?: string): string {
  const value = (model || '').trim()
  if (value === 'bulbul:v3' || value === 'bulbul:v4-flash') return value
  return TTS_DEFAULT_MODEL
}

export function speakerForTts(model: string, language?: string, speaker?: string): string {
  if (speaker && speaker.trim()) return speaker.trim()
  if (normalizeTtsModel(model) === 'bulbul:v3') return 'shubh'
  return language === 'hi-IN' ? 'shubh_enhi_companion' : 'shubh_enhi_companion'
}

export function buildTtsPayload(text: string, options: TtsRequestOptions = {}, stream = false): Record<string, unknown> {
  const model = normalizeTtsModel(options.model)
  const language = options.language === 'hi-IN' ? 'hi-IN' : 'en-IN'
  return {
    text: text.trim(),
    language_code: language,
    speaker: speakerForTts(model, language, options.speaker),
    pace: options.pace ?? 1.08,
    model,
    speech_sample_rate: stream ? TTS_STREAM_SAMPLE_RATE : TTS_STREAM_SAMPLE_RATE,
    output_audio_codec: stream ? TTS_STREAM_CODEC : 'wav',
    enable_preprocessing: false
  }
}

export function ttsStreamEndpoint(baseUrl: string, viaGateway: boolean): string {
  const root = baseUrl.replace(/\/+$/, '')
  return viaGateway ? `${root}/v1/tts/stream` : `${root}/text-to-speech/stream`
}

export function ttsRestEndpoint(baseUrl: string, viaGateway: boolean): string {
  const root = baseUrl.replace(/\/+$/, '')
  return viaGateway ? `${root}/v1/tts` : `${root}/text-to-speech`
}

export function isJsonAudioError(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false
  const first = bytes[0]
  return first === 0x7b || first === 0x5b
}

export function concatPcm(leftover: Uint8Array, chunk: Uint8Array): { frames: Uint8Array; rest: Uint8Array } {
  const merged = new Uint8Array(leftover.length + chunk.length)
  merged.set(leftover, 0)
  merged.set(chunk, leftover.length)
  const even = merged.length - (merged.length % 2)
  return {
    frames: merged.subarray(0, even),
    rest: merged.subarray(even)
  }
}
