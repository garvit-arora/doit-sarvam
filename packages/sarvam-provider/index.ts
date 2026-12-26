// Sarvam-native AI provider adapter for DOIT.
// Uses verified Sarvam AI endpoints & model IDs (no OpenAI/Anthropic/Gemini/OpenRouter exposed).

import type { SarvamConnectionState } from '../shared/types'
import { getGatewayToken, getGatewayUrl } from '../gateway-client'
import {
  TTS_DEFAULT_MODEL,
  TTS_FALLBACK_MODEL,
  TTS_STREAM_SAMPLE_RATE,
  buildTtsPayload,
  isJsonAudioError,
  normalizeTtsModel,
  ttsRestEndpoint,
  ttsStreamEndpoint
} from './tts'

export {
  DOIT_STT_KEYTERMS,
  RealtimeSttSession,
  buildRealtimeSttUrl,
  parseRealtimeSttMessage
} from './realtimeStt'
export type { RealtimeSttEvent, RealtimeSttHandlers } from './realtimeStt'
export {
  TTS_DEFAULT_MODEL,
  TTS_FALLBACK_MODEL,
  TTS_STREAM_CODEC,
  TTS_STREAM_SAMPLE_RATE,
  buildTtsPayload,
  concatPcm,
  normalizeTtsModel,
  speakerForTts,
  ttsRestEndpoint,
  ttsStreamEndpoint
} from './tts'

export interface SarvamProviderConfig {
  baseUrl: string
  gatewayUrl?: string
  apiKey?: string
  chatModel: string
  fastModel: string
  visionModel: string
  sttModel: string
  ttsModel: string
}

export class SarvamProvider {
  public config: SarvamProviderConfig
  private shortLivedToken: { token: string; expiresAt: number } | null = null
  private ttsStreamUnavailable = false
  private ttsModelOverride = ''

  constructor(partial?: Partial<SarvamProviderConfig>) {
    this.config = {
      baseUrl: (partial?.baseUrl || process.env.SARVAM_BASE_URL || 'https://api.sarvam.ai').replace(/\/+$/, ''),
      gatewayUrl: partial?.gatewayUrl || process.env.DOIT_GATEWAY_URL || '',
      apiKey: partial?.apiKey || process.env.SARVAM_API_KEY || '',
      chatModel: partial?.chatModel || process.env.SARVAM_CHAT_MODEL || 'sarvam-105b-conversations',
      fastModel: partial?.fastModel || 'sarvam-105b-conversations',
      visionModel: partial?.visionModel || process.env.SARVAM_VISION_MODEL || 'sarvam-vision',
      sttModel: partial?.sttModel || process.env.SARVAM_STT_MODEL || 'saaras:v4',
      ttsModel: normalizeTtsModel(partial?.ttsModel || process.env.SARVAM_TTS_MODEL || TTS_DEFAULT_MODEL)
    }
  }

  getConnectionState(): SarvamConnectionState {
    if (this.config.apiKey && this.config.apiKey.trim().length > 6) return 'connected'
    if (this.shortLivedToken && this.shortLivedToken.expiresAt > Date.now()) return 'connected'
    if (this.config.gatewayUrl || getGatewayUrl()) return 'connected'
    return 'offline-demo'
  }

  usesGateway(): boolean {
    const localKey = (this.config.apiKey || '').trim()
    return Boolean(this.config.gatewayUrl || getGatewayUrl()) && localKey.length <= 6
  }

  /**
   * Resolves a developer-managed API key (local .env or short-lived token from DOIT gateway).
   * Raw keys are never exposed to the renderer process.
   */
  async resolveApiKey(): Promise<string> {
    return this.resolveCredential()
  }

