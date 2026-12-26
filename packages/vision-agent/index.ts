// Live Visual Computer-Use Agent Brain for DOIT:
//   fast 1280px JPEG capture (1:1 physical coords) -> pause if user moves mouse ->
//   Brain thinks via Fast Cascading Vision Failover:
//     (Azure OpenAI if set) -> Gemini -> Groq LPU -> OpenRouter (FREE-ONLY) -> (Anthropic if set)
//   with tight AbortController timeouts + circuit-breaker cooldowns (0ms skip on busy providers) ->
//   executes atomic action or fast micro-batch -> verifies on next frame -> repeats.
// Keeps Sarvam (saaras:v4, bulbul:v3, sarvam-105b-conversations) for 100% of voice and fast chat.

import {
  captureScreenBase64Png,
  clickAtScreenPosition,
  dragOnScreen,
  getCursorPos,
  getForegroundWindow,
  openAllowedApp,
  openUrlInBrowser,
  pressHotkey,
  rightClickAtScreenPosition,
  scrollWheel,
  typeTextIntoActiveWindow
} from '../freefall-adapter/winDesktop'
import { mapNormalizedToDisplay } from '../freefall-adapter/coordinates'
import type { CursorSpeed, DisplayInfo, ScreenAnnotation } from '../shared/types'
import { getGatewayToken, getGatewayUrl } from '../gateway-client'

export interface AtomicVisionAction {
  action:
    | 'click'
    | 'right_click'
    | 'double_click'
    | 'drag'
    | 'fill'
    | 'type'
    | 'hotkey'
    | 'scroll'
    | 'wait'
    | 'annotate'
    | 'open_app'
    | 'open_url'
    | 'done'
    | 'ask'
  x?: number // normalized 0..1
  y?: number // normalized 0..1
  toX?: number // normalized 0..1 for drag or arrow end
  toY?: number // normalized 0..1 for drag or arrow end
  kind?: 'circle' | 'rect' | 'label' | 'arrow'
  text?: string
  keys?: string
  appName?: string
  url?: string
  deltaY?: number
  ms?: number
  label: string
  answer?: string
}

export interface VisionBrainResponse extends Partial<AtomicVisionAction> {
  thought?: string
  plan?: string[]
  remember?: Record<string, string>
  /** Optional 1-4 step micro-batch that runs immediately without redundant screenshots in between */
  actions?: AtomicVisionAction[]
}

export interface VisionAskRequest {
  question: string
  reason: string
  needsText: boolean
  options?: string[]
}

export interface VisionAskReply {
  approved: boolean
  value?: string
}

export interface VisionLoopCallbacks {
  onCursorHint: (hint: { x: number; y: number; label: string; active: boolean } | null) => void
  onStepLog?: (summary: string) => void
  onAnnotate?: (ann: Omit<ScreenAnnotation, 'id' | 'createdAt' | 'expiresAt'>) => void
  onAskUser?: (ask: VisionAskRequest) => Promise<VisionAskReply>
  getPerAppNotes?: (processName: string, windowTitle: string) => string[]
  consumeRedirect?: () => string | null
  annotationColor?: string
  guideOnly?: boolean
  isCancelled: () => boolean
  cursorSpeed: CursorSpeed
  display: DisplayInfo
}

export type VisionProviderId = 'azure' | 'gemini' | 'groq' | 'openrouter' | 'anthropic'

export interface VisionProviderSlot {
  id: VisionProviderId
  slotKey: string
  displayName: string
  model: string
  timeoutMs: number
  cooldownMs: number
  key: string
  endpoint?: string
  apiVersion?: string
}

export interface VisionDecisionResult {
  decision: VisionBrainResponse
  provider: VisionProviderId
  model: string
  latencyMs: number
  failedOverFrom: string[]
}

export interface VisionFailoverOptions {
  env?: Record<string, string | undefined>
  fetchImpl?: typeof fetch
  nowFn?: () => number
  onFailover?: (fromLabel: string, toLabel: string, reason: string) => void
}

export const DEFAULT_GEMINI_VISION_MODEL = 'gemini-3.5-flash-lite'
export const DEFAULT_GEMINI_VISION_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite'
] as const

// Live verified ultra-fast Groq LPU native vision model (635ms on 1280x800 JPEG!)
export const DEFAULT_GROQ_VISION_MODELS = [
  'qwen/qwen3.8-27b'
] as const

// Verified live OpenRouter FREE-ONLY ($0 prompt / $0 completion) vision models, ordered by live reliability + speed.
// openrouter/free is OpenRouter's official zero-cost auto-router as a future-proof safety net.
export const DEFAULT_OPENROUTER_FREE_VISION_MODELS = [
  'particle-ai/particle-1:free',
  'google/gemma-4-26b-a4b-it:free',
  'google/gemma-4-31b-it:free',
  'nvidia/nemotron-3.5-super-vl:free',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
  'openrouter/free'
] as const

export function isFreeOpenRouterModel(modelId: string): boolean {
  const clean = modelId.trim()
  if (!clean) return false
  return /:free$/i.test(clean) || /^openrouter\/free$/i.test(clean)
}

export function filterFreeOpenRouterModels(models: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const m of models) {
    const clean = m.trim()
    if (!clean || !isFreeOpenRouterModel(clean)) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(clean)
  }
  return out
}

