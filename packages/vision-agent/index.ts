// Live Visual Computer-Use Agent Loop for DOIT:
//   capture screen -> check if user interrupted (pause until they stop) ->
//   vision model locates exact (x, y) & next action ->
//   glide visible Skydive cursor -> execute real click/type/hotkey/scroll -> verify -> repeat.
// Supports Azure OpenAI (gpt-6.2-sol), Gemini (gemini-3.5-flash-lite), or Anthropic Claude
// while keeping Sarvam (saaras:v4, bulbul:v3, sarvam-105b-conversations) for voice and fast chat.

import {
  captureScreenBase64Png,
  clickAtScreenPosition,
  dragOnScreen,
  getCursorPos,
  openAllowedApp,
  openUrlInBrowser,
  pressHotkey,
  rightClickAtScreenPosition,
  scrollWheel,
  typeTextIntoActiveWindow
} from '../freefall-adapter/winDesktop'
import { mapNormalizedToDisplay } from '../freefall-adapter/coordinates'
import type { CursorSpeed, DisplayInfo } from '../shared/types'

export interface VisionActionStep {
  action: 'click' | 'right_click' | 'double_click' | 'drag' | 'fill' | 'type' | 'hotkey' | 'scroll' | 'wait' | 'open_app' | 'open_url' | 'done' | 'ask'
  x?: number // normalized 0..1
  y?: number // normalized 0..1
  toX?: number // normalized 0..1 for drag
  toY?: number // normalized 0..1 for drag
  text?: string
  keys?: string
  appName?: string
  url?: string
  deltaY?: number
  ms?: number
  label: string
  answer?: string
}

export interface VisionLoopCallbacks {
  onCursorHint: (hint: { x: number; y: number; label: string; active: boolean } | null) => void
  onStepLog?: (summary: string) => void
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
  'You are DOIT, a fast human-like Windows 11 visual computer-use agent.',
  'Given a user goal, the history of actions already taken, and a screenshot of the CURRENT screen,',
  'return ONLY a single valid JSON object for the NEXT atomic action:',
  '{ "action": "click"|"right_click"|"double_click"|"drag"|"fill"|"type"|"hotkey"|"scroll"|"wait"|"open_app"|"open_url"|"done"|"ask", "x": 0..1, "y": 0..1, "toX": 0..1, "toY": 0..1, "text": string, "keys": string, "appName": string, "url": string, "deltaY": number, "ms": number, "label": "short 2-5 word status", "answer": "optional concise answer when done or ask" }',
  'Rules:',
  '- Always read and react to WHAT IS ACTUALLY ON SCREEN right now (text, receipts, PDFs, tables, forms, emails, labels, buttons, side-by-side windows). If the user changed something manually, adapt from the fresh screenshot.',
  '- Click precision:',
  '  * Aim strictly at the EXACT visual center (horizontal AND vertical center of the label/icon) of every button or input box — NEVER near the bottom edge or shadow.',
  '  * If your previous click did not open or focus the expected element, adjust y slightly upward (e.g. y - 0.012) or target the exact text center instead of repeating the same missed point.',
  '- Email & recipient lookup (Gmail / Outlook / Webmail):',
  '  * If asked to email someone by name (e.g. "mail Rahul") and you do NOT know their email address:',
  '    1. First check if typing their name in the "To" field shows a matching contact dropdown; if so, click it.',
  '    2. If NOT found in autocomplete, click the "Search mail" bar at the top, type their name, press "{ENTER}", find a message from/to them, open or read their actual "name@domain.com" email address, then click "Compose", put that exact email address into the "To" field, fill Subject & Body, and pause before Send!',
  '- Form reading & filling:',
  '  * Carefully read exact values from the visible source (receipt, document, email, webpage, or user prompt) before typing.',
  '  * Use action="fill" with (x, y) and "text" to click an input field, select-all (Ctrl+A), clear it, and type the exact value in ONE fast step!',
  '  * Never invent or guess missing personal info, dates, IDs, or payment details — use action="ask" if a required field value is missing or ambiguous.',
  '  * For checkboxes, radio buttons, and dropdowns, use action="click" on the exact option/box.',
  '  * If a form continues below the fold, use action="scroll" with deltaY=-420 to reveal the remaining fields.',
  '  * NEVER type into password, OTP, CVV, or card-number fields — use action="ask" instead.',
  '- Behave like a fast, real human operating the computer:',
  '  1. If Chrome is not already open/focused, use action="open_app" with appName="chrome".',
  '  2. To navigate, use action="hotkey" with keys="^l" (Ctrl+L) to focus the address bar, then action="type" with ONLY the clean URL (e.g. "mail.google.com"), then in the NEXT step use action="hotkey" with keys="{ENTER}".',
  '  3. If a page is still loading, use action="wait" with ms=900.',
  '  4. NEVER put "{ENTER}", "{TAB}", or newlines inside "text" — always emit a separate action="hotkey" step!',
  '  5. NEVER use Gmail "?view=cm" or pre-filled URL shortcuts. Always visually locate and click real buttons on screen using normalized 0.0..1.0 (x, y) coordinates.',
  '- x and y are normalized 0.0..1.0 coordinates inside the provided screenshot.',
  '- NEVER click Send/Submit/Pay/Delete without using action="ask" first.',
  '- When reading/answering a question or finishing a form, return action="done" with a short concise answer summarizing what was read or filled.',
  '- Keep label short (e.g. "Search mail for Rahul", "Fill Total amount", "Click Compose").'
].join('\n')

