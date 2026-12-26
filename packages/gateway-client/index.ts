const tokenCache = new Map<string, { token: string; expiresAt: number }>()

export function getGatewayUrl(env: Record<string, string | undefined> = process.env): string {
  return (env.DOIT_GATEWAY_URL || '').trim().replace(/\/+$/, '')
}

export function hasLocalSarvamKey(env: Record<string, string | undefined> = process.env): boolean {
  return (env.SARVAM_API_KEY || '').trim().length > 6
}

export function shouldUseGateway(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(getGatewayUrl(env)) && !hasLocalSarvamKey(env)
}

export async function getGatewayToken(
  gatewayUrl = getGatewayUrl(),
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const base = gatewayUrl.replace(/\/+$/, '')
  if (!base) throw new Error('DOIT gateway URL is not configured')
  const cached = tokenCache.get(base)
  if (cached && cached.expiresAt > Date.now() + 5000) return cached.token

  const res = await fetchImpl(`${base}/v1/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client: 'doit-desktop' })
  })
  if (!res.ok) throw new Error(`DOIT gateway HTTP ${res.status}`)
  const data = (await res.json()) as { token?: string; expiresInSec?: number }
  if (!data.token) throw new Error('DOIT gateway did not return a session')
  tokenCache.set(base, {
    token: data.token,
    expiresAt: Date.now() + (data.expiresInSec || 300) * 1000
  })
  return data.token
}

export function gatewayRealtimeUrl(gatewayUrl: string, token: string, search: string): string {
  const wsBase = gatewayUrl.replace(/\/+$/, '').replace(/^http/i, 'ws')
  const params = new URLSearchParams(search)
  params.set('token', token)
  return `${wsBase}/v1/stt/realtime?${params.toString()}`
}