function parseCsvList(raw: string | undefined): string[] {
  return (raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

function parsePositiveMs(raw: string | undefined, fallback: number): number {
  const n = Number(raw)
  return Number.isFinite(n) && n >= 1000 ? Math.round(n) : fallback
}

// Circuit-breaker state so overloaded providers ("high demand" / 429 / 503 / timeout) are skipped in 0ms
const providerCooldownUntil = new Map<VisionProviderId, number>()
const slotCooldownUntil = new Map<string, number>()
const providerCooldownReason = new Map<VisionProviderId, string>()
let lastActiveVisionState: {
  provider: VisionProviderId
  model: string
  latencyMs: number
  at: number
  wasFailover: boolean
} | null = null

export function resetVisionFailoverState(): void {
  providerCooldownUntil.clear()
  slotCooldownUntil.clear()
  providerCooldownReason.clear()
  lastActiveVisionState = null
}

export function getVisionFailoverSnapshot(now = Date.now()): {
  lastActive: typeof lastActiveVisionState
  coolingDown: Array<{ provider: VisionProviderId; remainingSec: number; reason: string }>
} {
  const coolingDown: Array<{ provider: VisionProviderId; remainingSec: number; reason: string }> = []
  for (const [provider, until] of providerCooldownUntil.entries()) {
    if (until > now) {
      coolingDown.push({
        provider,
        remainingSec: Math.ceil((until - now) / 1000),
        reason: providerCooldownReason.get(provider) || 'busy'
      })
    }
  }
  return { lastActive: lastActiveVisionState, coolingDown }
}

export function getConfiguredVisionSlots(
  env: Record<string, string | undefined> = process.env
): VisionProviderSlot[] {
  const slots: VisionProviderSlot[] = []

  // Optional 0: Azure OpenAI (only if both key and endpoint are explicitly configured)
  const azureKey = (env.AZURE_OPENAI_API_KEY || '').trim()
  const azureEndpoint = (env.AZURE_OPENAI_ENDPOINT || '').trim()
  if (azureKey.length > 8 && /^https?:\/\//i.test(azureEndpoint)) {
    const deployment = (env.AZURE_OPENAI_DEPLOYMENT || 'gpt-6.2-sol').trim()
    slots.push({
      id: 'azure',
      slotKey: `azure:${deployment}`,
      displayName: 'Azure',
      model: deployment,
      timeoutMs: parsePositiveMs(env.VISION_AZURE_TIMEOUT_MS, 15000),
      cooldownMs: 30_000,
      key: azureKey,
      endpoint: azureEndpoint.replace(/\/+$/, ''),
      apiVersion: (env.AZURE_OPENAI_API_VERSION || '2025-01-01-preview').trim()
    })
    // Use Azure exclusively by default (no switching to Gemini/Groq/OpenRouter unless VISION_ALLOW_FALLBACK=true)
    if ((env.VISION_ALLOW_FALLBACK || '').trim().toLowerCase() !== 'true') {
      return slots
    }
  }

  const gatewayUrl = getGatewayUrl(env)
  if (slots.length === 0 && gatewayUrl) {
    slots.push({
      id: 'azure',
      slotKey: 'azure:gateway',
      displayName: 'Azure',
      model: (env.AZURE_OPENAI_DEPLOYMENT || 'gpt-6.2-sol').trim(),
      timeoutMs: parsePositiveMs(env.VISION_AZURE_TIMEOUT_MS, 20000),
      cooldownMs: 30_000,
      key: 'gateway',
      endpoint: gatewayUrl
    })
    return slots
  }

  // Tier 1 (Primary): Gemini (fast flash-lite primary + secondary flash-lite backup)
  const geminiKey = (env.GEMINI_API_KEY || '').trim()
  if (geminiKey.length > 8) {
    const customGemini = [
      ...parseCsvList(env.GEMINI_VISION_MODEL),
      ...parseCsvList(env.GEMINI_VISION_MODELS)
    ]
    const geminiModels = Array.from(
      new Set([...customGemini, ...DEFAULT_GEMINI_VISION_MODELS])
    )
    const geminiTimeout = parsePositiveMs(env.VISION_GEMINI_TIMEOUT_MS, 7000)
    const geminiCooldown = parsePositiveMs(env.VISION_GEMINI_COOLDOWN_MS, 60_000)
    for (const model of geminiModels) {
      slots.push({
        id: 'gemini',
        slotKey: `gemini:${model}`,
        displayName: 'Gemini',
        model,
        timeoutMs: geminiTimeout,
        cooldownMs: geminiCooldown,
        key: geminiKey
      })
    }
  }

  // Tier 2 (Ultra-Fast LPU Fallback): Groq
  const groqKey = (env.GROQ_API_KEY || '').trim()
  if (groqKey.length > 8) {
    const customGroq = [
      ...parseCsvList(env.GROQ_VISION_MODEL),
      ...parseCsvList(env.GROQ_VISION_MODELS)
    ].filter((m) => !/llama-4-scout|llama-4-maverick|llama-3\.2-.*-vision/i.test(m))
    const groqModels = Array.from(
      new Set([...customGroq, ...DEFAULT_GROQ_VISION_MODELS])
    )
    const groqTimeout = parsePositiveMs(env.VISION_GROQ_TIMEOUT_MS, 6000)
    const groqCooldown = parsePositiveMs(env.VISION_GROQ_COOLDOWN_MS, 25_000)
    for (const model of groqModels) {
      slots.push({
        id: 'groq',
        slotKey: `groq:${model}`,
        displayName: 'Groq',
        model,
        timeoutMs: groqTimeout,
        cooldownMs: groqCooldown,
        key: groqKey
      })
    }
  }

  // Tier 3 (Free-Only Last-Resort Fallback): OpenRouter — strictly enforces `:free` / `openrouter/free`!
  const openRouterKey = (env.OPENROUTER_API_KEY || '').trim()
  if (openRouterKey.length > 8) {
    const requestedCustom = [
      ...parseCsvList(env.OPENROUTER_VISION_MODEL),
      ...parseCsvList(env.OPENROUTER_VISION_MODELS)
    ]
    const safeCustom = filterFreeOpenRouterModels(requestedCustom)
    const freeModels = filterFreeOpenRouterModels([
      ...safeCustom,
      ...DEFAULT_OPENROUTER_FREE_VISION_MODELS
    ])
    const orTimeout = parsePositiveMs(env.VISION_OPENROUTER_TIMEOUT_MS, 13000)
    const orCooldown = parsePositiveMs(env.VISION_OPENROUTER_COOLDOWN_MS, 60_000)
    for (const model of freeModels) {
      slots.push({
        id: 'openrouter',
        slotKey: `openrouter:${model}`,
        displayName: 'OpenRouter (free)',
        model,
        timeoutMs: orTimeout,
        cooldownMs: orCooldown,
        key: openRouterKey
      })
    }
  }

  // Optional Tier 4: Anthropic Claude
  const anthropicKey = (env.ANTHROPIC_API_KEY || '').trim()
  if (anthropicKey.length > 8) {
    const model = (env.ANTHROPIC_VISION_MODEL || 'claude-sonnet-4-20250514').trim()
    slots.push({
      id: 'anthropic',
      slotKey: `anthropic:${model}`,
      displayName: 'Anthropic',
      model,
      timeoutMs: parsePositiveMs(env.VISION_ANTHROPIC_TIMEOUT_MS, 9000),
      cooldownMs: 60_000,
      key: anthropicKey
    })
  }

  return slots
}

export function hasVisionKey(env: Record<string, string | undefined> = process.env): boolean {
  return getConfiguredVisionSlots(env).length > 0
}

function shortProviderLabel(id: VisionProviderId): string {
  switch (id) {
    case 'azure':
      return 'Azure'
    case 'gemini':
      return 'Gemini'
    case 'groq':
      return 'Groq'
    case 'openrouter':
      return 'OR:free'
    case 'anthropic':
      return 'Claude'
  }
}

export function getActiveVisionProviderLabel(
  env: Record<string, string | undefined> = process.env,
  now = Date.now()
): string {
  const slots = getConfiguredVisionSlots(env)
  if (slots.length === 0) return 'None'

  const orderedProviders: VisionProviderId[] = []
  for (const s of slots) {
    if (!orderedProviders.includes(s.id)) orderedProviders.push(s.id)
  }

  const chainLabel = orderedProviders.map(shortProviderLabel).join(' → ')
  const geminiBusy = (providerCooldownUntil.get('gemini') || 0) > now

  if (lastActiveVisionState && now - lastActiveVisionState.at < 120_000) {
    const activeName = shortProviderLabel(lastActiveVisionState.provider)
    if (lastActiveVisionState.wasFailover || (geminiBusy && lastActiveVisionState.provider !== 'gemini')) {
      return `${activeName} (${lastActiveVisionState.latencyMs}ms · failover)`
    }
    if (orderedProviders.length > 1) {
      return `${activeName} (${lastActiveVisionState.latencyMs}ms) · ${chainLabel}`
    }
    return `${activeName} (${lastActiveVisionState.latencyMs}ms)`
  }

  if (orderedProviders.length === 1) {
    const first = slots[0]
    return `${first.displayName} (${first.model})`
  }
  return chainLabel
}

const SYSTEM_PROMPT = [
  'You are DOIT, an intelligent, fast, human-like Windows 11 autonomous desktop agent with strategic planning and working memory.',
  'You can open any installed Windows app by name with action="open_app", then click, type, and navigate inside it.',
  'Given the user goal, your current Plan, your Working Memory (facts you extracted earlier), recent Actions, and a screenshot of the CURRENT screen,',
  'think carefully and return ONLY one valid JSON object:',
  '{',
  '  "thought": "1 short sentence analyzing what is on screen, whether the last step worked, and the smartest next move",',
  '  "plan": ["optional updated short checklist when starting or revising strategy"],',
  '  "remember": { "optional_key": "important facts read from screen (resume skills, contact email, progress count, etc.)" },',
  '  "actions": [ { "action": "click"|"right_click"|"double_click"|"drag"|"fill"|"type"|"hotkey"|"scroll"|"wait"|"annotate"|"open_app"|"open_url"|"done"|"ask", "kind": "circle"|"arrow"|"rect"|"label", "x": 0..1, "y": 0..1, "toX": 0..1, "toY": 0..1, "text": string, "keys": string, "appName": string, "url": string, "deltaY": number, "ms": number, "label": "short 2-5 word status", "answer": "concise summary when done or ask" } ]',
  '}',
  '',
  'CORE INTELLIGENCE RULES:',
  '1. THINK FIRST & REMEMBER FACTS:',
  '   - Always inspect what is ACTUALLY on screen right now before acting.',
  '   - Whenever you read important info on screen (resume details, skills, target role, someone’s email address, job titles, form fields), save it immediately in "remember" so you never forget it after switching tabs/apps!',
  '2. BE FAST WITH MICRO-BATCHES:',
  '   - You may put 1-4 consecutive actions in "actions" when they do NOT need an intermediate screenshot (e.g., [{"action":"hotkey","keys":"^l","label":"Focus URL bar"},{"action":"type","text":"mail.google.com","label":"Type Gmail"},{"action":"hotkey","keys":"{ENTER}","label":"Open Gmail"}]).',
  '   - STOP the batch right before any visual click whose coordinates depend on a new page/dialog loading!',
  '3. SMART EMAIL WORKFLOW (Gmail / Outlook / Webmail):',
  '   - NEVER use Gmail "?view=cm" shortcuts. Act like a fast human.',
  '   - If asked to email someone by name without an email address: first try typing their name in Compose "To" autocomplete; if not found, search their name in Gmail’s top "Search mail" bar, read their real "name@domain.com" from a matching message, save it in "remember", then click Compose, fill To/Subject/Body cleanly, and finish with action="ask" to confirm before clicking Send.',
  '4. SMART JOB APPLICATION & MULTI-SITE WORKFLOW:',
  '   - If asked to apply to jobs or message recruiters using a resume on screen:',
  '     a) First read the visible resume carefully (scroll if needed) and save candidate_name, email, phone, target_roles, top_skills, experience_summary, and links into "remember".',
  '     b) Open Chrome and navigate to LinkedIn Jobs / requested job portals via ^l + URL + {ENTER}.',
  '     c) Search roles matching the remembered skills/title, open matching listings, fill application forms accurately using remembered facts, and draft tailored outreach messages.',
  '     d) Track progress in "remember" (e.g. "prepared_count": "2").',
  '     e) If a login, 2FA, or CAPTCHA blocks you, use action="ask" so the user completes it directly.',
  '5. FORM READING & FILLING:',
  '   - Use action="fill" with (x, y) and "text" to click, Ctrl+A, clear, and paste the exact value in ONE fast step.',
  '   - Never invent missing personal info, dates, or IDs — use action="ask". Never type into password/OTP/card fields.',
  '   - Scroll down (deltaY=-420) if more fields are below the fold.',
  '6. CLICK PRECISION & SELF-CORRECTION:',
  '   - Target the EXACT visual center (horizontal & vertical center of button text/icon), NEVER the bottom edge.',
  '   - If the previous click had no visible effect, adjust y upward slightly (y - 0.012) or pick the clearer label instead of repeating the same missed coordinate.',
  '7. VISUAL GUIDANCE & ANNOTATIONS (Skydive style):',
  '   - When asked to "show me where...", "point to...", "circle...", "highlight...", or when in Guide-only mode, emit action="annotate" with kind="circle"|"arrow"|"rect"|"label", exact (x, y) [and toX/toY for arrow], and a crisp label, then action="done" explaining what you highlighted — do NOT click when only asked to show/guide!',
  '8. SAFETY BOUNDARIES:',
  '   - NEVER click final Send, Submit Application, Pay, Buy, or Delete without emitting action="ask" first so the user can approve.',
  '   - When you need the user, action="ask" MUST include a clear question in "answer" (what you need and why). Do not continue until they reply.',
  '   - NEVER put "{ENTER}" or "{TAB}" inside "text" — always emit a separate action="hotkey" step.',
  '   - When the goal is complete, return action="done" with a concise, human summary in "answer".'
].join('\n')

class VisionProviderError extends Error {
  status: number
  constructor(message: string, status = 0) {
    super(message)
    this.name = 'VisionProviderError'
    this.status = status
  }
}

const COMPACT_GROQ_PROMPT = [
  'You are DOIT, a fast Windows 11 autonomous desktop agent. Look at the screenshot and return ONLY one valid JSON object:',
  '{"thought":"1 short sentence","plan":["optional steps"],"remember":{"optional_key":"facts read from screen"},"actions":[{"action":"click"|"right_click"|"double_click"|"drag"|"fill"|"type"|"hotkey"|"scroll"|"wait"|"annotate"|"open_app"|"open_url"|"done"|"ask","kind":"circle"|"arrow"|"rect"|"label","x":0..1,"y":0..1,"toX":0..1,"toY":0..1,"text":"string","keys":"^l|{ENTER}","appName":"string","url":"string","deltaY":-420,"ms":500,"label":"2-4 words","answer":"final reply"}]}',
  'Rules: (1) Coordinates x,y are normalized 0..1 at the EXACT visual center of the button/input. (2) Batch 1-3 actions that do not need a fresh screenshot (e.g. ^l + type URL + {ENTER}). Never put {ENTER} inside text. (3) Use action="fill" with x,y,text to click+clear+paste in one step. (4) For Gmail: search sender in Search mail if email unknown, save in remember, then Compose. (5) Never click final Send/Pay/Buy/Delete or type passwords — use action="ask". (6) Return action="done" when complete.'
].join('\n')

function buildAzureUrl(slot: VisionProviderSlot): string {
  const endpoint = slot.endpoint || ''
  if (/\/chat\/completions/i.test(endpoint)) return endpoint
  if (/\/openai\/v1\/?$/i.test(endpoint)) return `${endpoint}/chat/completions`
  return `${endpoint}/openai/deployments/${encodeURIComponent(slot.model)}/chat/completions?api-version=${encodeURIComponent(slot.apiVersion || '2025-01-01-preview')}`
}

export function extractActionBatch(raw: VisionBrainResponse | null): AtomicVisionAction[] {
  if (!raw) return []
  if (Array.isArray(raw.actions) && raw.actions.length > 0) {
    return raw.actions.filter((a) => a && typeof a.action === 'string').slice(0, 5)
  }
  if (raw.action) {
    return [
      {
        action: raw.action,
        x: raw.x,
        y: raw.y,
        toX: raw.toX,
        toY: raw.toY,
        kind: raw.kind,
        text: raw.text,
        keys: raw.keys,
        appName: raw.appName,
        url: raw.url,
        deltaY: raw.deltaY,
        ms: raw.ms,
        label: raw.label || raw.action,
        answer: raw.answer
      }
    ]
  }
  return []
}

function parseVisionJson(raw: string, providerName: string): VisionBrainResponse {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
  const match = cleaned.match(/\{[\s\S]*\}/)
  if (!match) {
    throw new VisionProviderError(`${providerName} returned non-JSON response`, 502)
  }
  try {
    const parsed = JSON.parse(match[0]) as VisionBrainResponse
    if (extractActionBatch(parsed).length === 0) {
      throw new VisionProviderError(`${providerName} returned empty action list`, 502)
    }
    return parsed
  } catch (err) {
    if (err instanceof VisionProviderError) throw err
    throw new VisionProviderError(`${providerName} returned malformed JSON`, 502)
  }
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  providerLabel: string
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (controller.signal.aborted || /abort/i.test(msg)) {
      throw new VisionProviderError(`${providerLabel} timed out after ${timeoutMs}ms`, 408)
    }
    throw new VisionProviderError(`${providerLabel} network error: ${msg.slice(0, 140)}`, 503)
  } finally {
    clearTimeout(timer)
  }
}

async function callVisionSlot(
  slot: VisionProviderSlot,
  userText: string,
  base64Img: string,
  mimeType: 'image/png' | 'image/jpeg',
  fetchImpl: typeof fetch
): Promise<VisionBrainResponse> {
  if (slot.id === 'azure' && slot.key === 'gateway') {
    const token = await getGatewayToken(slot.endpoint || getGatewayUrl())
    const res = await fetchWithTimeout(
      fetchImpl,
      `${(slot.endpoint || getGatewayUrl()).replace(/\/+$/, '')}/v1/vision`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          system: SYSTEM_PROMPT,
          prompt: userText,
          imageBase64: base64Img,
          mimeType
        })
      },
      slot.timeoutMs,
      'DOIT gateway vision'
    )
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '')
      throw new VisionProviderError(`DOIT gateway vision HTTP ${res.status}: ${errTxt.slice(0, 200)}`, res.status)
    }
    const data = (await res.json()) as { content?: string }
    return parseVisionJson(data.content || '', 'DOIT gateway vision')
  }

  if (slot.id === 'azure') {
    const url = buildAzureUrl(slot)
    // GPT-5 / GPT-6 / o-series deployments reject non-default temperature and run fastest with reasoning_effort: 'low'
    const isFixedTempReasoning = /^(gpt-[56]|o[1-9])/i.test(slot.model)
    const body: Record<string, unknown> = {
      model: slot.model,
      max_completion_tokens: 1000,
      response_format: { type: 'json_object' },
      ...(isFixedTempReasoning ? { reasoning_effort: 'low' } : { temperature: 0.1 }),
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            { type: 'text', text: userText },
            {
              type: 'image_url',
              image_url: { url: `data:${mimeType};base64,${base64Img}`, detail: 'high' }
            }
          ]
        }
      ]
    }
    const res = await fetchWithTimeout(
      fetchImpl,
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'api-key': slot.key },
        body: JSON.stringify(body)
      },
      slot.timeoutMs,
      `Azure (${slot.model})`
    )
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '')
      throw new VisionProviderError(`Azure (${slot.model}) HTTP ${res.status}: ${errTxt.slice(0, 200)}`, res.status)
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> }
    return parseVisionJson(data.choices?.[0]?.message?.content || '', `Azure (${slot.model})`)
  }

  if (slot.id === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(slot.model)}:generateContent?key=${encodeURIComponent(slot.key)}`
    const res = await fetchWithTimeout(
      fetchImpl,
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
          generationConfig: { temperature: 0.1, maxOutputTokens: 600, responseMimeType: 'application/json' },
          contents: [
            {
              role: 'user',
              parts: [
                { text: userText },
                { inline_data: { mime_type: mimeType, data: base64Img } }
              ]
            }
          ]
        })
      },
      slot.timeoutMs,
      `Gemini (${slot.model})`
    )
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '')
      throw new VisionProviderError(`Gemini (${slot.model}) HTTP ${res.status}: ${errTxt.slice(0, 200)}`, res.status)
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
    }
    return parseVisionJson(data.candidates?.[0]?.content?.parts?.[0]?.text || '', `Gemini (${slot.model})`)
  }

  if (slot.id === 'groq') {
    // Use compact prompt on Groq so input tokens stay low (fast LPU + preserves Groq ITPM budget!)
    const combinedPrompt = `${COMPACT_GROQ_PROMPT}\n\n${userText}\n\nRespond strictly with one valid JSON object.`
    const res = await fetchWithTimeout(
      fetchImpl,
      'https://api.groq.com/openai/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${slot.key}`
        },
        body: JSON.stringify({
          model: slot.model,
          temperature: 0.1,
          max_completion_tokens: 550,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: combinedPrompt },
                {
                  type: 'image_url',
                  image_url: { url: `data:${mimeType};base64,${base64Img}` }
                }
              ]
            }
          ]
        })
      },
      slot.timeoutMs,
      `Groq (${slot.model})`
    )
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '')
      throw new VisionProviderError(`Groq (${slot.model}) HTTP ${res.status}: ${errTxt.slice(0, 200)}`, res.status)
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> }
    return parseVisionJson(data.choices?.[0]?.message?.content || '', `Groq (${slot.model})`)
  }

  if (slot.id === 'openrouter') {
    // Hard safety invariant: NEVER allow a paid OpenRouter model to be requested!
    if (!isFreeOpenRouterModel(slot.model)) {
      throw new VisionProviderError(`Blocked non-free OpenRouter model: ${slot.model}`, 403)
    }
    // Merge instructions into the user turn (Gemma/free providers frequently reject role:"system" with images).
    const combinedPrompt = `${SYSTEM_PROMPT}\n\n---\n\n${userText}\n\nReturn ONLY raw valid JSON (no markdown, no explanation).`
    const isReasoningModel = /reasoning|r1|thinking/i.test(slot.model)
    const res = await fetchWithTimeout(
      fetchImpl,
      'https://openrouter.ai/api/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${slot.key}`,
          'HTTP-Referer': 'https://doit-sarvam.vercel.app',
          'X-Title': 'DOIT Desktop Agent'
        },
        body: JSON.stringify({
          model: slot.model,
          temperature: 0.1,
          max_tokens: isReasoningModel ? 1400 : 550,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: combinedPrompt },
                {
                  type: 'image_url',
                  image_url: { url: `data:${mimeType};base64,${base64Img}` }
                }
              ]
            }
          ]
        })
      },
      slot.timeoutMs,
      `OpenRouter (${slot.model})`
    )
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '')
      throw new VisionProviderError(`OpenRouter (${slot.model}) HTTP ${res.status}: ${errTxt.slice(0, 200)}`, res.status)
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> }
    return parseVisionJson(data.choices?.[0]?.message?.content || '', `OpenRouter (${slot.model})`)
  }

  // Anthropic Claude vision fallback
  const res = await fetchWithTimeout(
    fetchImpl,
    'https://api.anthropic.com/v1/messages',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': slot.key,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: slot.model,
        max_tokens: 650,
        system: SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: mimeType, data: base64Img } },
              { type: 'text', text: userText }
            ]
          }
        ]
      })
    },
    slot.timeoutMs,
    `Anthropic (${slot.model})`
  )
  if (!res.ok) {
    const errTxt = await res.text().catch(() => '')
    throw new VisionProviderError(`Anthropic (${slot.model}) HTTP ${res.status}: ${errTxt.slice(0, 200)}`, res.status)
  }
  const data = (await res.json()) as { content?: Array<{ text?: string }> }
  return parseVisionJson(data.content?.[0]?.text || '', `Anthropic (${slot.model})`)
}

