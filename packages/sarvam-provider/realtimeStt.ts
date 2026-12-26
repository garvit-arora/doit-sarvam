// Realtime Saaras v4 listener for DOIT.
// Streams 16 kHz linear16 PCM and returns partial + final transcripts.

export const DOIT_STT_KEYTERMS = [
  'DOIT',
  'Chrome',
  'Google Chrome',
  'Gmail',
  'Notepad',
  'LinkedIn',
  'YouTube',
  'Edge',
  'WhatsApp',
  'Spotify',
  'VS Code',
  'Start menu',
  'Compose',
  'naya tab',
  'kholo',
  'Hinglish'
]

export interface RealtimeSttEvent {
  event: string
  text?: string
  language?: string
  language_confidence?: number
  code?: string
  message?: string
  is_fatal?: boolean
}

export interface RealtimeSttHandlers {
  onPartial?: (text: string, language?: string) => void
  onFinal?: (text: string, language?: string) => void
  onSpeechStart?: () => void
  onError?: (message: string, fatal: boolean) => void
  onClose?: () => void
}

export function realtimeSttSearch(keyterms: string[] = DOIT_STT_KEYTERMS): string {
  const params = new URLSearchParams({
    language_code: 'auto',
    model: 'saaras:v4',
    stream_type: 'fast',
    mode: 'codemix',
    endpointing: 'vad',
    encoding: 'linear16',
    sample_rate: '16000',
    threshold: '0.26',
    silence_duration_ms: '1000',
    prefix_padding_ms: '450',
    min_speech_duration_ms: '120',
    keyterms: JSON.stringify(keyterms.slice(0, 50))
  })
  return params.toString()
}

export function buildRealtimeSttUrl(baseUrl: string, keyterms: string[] = DOIT_STT_KEYTERMS): string {
  const wsBase = baseUrl.replace(/\/+$/, '').replace(/^http/i, 'ws')
  return `${wsBase}/speech-to-text-realtime/ws?${realtimeSttSearch(keyterms)}`
}

export function parseRealtimeSttMessage(raw: string): RealtimeSttEvent | null {
  try {
    const data = JSON.parse(raw) as RealtimeSttEvent
    if (!data || typeof data.event !== 'string') return null
    return data
  } catch {
    return null
  }
}

function openSarvamSocket(url: string, key: string, useGateway = false): WebSocket {
  if (useGateway) return new WebSocket(url)
  const Ctor = WebSocket as unknown as {
    new (target: string, init?: { headers?: Record<string, string> } | string[]): WebSocket
  }
  return new Ctor(url, { headers: { 'API-SUBSCRIPTION-KEY': key } })
}

function messageText(data: unknown): string {
  if (typeof data === 'string') return data
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8')
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8')
  }
  return ''
}

export class RealtimeSttSession {
  private ws: WebSocket | null = null
  private pingTimer: NodeJS.Timeout | null = null
  private reconnectTimer: NodeJS.Timeout | null = null
  private wantOpen = false
  private connecting: Promise<void> | null = null

  constructor(
    private readonly resolveKey: () => Promise<string>,
    private readonly baseUrl: string,
    private readonly handlers: RealtimeSttHandlers = {},
    private readonly gatewayUrl = ''
  ) {}

  isOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN
  }

  async start(): Promise<void> {
    this.wantOpen = true
    await this.connect()
  }

  sendPcmBase64(audio: string): void {
    if (!audio || !this.isOpen() || !this.ws) return
    this.ws.send(JSON.stringify({ event: 'audio_input', audio }))
  }

  async stop(): Promise<void> {
    this.wantOpen = false
    this.clearTimers()
    const socket = this.ws
    this.ws = null
    if (!socket) return
    await new Promise<void>((resolve) => {
      const finish = () => resolve()
      const timer = setTimeout(finish, 700)
      socket.addEventListener('close', () => {
        clearTimeout(timer)
        finish()
      })
      try {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ event: 'end' }))
        }
        socket.close()
      } catch {
        clearTimeout(timer)
        finish()
      }
    })
  }

  private async connect(): Promise<void> {
    if (!this.wantOpen) return
    if (this.isOpen()) return
    if (this.connecting) return this.connecting

    this.connecting = (async () => {
      const key = await this.resolveKey()
      const url = this.gatewayUrl
        ? `${this.gatewayUrl.replace(/\/+$/, '').replace(/^http/i, 'ws')}/v1/stt/realtime?${realtimeSttSearch()}&token=${encodeURIComponent(key)}`
        : buildRealtimeSttUrl(this.baseUrl)
      const socket = openSarvamSocket(url, key, Boolean(this.gatewayUrl))
      this.ws = socket

      await new Promise<void>((resolve, reject) => {
        const fail = (err: Error) => {
          try {
            socket.close()
          } catch {
            // ignore
          }
          reject(err)
        }
        const timer = setTimeout(() => {
          fail(new Error('Realtime STT connection timed out'))
        }, 8000)

        const onOpen = () => {
          // Wait for session.begin before treating the socket as ready.
        }
        const onMessage = (ev: MessageEvent) => {
          const parsed = parseRealtimeSttMessage(messageText(ev.data))
          if (!parsed) return
          if (parsed.event === 'session.begin') {
            clearTimeout(timer)
            socket.removeEventListener('message', onMessage)
            socket.addEventListener('message', this.onSocketMessage)
            this.startPing()
            resolve()
            return
          }
          if (parsed.event === 'error') {
            clearTimeout(timer)
            fail(new Error(parsed.message || parsed.code || 'Realtime STT error'))
          }
        }
        const onError = () => {
          clearTimeout(timer)
          fail(new Error('Realtime STT socket error'))
        }
        const onClose = () => {
          clearTimeout(timer)
          fail(new Error('Realtime STT closed before ready'))
        }

        socket.addEventListener('open', onOpen)
        socket.addEventListener('message', onMessage)
        socket.addEventListener('error', onError)
        socket.addEventListener('close', onClose)
      })

      socket.addEventListener('close', () => {
        if (this.ws === socket) this.ws = null
        this.clearPing()
        this.handlers.onClose?.()
        if (this.wantOpen) this.scheduleReconnect()
      })
    })()

    try {
      await this.connecting
    } finally {
      this.connecting = null
    }
  }

  private onSocketMessage = (ev: MessageEvent): void => {
    const parsed = parseRealtimeSttMessage(messageText(ev.data))
    if (!parsed) return
    if (parsed.event === 'vad.speech_start') {
      this.handlers.onSpeechStart?.()
      return
    }
    if (parsed.event === 'transcript.partial') {
      const text = (parsed.text || '').trim()
      if (text) this.handlers.onPartial?.(text, parsed.language)
      return
    }
    if (parsed.event === 'transcript.final') {
      const text = (parsed.text || '').trim()
      if (text) this.handlers.onFinal?.(text, parsed.language)
      return
    }
    if (parsed.event === 'error') {
      this.handlers.onError?.(parsed.message || parsed.code || 'Realtime STT error', Boolean(parsed.is_fatal))
    }
  }

  private startPing(): void {
    this.clearPing()
    this.pingTimer = setInterval(() => {
      if (this.isOpen() && this.ws) {
        try {
          this.ws.send(JSON.stringify({ event: 'ping' }))
        } catch {
          // ignore
        }
      }
    }, 15000)
  }

  private scheduleReconnect(): void {
    if (!this.wantOpen || this.reconnectTimer) return
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      void this.connect().catch((err) => {
        this.handlers.onError?.(err instanceof Error ? err.message : String(err), false)
        if (this.wantOpen) this.scheduleReconnect()
      })
    }, 600)
  }

  private clearPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer)
      this.pingTimer = null
    }
  }

  private clearTimers(): void {
    this.clearPing()
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }
}
