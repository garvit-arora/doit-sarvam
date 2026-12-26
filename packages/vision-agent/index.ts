// Live Visual Computer-Use Agent Brain for DOIT:
//   fast 1280px JPEG capture (1:1 physical coords) -> pause if user moves mouse ->
//   Brain thinks (thought + strategic plan + persistent working memory scratchpad) ->
//   executes atomic action or fast micro-batch -> verifies on next frame -> repeats.
// Supports Azure OpenAI (gpt-6.2-sol), Gemini (gemini-3.5-flash-lite), or Anthropic Claude
// while keeping Sarvam (saaras:v4, bulbul:v3, sarvam-105b-conversations) for voice and fast chat.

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

export interface VisionLoopCallbacks {
  onCursorHint: (hint: { x: number; y: number; label: string; active: boolean } | null) => void
  onStepLog?: (summary: string) => void
  onAnnotate?: (ann: Omit<ScreenAnnotation, 'id' | 'createdAt' | 'expiresAt'>) => void
  getPerAppNotes?: (processName: string, windowTitle: string) => string[]
  consumeRedirect?: () => string | null
  annotationColor?: string
  guideOnly?: boolean
  isCancelled: () => boolean
  cursorSpeed: CursorSpeed
  display: DisplayInfo
}

type VisionCreds =
  | { provider: 'azure'; key: string; endpoint: string; deployment: string; apiVersion: string }
  | { provider: 'gemini'; key: string }
  | { provider: 'anthropic'; key: string }

function getVisionCredentials(): VisionCreds | null {
  const azureKey = (process.env.AZURE_OPENAI_API_KEY || '').trim()
  const azureEndpoint = (process.env.AZURE_OPENAI_ENDPOINT || '').trim()
  if (azureKey.length > 8 && /^https?:\/\//i.test(azureEndpoint)) {
    return {
      provider: 'azure',
      key: azureKey,
      endpoint: azureEndpoint.replace(/\/+$/, ''),
      deployment: (process.env.AZURE_OPENAI_DEPLOYMENT || 'gpt-6.2-sol').trim(),
      apiVersion: (process.env.AZURE_OPENAI_API_VERSION || '2025-01-01-preview').trim()
    }
  }
  const gemini = (process.env.GEMINI_API_KEY || '').trim()
  if (gemini.length > 8) return { provider: 'gemini', key: gemini }
  const anthropic = (process.env.ANTHROPIC_API_KEY || '').trim()
  if (anthropic.length > 8) return { provider: 'anthropic', key: anthropic }
  return null
}

export function hasVisionKey(): boolean {
  return Boolean(getVisionCredentials())
}

export function getActiveVisionProviderLabel(): string {
  const creds = getVisionCredentials()
  if (!creds) return 'None'
  if (creds.provider === 'azure') return `Azure OpenAI (${creds.deployment})`
  if (creds.provider === 'gemini') return `Gemini (${process.env.GEMINI_VISION_MODEL || 'gemini-3.5-flash-lite'})`
  return `Anthropic (${process.env.ANTHROPIC_VISION_MODEL || 'claude-sonnet-4-20250514'})`
}

const SYSTEM_PROMPT = [
  'You are DOIT, an intelligent, fast, human-like Windows 11 autonomous desktop agent with strategic planning and working memory.',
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
  '   - NEVER put "{ENTER}" or "{TAB}" inside "text" — always emit a separate action="hotkey" step.',
  '   - When the goal is complete, return action="done" with a concise summary in "answer".'
].join('\n')

function buildAzureUrl(creds: Extract<VisionCreds, { provider: 'azure' }>): string {
  if (/\/chat\/completions/i.test(creds.endpoint)) return creds.endpoint
  if (/\/openai\/v1\/?$/i.test(creds.endpoint)) return `${creds.endpoint}/chat/completions`
  return `${creds.endpoint}/openai/deployments/${encodeURIComponent(creds.deployment)}/chat/completions?api-version=${encodeURIComponent(creds.apiVersion)}`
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

async function decideNextTurn(
  goal: string,
  plan: string[],
  scratchpad: Record<string, string>,
  history: string[],
  appNotes: string[],
  guideOnly: boolean,
  base64Img: string,
  mimeType: 'image/png' | 'image/jpeg'
): Promise<VisionBrainResponse | null> {
  const creds = getVisionCredentials()
  if (!creds) return null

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
  const userText = sections.join('\n\n')

  if (creds.provider === 'azure') {
    const url = buildAzureUrl(creds)
    const body: Record<string, unknown> = {
      model: creds.deployment,
      temperature: 0.1,
      max_completion_tokens: 700,
      response_format: { type: 'json_object' },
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
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-key': creds.key
      },
      body: JSON.stringify(body)
    })
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '')
      throw new Error(`Azure OpenAI (${creds.deployment}) HTTP ${res.status}: ${errTxt.slice(0, 220)}`)
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>
    }
    const raw = data.choices?.[0]?.message?.content || ''
    const match = raw.match(/\{[\s\S]*\}/)
    return match ? (JSON.parse(match[0]) as VisionBrainResponse) : null
  }

  if (creds.provider === 'gemini') {
    const model = process.env.GEMINI_VISION_MODEL || 'gemini-3.5-flash-lite'
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(creds.key)}`
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
        generationConfig: { temperature: 0.1, maxOutputTokens: 700, responseMimeType: 'application/json' },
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
    })
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '')
      throw new Error(`Gemini vision HTTP ${res.status}: ${errTxt.slice(0, 180)}`)
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
    }
    const raw = data.candidates?.[0]?.content?.parts?.[0]?.text || ''
    const match = raw.match(/\{[\s\S]*\}/)
    return match ? (JSON.parse(match[0]) as VisionBrainResponse) : null
  }

  // Anthropic Claude vision fallback
  const model = process.env.ANTHROPIC_VISION_MODEL || 'claude-sonnet-4-20250514'
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': creds.key,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model,
      max_tokens: 700,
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
  })
  if (!res.ok) {
    const errTxt = await res.text().catch(() => '')
    throw new Error(`Anthropic vision HTTP ${res.status}: ${errTxt.slice(0, 180)}`)
  }
  const data = (await res.json()) as { content?: Array<{ text?: string }> }
  const raw = data.content?.[0]?.text || ''
  const match = raw.match(/\{[\s\S]*\}/)
  return match ? (JSON.parse(match[0]) as VisionBrainResponse) : null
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
        'Add AZURE_OPENAI_API_KEY + AZURE_OPENAI_ENDPOINT, GEMINI_API_KEY, or ANTHROPIC_API_KEY in d:\\Sarvam\\.env to enable visual screen clicking.',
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

      const decision = await decideNextTurn(
        activeGoal,
        plan,
        scratchpad,
        history,
        appNotes,
        Boolean(callbacks.guideOnly),
        cap.base64Png,
        cap.mimeType
      )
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
        console.log(`[DOIT Brain #${turn + 1}] ${decision.thought}`)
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

      for (const step of batch) {
        if (callbacks.isCancelled()) {
          return { ok: false, summary: 'Cancelled by user.', screenshots }
        }

        callbacks.onStepLog?.(step.label || step.action)

        if (step.action === 'done') {
          callbacks.onCursorHint(null)
          return { ok: true, summary: step.answer || step.label || 'Completed.', screenshots }
        }

        if (step.action === 'ask') {
          callbacks.onCursorHint(null)
          return { ok: true, summary: step.answer || step.label, screenshots }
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
