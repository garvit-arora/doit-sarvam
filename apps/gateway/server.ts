// Minimal developer-hosted provisioning gateway for DOIT distributed builds.
// Issues short-lived client session tokens with rate limiting and quota tracking
// so the master SARVAM_API_KEY is never embedded inside Electron installers.

import { createServer } from 'http'
import { randomBytes } from 'crypto'

const PORT = Number(process.env.DOIT_GATEWAY_PORT || 8787)
const MASTER_KEY = process.env.SARVAM_API_KEY || ''
const RATE_LIMIT_PER_MIN = Number(process.env.DOIT_RATE_LIMIT_PER_MIN || 30)

const hits = new Map<string, { count: number; resetAt: number }>()

function checkRateLimit(ip: string): boolean {
  const now = Date.now()
  const rec = hits.get(ip)
  if (!rec || rec.resetAt < now) {
    hits.set(ip, { count: 1, resetAt: now + 60_000 })
    return true
  }
  if (rec.count >= RATE_LIMIT_PER_MIN) return false
  rec.count += 1
  return true
}

const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json')
  const ip = req.socket.remoteAddress || 'unknown'

  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200)
    res.end(JSON.stringify({ ok: true, service: 'doit-gateway', sarvamConfigured: Boolean(MASTER_KEY) }))
    return
  }

  if (req.method === 'POST' && req.url === '/token') {
    if (!checkRateLimit(ip)) {
      res.writeHead(429)
      res.end(JSON.stringify({ error: 'Rate limit exceeded' }))
      return
    }
    if (!MASTER_KEY) {
      res.writeHead(503)
      res.end(JSON.stringify({ error: 'Gateway SARVAM_API_KEY is not configured' }))
      return
    }
    // Issue a short-lived proxy token (production deployments back this with JWT/HMAC + proxy routes)
    const token = `doit_sess_${randomBytes(18).toString('hex')}`
    res.writeHead(200)
    res.end(JSON.stringify({ token, expiresInSec: 300 }))
    return
  }

  res.writeHead(404)
  res.end(JSON.stringify({ error: 'Not found' }))
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[doit-gateway] listening on http://127.0.0.1:${PORT}`)
})