function buildAzureUrl(creds: Extract<VisionCreds, { provider: 'azure' }>): string {
  if (/\/chat\/completions/i.test(creds.endpoint)) return creds.endpoint
  if (/\/openai\/v1\/?$/i.test(creds.endpoint)) return `${creds.endpoint}/chat/completions`
  return `${creds.endpoint}/openai/deployments/${encodeURIComponent(creds.deployment)}/chat/completions?api-version=${encodeURIComponent(creds.apiVersion)}`
}

async function decideNextAction(
  goal: string,
  history: string[],
  base64Png: string
): Promise<VisionActionStep | null> {
  const creds = getVisionCredentials()
  if (!creds) return null

  const userText = `Goal: ${goal}\nActions taken so far:\n${history.length > 0 ? history.join('\n') : '(none yet)'}\nDecide the single next action as JSON.`

  if (creds.provider === 'azure') {
    const url = buildAzureUrl(creds)
    const body: Record<string, unknown> = {
      model: creds.deployment,
      temperature: 0.1,
      max_completion_tokens: 400,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            { type: 'text', text: userText },
            {
              type: 'image_url',
              image_url: { url: `data:image/png;base64,${base64Png}`, detail: 'high' }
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
    return match ? (JSON.parse(match[0]) as VisionActionStep) : null
  }

  if (creds.provider === 'gemini') {
    const model = process.env.GEMINI_VISION_MODEL || 'gemini-3.5-flash-lite'
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(creds.key)}`
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
        generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
        contents: [
          {
            role: 'user',
            parts: [
              { text: userText },
              { inline_data: { mime_type: 'image/png', data: base64Png } }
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
    return match ? (JSON.parse(match[0]) as VisionActionStep) : null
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
      max_tokens: 400,
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: base64Png } },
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
  return match ? (JSON.parse(match[0]) as VisionActionStep) : null
}

function cursorDistance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/**
 * If the user manually moved the mouse since DOIT's last action, pause automatically
 * and wait until the mouse stays idle for `settleMs` before resuming on a fresh screenshot.
 */
async function waitIfUserInterrupting(
  lastAgentPos: { x: number; y: number } | null,
  callbacks: VisionLoopCallbacks,
  lastHintNorm: { x: number; y: number },
  moveThresholdPx = 42,
  settleMs = 1600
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
    await new Promise((r) => setTimeout(r, 250))
    const curr = await getCursorPos()
    if (!curr.ok) break
    if (cursorDistance(curr, prev) > 10) {
      prev = curr
      stillSince = Date.now()
    } else if (Date.now() - stillSince >= settleMs) {
      return true // user stopped; caller should re-capture fresh screen
    }
  }
  return false
}

export async function runVisualComputerLoop(
  goal: string,
  callbacks: VisionLoopCallbacks,
  maxSteps = 25
): Promise<{ ok: boolean; summary: string; screenshots: number }> {
  if (!hasVisionKey()) {
    return {
      ok: false,
      summary:
        'Add AZURE_OPENAI_API_KEY + AZURE_OPENAI_ENDPOINT, GEMINI_API_KEY, or ANTHROPIC_API_KEY in d:\\Sarvam\\.env to enable visual screen clicking.',
      screenshots: 0
    }
  }

  const history: string[] = []
  let screenshots = 0
  let lastAgentPos: { x: number; y: number } | null = null
  let lastHintNorm = { x: 0.5, y: 0.5 }

  // Show cursor immediately when visual loop starts so the user sees DOIT is active
  callbacks.onCursorHint({ x: lastHintNorm.x, y: lastHintNorm.y, label: 'Observing screen…', active: true })

  try {
    for (let i = 0; i < maxSteps; i++) {
      if (callbacks.isCancelled()) {
        return { ok: false, summary: 'Cancelled by user.', screenshots }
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

      // Capture native DPI-aware physical primary screen (1:1 with SetCursorPos!)
      // so there is zero Electron DIP vs Win32 physical pixel drift.
      const cap = await captureScreenBase64Png(
        callbacks.display.primary
          ? undefined
          : {
              x: callbacks.display.x,
              y: callbacks.display.y,
              width: callbacks.display.width,
              height: callbacks.display.height
            }
      )
      if (!cap.ok || !cap.base64Png) {
        return { ok: false, summary: cap.error || 'Screen capture failed.', screenshots }
      }
      screenshots += 1

      // Map normalized 0..1 coordinates directly against the EXACT captured physical rectangle
      const captureDisplay: DisplayInfo = {
        ...callbacks.display,
        x: cap.x,
        y: cap.y,
        width: cap.width || callbacks.display.width,
        height: cap.height || callbacks.display.height
      }

      const step = await decideNextAction(goal, history, cap.base64Png)
      if (!step) {
        return { ok: false, summary: 'Vision model returned no valid action.', screenshots }
      }

      callbacks.onStepLog?.(step.label)

      if (step.action === 'done') {
        callbacks.onCursorHint(null)
        return { ok: true, summary: step.answer || step.label || 'Completed.', screenshots }
      }

      if (step.action === 'ask') {
        callbacks.onCursorHint(null)
        return { ok: true, summary: step.answer || step.label, screenshots }
      }

      // Check once more right before firing OS input in case the user grabbed the mouse while model was thinking
      const interruptedDuringThink = await waitIfUserInterrupting(lastAgentPos, callbacks, lastHintNorm)
      if (interruptedDuringThink) {
        history.push('(User moved mouse while planning — re-checking screen)')
        const resumedPos = await getCursorPos()
        if (resumedPos.ok) lastAgentPos = { x: resumedPos.x, y: resumedPos.y }
        i -= 1 // do not waste a step budget
        continue
      }

      if (step.action === 'click' && typeof step.x === 'number' && typeof step.y === 'number') {
        const pt = mapNormalizedToDisplay(step.x, step.y, captureDisplay)
        lastHintNorm = { x: step.x, y: step.y }
        callbacks.onCursorHint({ x: step.x, y: step.y, label: step.label, active: true })
        await new Promise((r) => setTimeout(r, 180))
        const res = await clickAtScreenPosition(pt.x, pt.y, callbacks.cursorSpeed)
        lastAgentPos = { x: Math.round(pt.x), y: Math.round(pt.y) }
        history.push(`${i + 1}. click (${step.x.toFixed(3)}, ${step.y.toFixed(3)}) — ${res.summary}`)
      } else if (step.action === 'right_click' && typeof step.x === 'number' && typeof step.y === 'number') {
        const pt = mapNormalizedToDisplay(step.x, step.y, captureDisplay)
        lastHintNorm = { x: step.x, y: step.y }
        callbacks.onCursorHint({ x: step.x, y: step.y, label: step.label, active: true })
        await new Promise((r) => setTimeout(r, 180))
        const res = await rightClickAtScreenPosition(pt.x, pt.y, callbacks.cursorSpeed)
        lastAgentPos = { x: Math.round(pt.x), y: Math.round(pt.y) }
        history.push(`${i + 1}. right_click (${step.x.toFixed(3)}, ${step.y.toFixed(3)}) — ${res.summary}`)
      } else if (step.action === 'double_click' && typeof step.x === 'number' && typeof step.y === 'number') {
        const pt = mapNormalizedToDisplay(step.x, step.y, captureDisplay)
        lastHintNorm = { x: step.x, y: step.y }
        callbacks.onCursorHint({ x: step.x, y: step.y, label: step.label, active: true })
        await new Promise((r) => setTimeout(r, 160))
        await clickAtScreenPosition(pt.x, pt.y, callbacks.cursorSpeed)
        await new Promise((r) => setTimeout(r, 60))
        const res = await clickAtScreenPosition(pt.x, pt.y, 'fast')
        lastAgentPos = { x: Math.round(pt.x), y: Math.round(pt.y) }
        history.push(`${i + 1}. double_click (${step.x.toFixed(3)}, ${step.y.toFixed(3)}) — ${res.summary}`)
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
        await new Promise((r) => setTimeout(r, 160))
        const res = await dragOnScreen(fromPt.x, fromPt.y, toPt.x, toPt.y, callbacks.cursorSpeed)
        lastAgentPos = { x: Math.round(toPt.x), y: Math.round(toPt.y) }
        history.push(`${i + 1}. drag (${step.x.toFixed(2)},${step.y.toFixed(2)}) -> (${step.toX.toFixed(2)},${step.toY.toFixed(2)}) — ${res.summary}`)
      } else if (step.action === 'fill' && typeof step.x === 'number' && typeof step.y === 'number' && typeof step.text === 'string') {
        const pt = mapNormalizedToDisplay(step.x, step.y, captureDisplay)
        lastHintNorm = { x: step.x, y: step.y }
        callbacks.onCursorHint({ x: step.x, y: step.y, label: step.label, active: true })
        await new Promise((r) => setTimeout(r, 160))
        await clickAtScreenPosition(pt.x, pt.y, callbacks.cursorSpeed)
        lastAgentPos = { x: Math.round(pt.x), y: Math.round(pt.y) }
        await new Promise((r) => setTimeout(r, 90))
        await pressHotkey('^a')
        await new Promise((r) => setTimeout(r, 40))
        await pressHotkey('{BACKSPACE}')
        await new Promise((r) => setTimeout(r, 40))
        const res = await typeTextIntoActiveWindow(step.text)
        history.push(`${i + 1}. fill (${step.x.toFixed(3)}, ${step.y.toFixed(3)}) "${step.text.slice(0, 40)}" — ${res.summary}`)
      } else if (step.action === 'wait') {
        const ms = Math.max(200, Math.min(3000, Number(step.ms || 800)))
        callbacks.onCursorHint({ x: lastHintNorm.x, y: lastHintNorm.y, label: step.label, active: true })
        await new Promise((r) => setTimeout(r, ms))
        history.push(`${i + 1}. wait ${ms}ms`)
      } else if (step.action === 'type' && step.text) {
        callbacks.onCursorHint({ x: lastHintNorm.x, y: lastHintNorm.y, label: step.label, active: true })
        const res = await typeTextIntoActiveWindow(step.text)
        history.push(`${i + 1}. type "${step.text.slice(0, 40)}" — ${res.summary}`)
      } else if (step.action === 'hotkey' && step.keys) {
        const target = step.keys.toLowerCase().includes('l') ? { x: 0.45, y: 0.06 } : lastHintNorm
        lastHintNorm = target
        callbacks.onCursorHint({ x: target.x, y: target.y, label: step.label, active: true })
        const res = await pressHotkey(step.keys)
        history.push(`${i + 1}. hotkey ${step.keys} — ${res.summary}`)
      } else if (step.action === 'scroll') {
        callbacks.onCursorHint({ x: lastHintNorm.x, y: lastHintNorm.y, label: step.label, active: true })
        const res = await scrollWheel(step.deltaY || -360)
        history.push(`${i + 1}. scroll ${step.deltaY || -360} — ${res.summary}`)
      } else if (step.action === 'open_app' && step.appName) {
        lastHintNorm = { x: 0.5, y: 0.5 }
        callbacks.onCursorHint({ x: 0.5, y: 0.5, label: step.label, active: true })
        const res = await openAllowedApp(step.appName)
        history.push(`${i + 1}. open_app ${step.appName} — ${res.summary}`)
        await new Promise((r) => setTimeout(r, 650))
        const p = await getCursorPos()
        if (p.ok) lastAgentPos = { x: p.x, y: p.y }
      } else if (step.action === 'open_url' && step.url) {
        lastHintNorm = { x: 0.45, y: 0.06 }
        callbacks.onCursorHint({ x: 0.45, y: 0.06, label: step.label, active: true })
        const res = await openUrlInBrowser(step.url)
        history.push(`${i + 1}. open_url ${step.url} — ${res.summary}`)
        await new Promise((r) => setTimeout(r, 600))
      } else {
        history.push(`${i + 1}. skipped unknown action ${step.action}`)
      }

      await new Promise((r) => setTimeout(r, 180))
    }

    return { ok: true, summary: `Completed ${maxSteps} visual steps.`, screenshots }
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