function recordSlotFailure(slot: VisionProviderSlot, err: unknown, now: number): string {
  const status = err instanceof VisionProviderError ? err.status : 0
  const message = err instanceof Error ? err.message : String(err)

  // Auth / billing error -> cool down the entire provider for 5 minutes
  if (status === 401 || status === 402 || status === 403) {
    providerCooldownUntil.set(slot.id, now + 300_000)
    providerCooldownReason.set(slot.id, 'auth/key')
    return message
  }

  if (slot.id === 'gemini') {
    const reason = /high demand|overload|503|unavailable/i.test(message)
      ? 'high demand'
      : /429|quota|rate|resource_exhausted/i.test(message)
      ? 'rate limit'
      : status === 408
      ? 'timeout'
      : 'error'
    // If Gemini is experiencing high demand / rate limit / timeout, cool down the entire Gemini provider
    // immediately so we hop straight to Groq LPU (635ms) instead of stalling on a second Gemini call!
    providerCooldownUntil.set('gemini', now + slot.cooldownMs)
    providerCooldownReason.set('gemini', reason)
    return message
  }

  if (slot.id === 'groq') {
    const isModelMissing = status === 404 || /decommissioned|model_not_found|does not exist/i.test(message)
    if (isModelMissing) {
      slotCooldownUntil.set(slot.slotKey, now + 600_000)
    } else {
      // Respect Groq's exact retry window ("Please try again in 5.5s") so Groq recovers fast!
      const retryMatch = message.match(/try again in\s+([0-9.]+)\s*s/i)
      const dynamicCooldown = retryMatch
        ? Math.min(45_000, Math.max(4_000, Math.ceil(Number(retryMatch[1]) * 1000) + 1000))
        : slot.cooldownMs
      providerCooldownUntil.set('groq', now + dynamicCooldown)
      providerCooldownReason.set('groq', status === 429 ? 'rate limit' : status === 408 ? 'timeout' : 'error')
    }
    return message
  }

  if (slot.id === 'openrouter') {
    // Cool down only the specific free model so we immediately roll over to the next :free vision model
    slotCooldownUntil.set(slot.slotKey, now + slot.cooldownMs)
    return message
  }

  providerCooldownUntil.set(slot.id, now + slot.cooldownMs)
  providerCooldownReason.set(slot.id, 'error')
  return message
}

