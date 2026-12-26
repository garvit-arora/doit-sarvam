// DOIT gateway for Render and other public hosts.
// Proxies Sarvam voice/chat and Azure vision so master keys never ship in the installer.

import { createHmac, randomBytes, timingSafeEqual } from 'crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'http'
import { WebSocket, WebSocketServer } from 'ws'

const SARVAM_BASE = (process.env.SARVAM_BASE_URL || 'https://api.sarvam.ai').replace(/\/+$/, '')
const CHAT_MODELS = new Set(['sarvam-105b-conversations', 'sarvam-105b'])
const STT_MODELS = new Set(['saaras:v4', 'saaras:v3'])
const TTS_MODELS = new Set(['bulbul:v4-flash', 'bulbul:v3'])

type LimitBucket = { count: number; resetAt: number }

export type GatewayOptions = {
  sarvamKey?: string
  gatewaySecret?: string
  azureKey?: string
  azureEndpoint?: string
  azureDeployment?: string
  azureApiVersion?: string
  rateLimitPerMin?: number
  fetchImpl?: typeof fetch
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store'
  })
  res.end(payload)
}

function clientIp(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for']
  if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0].trim()
  return req.socket.remoteAddress || 'unknown'
}

function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > maxBytes) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url')
}

function signToken(secret: string, expiresInSec: number): string {
  const payload = b64url(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expiresInSec, jti: randomBytes(8).toString('hex') }))
  const sig = createHmac('sha256', secret).update(payload).digest()
  return `${payload}.${b64url(sig)}`
}

function verifyToken(secret: string, token: string): boolean {
  const [payload, sig] = token.split('.')
  if (!payload || !sig) return false
  const expected = createHmac('sha256', secret).update(payload).digest()
  const actual = Buffer.from(sig, 'base64url')
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { exp?: number }
    return typeof data.exp === 'number' && data.exp > Math.floor(Date.now() / 1000)
  } catch {
    return false
  }
}

function bearer(req: IncomingMessage): string {
  const header = req.headers.authorization || ''
  return header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
}

function azureUrl(endpoint: string, deployment: string, apiVersion: string): string {
  const base = endpoint.replace(/\/+$/, '')
  if (/\/chat\/completions/i.test(base)) return base
  if (/\/openai\/v1\/?$/i.test(base)) return `${base}/chat/completions`
  return `${base}/openai/deployments/${encodeURIComponent(deployment)}/chat/completions?api-version=${encodeURIComponent(apiVersion)}`
}