  private async resolveCredential(): Promise<string> {
    if (this.config.apiKey && this.config.apiKey.trim().length > 6) {
      return this.config.apiKey.trim()
    }
    if (this.shortLivedToken && this.shortLivedToken.expiresAt > Date.now() + 5000) {
      return this.shortLivedToken.token
    }
    const gatewayUrl = this.config.gatewayUrl || getGatewayUrl()
    if (gatewayUrl) {
      const token = await getGatewayToken(gatewayUrl)
      this.shortLivedToken = { token, expiresAt: Date.now() + 295_000 }
      return token
    }
    throw new Error('NO_SARVAM_CREDENTIAL')
  }

  private gatewayBase(): string {
    return (this.config.gatewayUrl || getGatewayUrl()).replace(/\/+$/, '')
  }

  async chat(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    options: { fast?: boolean; temperature?: number; maxTokens?: number; signal?: AbortSignal } = {}
  ): Promise<{ content: string; model: string; live: boolean }> {
    const key = await this.resolveCredential()
    const model = options.fast ? this.config.fastModel : this.config.chatModel
    const viaGateway = this.usesGateway()
    const endpoint = viaGateway ? `${this.gatewayBase()}/v1/chat` : `${this.config.baseUrl}/v2/chat/completions`

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: viaGateway
        ? {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${key}`
          }
        : {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${key}`,
            'api-subscription-key': key
          },
      body: JSON.stringify({
        model,
        temperature: options.temperature ?? 0.2,
        max_tokens: options.maxTokens ?? 1024,
        messages
      }),
      signal: options.signal
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      throw new Error(`Sarvam Chat HTTP ${res.status}: ${errText.slice(0, 200)}`)
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | null; reasoning_content?: string | null } }>
    }
    const msg = data.choices?.[0]?.message
    return {
      content: (msg?.content || msg?.reasoning_content || '').trim(),
      model,
      live: true
    }
  }

  async transcribe(
    audioBuffer: Buffer,
    mimeType = 'audio/webm',
    languageCode = 'unknown',
    signal?: AbortSignal,
    extra?: { mode?: 'transcribe' | 'codemix' | 'verbatim'; keyterms?: string[] }
  ): Promise<{ transcript: string; languageCode: string; languageProbability: number | null; live: boolean }> {
    const key = await this.resolveCredential()
    const viaGateway = this.usesGateway()
    const endpoint = viaGateway ? `${this.gatewayBase()}/v1/stt` : `${this.config.baseUrl}/speech-to-text`
    // Strip codec suffixes like ";codecs=opus" because Sarvam rejects parameterized MIME types
    const cleanMime = (mimeType || 'audio/webm').split(';')[0].trim().toLowerCase()
    const safeMime = cleanMime.includes('wav')
      ? 'audio/wav'
      : cleanMime.includes('ogg')
      ? 'audio/ogg'
      : cleanMime.includes('mp4')
      ? 'audio/mp4'
      : 'audio/webm'
    const ext = safeMime === 'audio/wav' ? 'wav' : safeMime === 'audio/ogg' ? 'ogg' : safeMime === 'audio/mp4' ? 'mp4' : 'webm'
    const form = new FormData()
    const blob = new Blob([new Uint8Array(audioBuffer)], { type: safeMime })
    form.append('file', blob, `voice.${ext}`)
    form.append('model', this.config.sttModel)
    form.append('mode', extra?.mode || 'transcribe')
    form.append('language_code', languageCode && languageCode !== 'unknown' ? languageCode : 'unknown')
    if (extra?.keyterms && extra.keyterms.length > 0) {
      form.append('keyterms', JSON.stringify(extra.keyterms.slice(0, 50)))
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: viaGateway ? { Authorization: `Bearer ${key}` } : { 'api-subscription-key': key },
      body: form,
      signal
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      throw new Error(`Sarvam STT HTTP ${res.status}: ${errText.slice(0, 200)}`)
    }

    const data = (await res.json()) as {
      transcript?: string
      language_code?: string
      language_probability?: number | null
    }
    return {
      transcript: (data.transcript || '').trim(),
      languageCode: data.language_code || languageCode,
      languageProbability: typeof data.language_probability === 'number' ? data.language_probability : null,
      live: true
    }
  }

  private ttsHeaders(key: string, viaGateway: boolean): Record<string, string> {
    return viaGateway
      ? {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`
        }
      : {
          'Content-Type': 'application/json',
          'api-subscription-key': key
        }
  }

  private ttsRoot(viaGateway: boolean): string {
    return viaGateway ? this.gatewayBase() : this.config.baseUrl
  }

  async speak(
    text: string,
    options: { language?: string; speaker?: string; pace?: number; signal?: AbortSignal; model?: string } = {}
  ): Promise<{ base64Wav: string; model: string; live: boolean }> {
    const key = await this.resolveCredential()
    const viaGateway = this.usesGateway()
    const model = normalizeTtsModel(options.model || this.ttsModelOverride || this.config.ttsModel)
    const endpoint = ttsRestEndpoint(this.ttsRoot(viaGateway), viaGateway)
    const payload = buildTtsPayload(text, { ...options, model }, false)

    const post = async (body: Record<string, unknown>) =>
      fetch(endpoint, {
        method: 'POST',
        headers: this.ttsHeaders(key, viaGateway),
        body: JSON.stringify(body),
        signal: options.signal
      })

    let res = await post(payload)
    if (!res.ok && model !== TTS_FALLBACK_MODEL) {
      this.ttsModelOverride = TTS_FALLBACK_MODEL
      res = await post(buildTtsPayload(text, { ...options, model: TTS_FALLBACK_MODEL, speaker: undefined }, false))
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      throw new Error(`Sarvam TTS HTTP ${res.status}: ${errText.slice(0, 200)}`)
    }

    const data = (await res.json()) as { audios?: string[] }
    const base64Wav = data.audios?.[0] || ''
    if (!base64Wav) throw new Error('Sarvam TTS returned empty audio.')
    return { base64Wav, model, live: true }
  }

  async *streamSpeak(
    text: string,
    options: { language?: string; speaker?: string; pace?: number; signal?: AbortSignal; model?: string } = {}
  ): AsyncGenerator<{ pcm: Uint8Array; sampleRate: number; model: string }, void, void> {
    if (this.ttsStreamUnavailable) throw new Error('Sarvam TTS stream unavailable')
    const key = await this.resolveCredential()
    const viaGateway = this.usesGateway()
    const preferred = normalizeTtsModel(options.model || this.ttsModelOverride || this.config.ttsModel)
    const models = preferred === TTS_FALLBACK_MODEL ? [preferred] : [preferred, TTS_FALLBACK_MODEL]
    let lastError = 'Sarvam TTS stream failed.'

    for (const model of models) {
      const endpoint = ttsStreamEndpoint(this.ttsRoot(viaGateway), viaGateway)
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: this.ttsHeaders(key, viaGateway),
        body: JSON.stringify(buildTtsPayload(text, { ...options, model, speaker: model === preferred ? options.speaker : undefined }, true)),
        signal: options.signal
      })

      if (res.status === 404 || res.status === 405 || res.status === 501) {
        this.ttsStreamUnavailable = true
        lastError = `Sarvam TTS stream HTTP ${res.status}`
        break
      }
      if (!res.ok || !res.body) {
        lastError = `Sarvam TTS stream HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`
        continue
      }

      const reader = res.body.getReader()
      let sawAudio = false
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (!value || value.byteLength === 0) continue
          if (!sawAudio && isJsonAudioError(value)) {
            lastError = `Sarvam TTS stream returned JSON: ${new TextDecoder().decode(value).slice(0, 200)}`
            sawAudio = false
            break
          }
          sawAudio = true
          yield { pcm: value, sampleRate: TTS_STREAM_SAMPLE_RATE, model }
        }
      } finally {
        try {
          reader.releaseLock()
        } catch {
          // ignore
        }
      }
      if (sawAudio) return
    }

    throw new Error(lastError)
  }
}