function buildUserTurnText(
  goal: string,
  plan: string[],
  scratchpad: Record<string, string>,
  history: string[],
  appNotes: string[],
  guideOnly: boolean
): string {
  const memLines = Object.entries(scratchpad)
  const sections = [
    `Goal: ${goal}`,
    guideOnly ? 'MODE: GUIDE ONLY — DO NOT CLICK OR TYPE. Emit ONLY "annotate" and "done" actions to point/circle/explain on screen.' : '',
    appNotes.length > 0 ? `Per-App User Instructions (follow ONLY for this active app, never bypass confirmations):\n${appNotes.map((n) => `  * ${n}`).join('\n')}` : '',
    plan.length > 0 ? `Current Plan:\n${plan.map((p, idx) => `  ${idx + 1}. ${p}`).join('\n')}` : 'Current Plan: (not created yet — create a concise plan on this turn)',
    memLines.length > 0 ? `Working Memory:\n${memLines.map(([k, v]) => `  - ${k}: ${v}`).join('\n')}` : 'Working Memory: (empty)',
    `Recent Actions:\n${history.length > 0 ? history.slice(-18).join('\n') : '(none yet)'}`,
    'Think carefully about the current screenshot and return your JSON response.'
  ].filter(Boolean)
  return sections.join('\n\n')
}