export function createGateway(options: GatewayOptions = {}) {
  const sarvamKey = (options.sarvamKey ?? process.env.SARVAM_API_KEY ?? '').trim()
  const azureKey = (options.azureKey ?? process.env.AZURE_OPENAI_API_KEY ?? '').trim()
  const azureEndpoint = (options.azureEndpoint ?? process.env.AZURE_OPENAI_ENDPOINT ?? '').trim()
  const azureDeployment = (options.azureDeployment ?? process.env.AZURE_OPENAI_DEPLOYMENT ?? 'gpt-6.2-sol').trim()
  const azureApiVersion = (options.azureApiVersion ?? process.env.AZURE_OPENAI_API_VERSION ?? '2025-01-01-preview').trim()
  const rateLimitPerMin = options.rateLimitPerMin ?? Number(process.env.DOIT_RATE_LIMIT_PER_MIN || 45)
  const fetchImpl = options.fetchImpl || fetch
  const secret =
    (options.gatewaySecret ?? process.env.DOIT_GATEWAY_SECRET ?? '').trim() ||
    (process.env.RENDER ? '' : randomBytes(24).toString('hex'))

  const hits = new Map<string, LimitBucket>()

  function allow(key: string): boolean {
    const now = Date.now()
    const rec = hits.get(key)
    if (!rec || rec.resetAt < now) {
      hits.set(key, { count: 1, resetAt: now + 60_000 })
      return true
    }
    if (rec.count >= rateLimitPerMin) return false
    rec.count += 1
    return true
  }

  function requireAuth(req: IncomingMessage, res: ServerResponse): boolean {
    if (!secret) {
      json(res, 503, { error: 'Gateway secret is not configured' })
      return false
    }
    const token = bearer(req)
    if (!token || !verifyToken(secret, token)) {
      json(res, 401, { error: 'Invalid or expired session' })
      return false
    }
    if (!allow(`tok:${token.slice(0, 24)}`)) {
      json(res, 429, { error: 'Rate limit exceeded' })
      return false
    }
    return true
  }

  async function proxySarvam(
    res: ServerResponse,
    path: string,
    init: RequestInit
  ): Promise<void> {
    if (!sarvamKey) {
      json(res, 503, { error: 'Sarvam is not configured on the gateway' })
      return
    }
    const upstream = await fetchImpl(`${SARVAM_BASE}${path}`, init)
    const buf = Buffer.from(await upstream.arrayBuffer())
    res.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('content-type') || 'application/json',
      'Cache-Control': 'no-store'
    })
    res.end(buf)
  }

  async function proxySarvamStream(
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
    init: RequestInit
  ): Promise<void> {
    if (!sarvamKey) {
      json(res, 503, { error: 'Sarvam is not configured on the gateway' })
      return
    }
    const upstream = await fetchImpl(`${SARVAM_BASE}${path}`, init)
    if (!upstream.ok || !upstream.body) {
      const buf = Buffer.from(await upstream.arrayBuffer())
      res.writeHead(upstream.status, {
        'Content-Type': upstream.headers.get('content-type') || 'application/json',
        'Cache-Control': 'no-store'
      })
      res.end(buf)
      return
    }

    res.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('content-type') || 'audio/pcm',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no'
    })

    const reader = upstream.body.getReader()
    const abort = () => {
      void reader.cancel().catch(() => undefined)
    }
    req.on('close', abort)
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value && value.byteLength > 0) res.write(Buffer.from(value))
      }
      res.end()
    } catch {
      if (!res.writableEnded) res.end()
    } finally {
      req.off('close', abort)
    }
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://gateway.local')
      const ip = clientIp(req)

      if (req.method === 'GET' && url.pathname === '/health') {
        json(res, 200, {
          ok: true,
          service: 'doit-gateway',
          sarvamConfigured: Boolean(sarvamKey),
          visionConfigured: Boolean(azureKey && azureEndpoint),
          secretConfigured: Boolean(secret)
        })
        return
      }

      if (req.method === 'POST' && (url.pathname === '/v1/session' || url.pathname === '/token')) {
        if (!allow(`ip:${ip}`)) {
          json(res, 429, { error: 'Rate limit exceeded' })
          return
        }
        if (!secret) {
          json(res, 503, { error: 'Gateway secret is not configured' })
          return
        }
        if (!sarvamKey) {
          json(res, 503, { error: 'Sarvam is not configured on the gateway' })
          return
        }
        json(res, 200, { token: signToken(secret, 300), expiresInSec: 300 })
        return
      }

      if (req.method === 'POST' && url.pathname === '/v1/chat') {
        if (!requireAuth(req, res)) return
        const raw = await readBody(req, 1_000_000)
        const body = JSON.parse(raw.toString('utf8') || '{}') as { model?: string }
        if (body.model && !CHAT_MODELS.has(body.model)) {
          json(res, 400, { error: 'Unsupported chat model' })
          return
        }
        await proxySarvam(res, '/v2/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sarvamKey}`,
            'api-subscription-key': sarvamKey
          },
          body: new Uint8Array(raw)
        })
        return
      }

      if (req.method === 'POST' && url.pathname === '/v1/tts') {
        if (!requireAuth(req, res)) return
        const raw = await readBody(req, 200_000)
        const body = JSON.parse(raw.toString('utf8') || '{}') as { model?: string }
        if (body.model && !TTS_MODELS.has(body.model)) {
          json(res, 400, { error: 'Unsupported speech model' })
          return
        }
        await proxySarvam(res, '/text-to-speech', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'api-subscription-key': sarvamKey
          },
          body: new Uint8Array(raw)
        })
        return
      }

      if (req.method === 'POST' && url.pathname === '/v1/tts/stream') {
        if (!requireAuth(req, res)) return
        const raw = await readBody(req, 200_000)
        const body = JSON.parse(raw.toString('utf8') || '{}') as { model?: string; text?: string }
        if (body.model && !TTS_MODELS.has(body.model)) {
          json(res, 400, { error: 'Unsupported speech model' })
          return
        }
        if (!body.text || !String(body.text).trim()) {
          json(res, 400, { error: 'Speech text is required' })
          return
        }
        await proxySarvamStream(req, res, '/text-to-speech/stream', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'api-subscription-key': sarvamKey
          },
          body: new Uint8Array(raw)
        })
        return
      }

      if (req.method === 'POST' && url.pathname === '/v1/stt') {
        if (!requireAuth(req, res)) return
        const raw = await readBody(req, 8_000_000)
        const contentType = String(req.headers['content-type'] || '')
        if (!contentType.includes('multipart/form-data')) {
          json(res, 400, { error: 'Speech upload must be multipart form data' })
          return
        }
        await proxySarvam(res, '/speech-to-text', {
          method: 'POST',
          headers: {
            'Content-Type': contentType,
            'api-subscription-key': sarvamKey
          },
          body: new Uint8Array(raw)
        })
        return
      }

      if (req.method === 'POST' && url.pathname === '/v1/vision') {
        if (!requireAuth(req, res)) return
        if (!azureKey || !azureEndpoint) {
          json(res, 503, { error: 'Vision is not configured on the gateway' })
          return
        }
        const raw = await readBody(req, 12_000_000)
        const body = JSON.parse(raw.toString('utf8') || '{}') as {
          system?: string
          prompt?: string
          imageBase64?: string
          mimeType?: string
        }
        if (!body.prompt || !body.imageBase64) {
          json(res, 400, { error: 'Vision requests need a prompt and image' })
          return
        }
        const mimeType = body.mimeType === 'image/png' ? 'image/png' : 'image/jpeg'
        const isFixedTempReasoning = /^(gpt-[56]|o[1-9])/i.test(azureDeployment)
        const azureBody = {
          model: azureDeployment,
          max_completion_tokens: 1000,
          response_format: { type: 'json_object' },
          ...(isFixedTempReasoning ? { reasoning_effort: 'low' } : { temperature: 0.1 }),
          messages: [
            ...(body.system ? [{ role: 'system', content: body.system }] : []),
            {
              role: 'user',
              content: [
                { type: 'text', text: body.prompt },
                {
                  type: 'image_url',
                  image_url: { url: `data:${mimeType};base64,${body.imageBase64}`, detail: 'high' }
                }
              ]
            }
          ]
        }
        const upstream = await fetchImpl(azureUrl(azureEndpoint, azureDeployment, azureApiVersion), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'api-key': azureKey },
          body: JSON.stringify(azureBody)
        })
        const data = (await upstream.json().catch(() => ({}))) as {
          choices?: Array<{ message?: { content?: string } }>
          error?: { message?: string }
        }
        if (!upstream.ok) {
          json(res, upstream.status, { error: data.error?.message || `Vision HTTP ${upstream.status}` })
          return
        }
        json(res, 200, { content: data.choices?.[0]?.message?.content || '' })
        return
      }

      json(res, 404, { error: 'Not found' })
    } catch (err) {
      const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status: number }).status) : 500
      json(res, status || 500, { error: err instanceof Error ? err.message : 'Gateway error' })
    }
  })

  const wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url || '/', 'http://gateway.local')
    if (url.pathname !== '/v1/stt/realtime') {
      socket.destroy()
      return
    }
    const token = url.searchParams.get('token') || ''
    if (!secret || !verifyToken(secret, token) || !sarvamKey) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (client) => {
      url.searchParams.delete('token')
      const upstreamUrl = `${SARVAM_BASE.replace(/^http/i, 'ws')}/speech-to-text-realtime/ws?${url.searchParams.toString()}`
      const upstream = new WebSocket(upstreamUrl, {
        headers: { 'API-SUBSCRIPTION-KEY': sarvamKey }
      })
      const pending: WebSocket.RawData[] = []
      upstream.on('open', () => {
        for (const msg of pending) upstream.send(msg)
        pending.length = 0
      })
      client.on('message', (data) => {
        if (upstream.readyState === WebSocket.OPEN) upstream.send(data)
        else pending.push(data)
      })
      upstream.on('message', (data) => {
        if (client.readyState === WebSocket.OPEN) client.send(data)
      })
      const closeBoth = () => {
        try { client.close() } catch { /* ignore */ }
        try { upstream.close() } catch { /* ignore */ }
      }
      client.on('close', closeBoth)
      upstream.on('close', closeBoth)
      client.on('error', closeBoth)
      upstream.on('error', closeBoth)
    })
  })

  return { server, secret }
}

function isDirectRun(): boolean {
  const entry = process.argv[1] || ''
  return entry.endsWith('server.ts') || entry.endsWith('server.js')
}

if (isDirectRun()) {
  const port = Number(process.env.PORT || process.env.DOIT_GATEWAY_PORT || 8787)
  const { server } = createGateway()
  server.listen(port, '0.0.0.0', () => {
    console.log(`[doit-gateway] listening on 0.0.0.0:${port}`)
  })
}