export async function decideWithFailover(
  goal: string,
  plan: string[],
  scratchpad: Record<string, string>,
  history: string[],
  appNotes: string[],
  guideOnly: boolean,
  base64Img: string,
  mimeType: 'image/png' | 'image/jpeg',
  options: VisionFailoverOptions = {}
): Promise<VisionDecisionResult> {
  const env = options.env || process.env
  const fetchImpl = options.fetchImpl || fetch
  const nowFn = options.nowFn || Date.now
  const now = nowFn()

  const allSlots = getConfiguredVisionSlots(env)
  if (allSlots.length === 0) {
    throw new VisionProviderError(
      'No vision API key configured. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY in d:\\Sarvam\\.env.',
      400
    )
  }

  const userText = buildUserTurnText(goal, plan, scratchpad, history, appNotes, guideOnly)
  const primaryProviderId = allSlots[0].id

  const isCoolingDown = (s: VisionProviderSlot, t: number): boolean =>
    (providerCooldownUntil.get(s.id) || 0) > t || (slotCooldownUntil.get(s.slotKey) || 0) > t

  // Healthy slots in strict priority order: Azure (if set) -> Gemini -> Groq -> OpenRouter (:free) -> Anthropic
  let candidates = allSlots.filter((s) => !isCoolingDown(s, now))
  const allCoolingDown = candidates.length === 0
  // If every configured slot happens to be cooling down simultaneously, probe soonest-expiring first so we recover fast
  if (allCoolingDown) {
    candidates = [...allSlots].sort((a, b) => {
      const untilA = Math.max(providerCooldownUntil.get(a.id) || 0, slotCooldownUntil.get(a.slotKey) || 0)
      const untilB = Math.max(providerCooldownUntil.get(b.id) || 0, slotCooldownUntil.get(b.slotKey) || 0)
      return untilA - untilB
    })
  }

  const errors: string[] = []
  const failedOverFrom: string[] = []
  const failedProvidersThisTurn = new Set<VisionProviderId>()
  let openRouterAttempts = 0

  for (let i = 0; i < candidates.length; i++) {
    const slot = candidates[i]
    const tNow = nowFn()

    // Skip slots whose provider was cooled down (or already suffered a provider-wide failure this turn)
    if (allCoolingDown) {
      if (failedProvidersThisTurn.has(slot.id)) continue
    } else if (isCoolingDown(slot, tNow)) {
      continue
    }

    // Try up to 6 OpenRouter :free models in a single turn (429/503 fail in ~150-250ms, so rolling to a healthy free model is fast!)
    if (slot.id === 'openrouter') {
      if (openRouterAttempts >= 6) continue
      openRouterAttempts += 1
    }

    const t0 = nowFn()
    try {
      const decision = await callVisionSlot(slot, userText, base64Img, mimeType, fetchImpl)
      const latencyMs = Math.max(1, nowFn() - t0)
      const wasFailover = failedOverFrom.length > 0 || slot.id !== primaryProviderId

      // Clear any stale cooldown on success
      providerCooldownUntil.delete(slot.id)
      slotCooldownUntil.delete(slot.slotKey)
      providerCooldownReason.delete(slot.id)

      lastActiveVisionState = {
        provider: slot.id,
        model: slot.model,
        latencyMs,
        at: nowFn(),
        wasFailover
      }

      if (wasFailover) {
        console.log(`[DOIT Vision] Served by ${slot.displayName} (${slot.model}) in ${latencyMs}ms`)
      }

      return {
        decision,
        provider: slot.id,
        model: slot.model,
        latencyMs,
        failedOverFrom
      }
    } catch (err) {
      const prevProviderCooldown = providerCooldownUntil.get(slot.id) || 0
      const errMsg = recordSlotFailure(slot, err, nowFn())
      if ((providerCooldownUntil.get(slot.id) || 0) > prevProviderCooldown) {
        failedProvidersThisTurn.add(slot.id)
      }
      errors.push(`${slot.displayName}/${slot.model}: ${errMsg}`)
      failedOverFrom.push(slot.displayName)

      // Peek at next eligible slot for crisp failover logging/UI update
      const nextSlot = candidates.slice(i + 1).find((next) =>
        allCoolingDown ? !failedProvidersThisTurn.has(next.id) : !isCoolingDown(next, nowFn())
      )
      if (nextSlot) {
        console.warn(
          `[DOIT Vision] ${slot.displayName} (${slot.model}) failed -> failing over immediately to ${nextSlot.displayName} (${nextSlot.model}). Reason: ${errMsg.slice(0, 140)}`
        )
        if (nextSlot.id !== slot.id) {
          options.onFailover?.(slot.displayName, nextSlot.displayName, errMsg)
        }
      }
    }
  }

  throw new VisionProviderError(
    `All configured vision providers failed. ${errors.slice(0, 3).join(' | ')}`,
    503
  )
}

function cursorDistance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

async function waitIfUserInterrupting(
  lastAgentPos: { x: number; y: number } | null,
  callbacks: VisionLoopCallbacks,
  lastHintNorm: { x: number; y: number },
  moveThresholdPx = 42,
  settleMs = 1500
): Promise<boolean> {
  if (!lastAgentPos) return false
  const initial = await getCursorPos()
  if (!initial.ok) return false
  if (cursorDistance(initial, lastAgentPos) <= moveThresholdPx) return false

  callbacks.onStepLog?.('Paused — waiting for you…')
  callbacks.onCursorHint({
    x: lastHintNorm.x,
    y: lastHintNorm.y,
    label: 'Paused — waiting for you…',
    active: true
  })

  let prev = initial
  let stillSince = Date.now()
  while (!callbacks.isCancelled()) {
    await new Promise((r) => setTimeout(r, 220))
    const curr = await getCursorPos()
    if (!curr.ok) break
    if (cursorDistance(curr, prev) > 10) {
      prev = curr
      stillSince = Date.now()
    } else if (Date.now() - stillSince >= settleMs) {
      return true
    }
  }
  return false
}

export async function runVisualComputerLoop(
  goal: string,
  callbacks: VisionLoopCallbacks,
  maxSteps?: number
): Promise<{ ok: boolean; summary: string; screenshots: number }> {
  if (!hasVisionKey()) {
    return {
      ok: false,
      summary:
        'Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY in d:\\Sarvam\\.env to enable visual screen clicking.',
      screenshots: 0
    }
  }

  // Give multi-item workflows (e.g. applying to multiple jobs, outreach, bulk forms) a larger turn budget
  const isLargeWorkflow = /\b(apply|jobs|linkedin|resume|cv|recruiters|outreach|50|60|all\s+of|multiple|batch)\b/i.test(goal)
  const stepBudget = maxSteps ?? (isLargeWorkflow ? 80 : 30)

  let activeGoal = goal
  const history: string[] = []
  let plan: string[] = []
  const scratchpad: Record<string, string> = {}
  let screenshots = 0
  let actionCount = 0
  let lastAgentPos: { x: number; y: number } | null = null
  let lastHintNorm = { x: 0.5, y: 0.5 }

  callbacks.onCursorHint({ x: lastHintNorm.x, y: lastHintNorm.y, label: 'Thinking…', active: true })

  try {
    for (let turn = 0; turn < stepBudget; turn++) {
      if (callbacks.isCancelled()) {
        return { ok: false, summary: 'Cancelled by user.', screenshots }
      }

      // Live mid-task voice redirection (OpenAI Skydive style!)
      const redirect = callbacks.consumeRedirect?.()
      if (redirect) {
        activeGoal = `${activeGoal}\n[USER REDIRECTED MID-TASK]: ${redirect}`
        history.push(`(User redirected mid-task: "${redirect}")`)
        callbacks.onStepLog?.(`Redirecting: ${redirect.slice(0, 28)}`)
      }

      const interrupted = await waitIfUserInterrupting(lastAgentPos, callbacks, lastHintNorm)
      if (interrupted) {
        if (callbacks.isCancelled()) {
          return { ok: false, summary: 'Cancelled by user.', screenshots }
        }
        history.push('(User intervened manually — re-observed fresh screen)')
        callbacks.onStepLog?.('Resuming from current screen…')
        callbacks.onCursorHint({ x: lastHintNorm.x, y: lastHintNorm.y, label: 'Resuming…', active: true })
        const resumedPos = await getCursorPos()
        if (resumedPos.ok) lastAgentPos = { x: resumedPos.x, y: resumedPos.y }
      }

      // Fetch foreground app for per-app notes (14ms warm check) + capture fast 1280px JPEG in parallel!
      const [fg, cap] = await Promise.all([
        callbacks.getPerAppNotes ? getForegroundWindow() : Promise.resolve({ ok: false, hwnd: 0, processName: '', title: '' }),
        captureScreenBase64Png(
          callbacks.display.primary
            ? undefined
            : {
                x: callbacks.display.x,
                y: callbacks.display.y,
                width: callbacks.display.width,
                height: callbacks.display.height
              },
          { format: 'jpeg', maxWidth: 1280 }
        )
      ])
      if (!cap.ok || !cap.base64Png) {
        return { ok: false, summary: cap.error || 'Screen capture failed.', screenshots }
      }
      screenshots += 1

      const appNotes =
        callbacks.getPerAppNotes && fg.ok ? callbacks.getPerAppNotes(fg.processName, fg.title) : []

      const captureDisplay: DisplayInfo = {
        ...callbacks.display,
        x: cap.x,
        y: cap.y,
        width: cap.width || callbacks.display.width,
        height: cap.height || callbacks.display.height
      }

      const turnResult = await decideWithFailover(
        activeGoal,
        plan,
        scratchpad,
        history,
        appNotes,
        Boolean(callbacks.guideOnly),
        cap.base64Png,
        cap.mimeType,
        {
          onFailover: (_from, to) => {
            callbacks.onStepLog?.(`Switching to ${to}…`)
          }
        }
      )
      const decision = turnResult.decision
      if (!decision) {
        return { ok: false, summary: 'Vision model returned no valid plan/action.', screenshots }
      }

      // Persist strategic plan & extracted facts into working memory
      if (Array.isArray(decision.plan) && decision.plan.length > 0) {
        plan = decision.plan.slice(0, 8).map((s) => String(s))
      }
      if (decision.remember && typeof decision.remember === 'object') {
        for (const [k, v] of Object.entries(decision.remember)) {
          if (k && v !== undefined && v !== null) {
            scratchpad[String(k)] = String(v).slice(0, 400)
          }
        }
      }
      if (decision.thought) {
        console.log(
          `[DOIT Brain #${turn + 1} · ${turnResult.provider}/${turnResult.model} · ${turnResult.latencyMs}ms] ${decision.thought}`
        )
      }

      const batch = extractActionBatch(decision)
      if (batch.length === 0) {
        return { ok: false, summary: 'Vision model returned an empty action list.', screenshots }
      }

      // Check once more right before firing OS input in case the user grabbed the mouse while thinking
      const interruptedDuringThink = await waitIfUserInterrupting(lastAgentPos, callbacks, lastHintNorm)
      if (interruptedDuringThink) {
        history.push('(User moved mouse while planning — re-checking screen)')
        const resumedPos = await getCursorPos()
        if (resumedPos.ok) lastAgentPos = { x: resumedPos.x, y: resumedPos.y }
        turn -= 1
        continue
      }

      let askedThisTurn = false
      for (const step of batch) {
        if (callbacks.isCancelled()) {
          return { ok: false, summary: 'Cancelled by user.', screenshots }
        }

        callbacks.onStepLog?.(step.label || step.action)

        if (step.action === 'done') {
          const needsWork = /\b(open|click|type|fill|go to|launch|search|play|write|compose|check)\b/i.test(activeGoal)
          if (needsWork && actionCount === 0) {
            const fg = await getForegroundWindow()
            const alreadyOpen =
              /\b(gmail|inbox|e-?mail|mail)\b/i.test(activeGoal) && /gmail|inbox|mail/i.test(`${fg.title} ${fg.processName}`)
            if (!alreadyOpen) {
              history.push('(Rejected done: no desktop action has been taken yet)')
              callbacks.onStepLog?.('Still working…')
              continue
            }
          }
          callbacks.onCursorHint(null)
          return { ok: true, summary: step.answer || step.label || 'Completed.', screenshots }
        }

        if (step.action === 'ask') {
          callbacks.onCursorHint(null)
          const question = (step.answer || step.label || 'I need your input before I continue.').trim()
          callbacks.onStepLog?.(question.slice(0, 42))
          if (!callbacks.onAskUser) {
            return { ok: false, summary: question, screenshots }
          }
          const reply = await callbacks.onAskUser({
            question,
            reason: step.label && step.label !== question ? step.label : 'DOIT needs a decision before continuing.',
            needsText: true,
            options: ['Yes, continue', 'No, stop']
          })
          if (callbacks.isCancelled() || !reply.approved) {
            return { ok: false, summary: 'Stopped at your request.', screenshots }
          }
          const answer = (reply.value || 'yes, continue').trim()
          history.push(`(User answered: "${answer.slice(0, 180)}")`)
          activeGoal = `${activeGoal}\n[USER ANSWERED]: ${answer}`
          askedThisTurn = true
          break
        }

        actionCount += 1

        // Skydive-style on-screen visual annotations (circles, glowing arrows, rects, labels)
        if (step.action === 'annotate' && typeof step.x === 'number' && typeof step.y === 'number') {
          callbacks.onAnnotate?.({
            kind: step.kind || (typeof step.toX === 'number' ? 'arrow' : 'circle'),
            x: step.x,
            y: step.y,
            x2: step.toX,
            y2: step.toY,
            label: step.label,
            color: callbacks.annotationColor || '#38bdf8'
          })
          history.push(`${actionCount}. annotate ${step.kind || 'circle'} (${step.x.toFixed(2)}, ${step.y.toFixed(2)}) [${step.label}]`)
          await new Promise((r) => setTimeout(r, 90))
          continue
        }

        // Honest Guide-mode boundary: refuse every OS-mutating input when guideOnly is true
        if (callbacks.guideOnly) {
          history.push(`${actionCount}. blocked "${step.action}" in guide-only mode`)
          continue
        }

        if (step.action === 'click' && typeof step.x === 'number' && typeof step.y === 'number') {
          const pt = mapNormalizedToDisplay(step.x, step.y, captureDisplay)
          lastHintNorm = { x: step.x, y: step.y }
          callbacks.onCursorHint({ x: step.x, y: step.y, label: step.label, active: true })
          await new Promise((r) => setTimeout(r, 120))
          const res = await clickAtScreenPosition(pt.x, pt.y, callbacks.cursorSpeed)
          lastAgentPos = { x: Math.round(pt.x), y: Math.round(pt.y) }
          history.push(`${actionCount}. click (${step.x.toFixed(3)}, ${step.y.toFixed(3)}) [${step.label}] — ${res.summary}`)
        } else if (step.action === 'right_click' && typeof step.x === 'number' && typeof step.y === 'number') {
          const pt = mapNormalizedToDisplay(step.x, step.y, captureDisplay)
          lastHintNorm = { x: step.x, y: step.y }
          callbacks.onCursorHint({ x: step.x, y: step.y, label: step.label, active: true })
          await new Promise((r) => setTimeout(r, 120))
          const res = await rightClickAtScreenPosition(pt.x, pt.y, callbacks.cursorSpeed)
          lastAgentPos = { x: Math.round(pt.x), y: Math.round(pt.y) }
          history.push(`${actionCount}. right_click (${step.x.toFixed(3)}, ${step.y.toFixed(3)}) — ${res.summary}`)
        } else if (step.action === 'double_click' && typeof step.x === 'number' && typeof step.y === 'number') {
          const pt = mapNormalizedToDisplay(step.x, step.y, captureDisplay)
          lastHintNorm = { x: step.x, y: step.y }
          callbacks.onCursorHint({ x: step.x, y: step.y, label: step.label, active: true })
          await new Promise((r) => setTimeout(r, 110))
          await clickAtScreenPosition(pt.x, pt.y, callbacks.cursorSpeed)
          await new Promise((r) => setTimeout(r, 55))
          const res = await clickAtScreenPosition(pt.x, pt.y, 'fast')
          lastAgentPos = { x: Math.round(pt.x), y: Math.round(pt.y) }
          history.push(`${actionCount}. double_click (${step.x.toFixed(3)}, ${step.y.toFixed(3)}) — ${res.summary}`)
        } else if (
          step.action === 'drag' &&
          typeof step.x === 'number' &&
          typeof step.y === 'number' &&
          typeof step.toX === 'number' &&
          typeof step.toY === 'number'
        ) {
          const fromPt = mapNormalizedToDisplay(step.x, step.y, captureDisplay)
          const toPt = mapNormalizedToDisplay(step.toX, step.toY, captureDisplay)
          lastHintNorm = { x: step.toX, y: step.toY }
          callbacks.onCursorHint({ x: step.toX, y: step.toY, label: step.label, active: true })
          await new Promise((r) => setTimeout(r, 120))
          const res = await dragOnScreen(fromPt.x, fromPt.y, toPt.x, toPt.y, callbacks.cursorSpeed)
          lastAgentPos = { x: Math.round(toPt.x), y: Math.round(toPt.y) }
          history.push(`${actionCount}. drag (${step.x.toFixed(2)},${step.y.toFixed(2)}) -> (${step.toX.toFixed(2)},${step.toY.toFixed(2)}) — ${res.summary}`)
        } else if (step.action === 'fill' && typeof step.x === 'number' && typeof step.y === 'number' && typeof step.text === 'string') {
          const pt = mapNormalizedToDisplay(step.x, step.y, captureDisplay)
          lastHintNorm = { x: step.x, y: step.y }
          callbacks.onCursorHint({ x: step.x, y: step.y, label: step.label, active: true })
          await new Promise((r) => setTimeout(r, 110))
          await clickAtScreenPosition(pt.x, pt.y, callbacks.cursorSpeed)
          lastAgentPos = { x: Math.round(pt.x), y: Math.round(pt.y) }
          await new Promise((r) => setTimeout(r, 60))
          await pressHotkey('^a')
          await new Promise((r) => setTimeout(r, 25))
          await pressHotkey('{BACKSPACE}')
          await new Promise((r) => setTimeout(r, 25))
          const res = await typeTextIntoActiveWindow(step.text)
          // Privacy-scrubbed history log (Freefall v0.3.1: never store raw typed text in logs)
          history.push(`${actionCount}. fill (${step.x.toFixed(3)}, ${step.y.toFixed(3)}) [${step.text.length} chars, ${step.label}] — ${res.summary}`)
        } else if (step.action === 'wait') {
          const ms = Math.max(200, Math.min(3000, Number(step.ms || 700)))
          callbacks.onCursorHint({ x: lastHintNorm.x, y: lastHintNorm.y, label: step.label, active: true })
          await new Promise((r) => setTimeout(r, ms))
          history.push(`${actionCount}. wait ${ms}ms`)
        } else if (step.action === 'type' && step.text) {
          callbacks.onCursorHint({ x: lastHintNorm.x, y: lastHintNorm.y, label: step.label, active: true })
          const res = await typeTextIntoActiveWindow(step.text)
          history.push(`${actionCount}. type [${step.text.length} chars, ${step.label}] — ${res.summary}`)
        } else if (step.action === 'hotkey' && step.keys) {
          const target = step.keys.toLowerCase().includes('l') ? { x: 0.45, y: 0.06 } : lastHintNorm
          lastHintNorm = target
          callbacks.onCursorHint({ x: target.x, y: target.y, label: step.label, active: true })
          const res = await pressHotkey(step.keys)
          history.push(`${actionCount}. hotkey ${step.keys} — ${res.summary}`)
        } else if (step.action === 'scroll') {
          callbacks.onCursorHint({ x: lastHintNorm.x, y: lastHintNorm.y, label: step.label, active: true })
          const res = await scrollWheel(step.deltaY || -360)
          history.push(`${actionCount}. scroll ${step.deltaY || -360} — ${res.summary}`)
        } else if (step.action === 'open_app' && step.appName) {
          lastHintNorm = { x: 0.5, y: 0.5 }
          callbacks.onCursorHint({ x: 0.5, y: 0.5, label: step.label, active: true })
          const res = await openAllowedApp(step.appName)
          history.push(`${actionCount}. open_app ${step.appName} — ${res.summary}`)
          await new Promise((r) => setTimeout(r, 550))
          const p = await getCursorPos()
          if (p.ok) lastAgentPos = { x: p.x, y: p.y }
        } else if (step.action === 'open_url' && step.url) {
          lastHintNorm = { x: 0.45, y: 0.06 }
          callbacks.onCursorHint({ x: 0.45, y: 0.06, label: step.label, active: true })
          const res = await openUrlInBrowser(step.url)
          history.push(`${actionCount}. open_url ${step.url} — ${res.summary}`)
          await new Promise((r) => setTimeout(r, 500))
        } else {
          history.push(`${actionCount}. skipped unknown action ${step.action}`)
        }

        await new Promise((r) => setTimeout(r, 90))
      }

      if (askedThisTurn) continue
      await new Promise((r) => setTimeout(r, 120))
    }

    return { ok: true, summary: `Completed ${stepBudget} visual brain turns (${actionCount} actions).`, screenshots }
  } catch (err) {
    return {
      ok: false,
      summary: err instanceof Error ? err.message : String(err),
      screenshots
    }
  } finally {
    callbacks.onCursorHint(null)
  }
}
