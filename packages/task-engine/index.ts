// Durable Task Graph Engine enforcing strict mode boundaries (dry-run / guide / background / drive),
// explicit screen consent, foreground focus checks, immediate held-input release on Stop,
// and honest evidence-based completion (never marks a simulation as a real completed action).

import { FreefallAdapter } from '../freefall-adapter'
import { SarvamProvider } from '../sarvam-provider'
import { humanizeApprovalQuestion } from '../brain'
import { hasVisionKey, runVisualComputerLoop, type VisionAskReply, type VisionAskRequest } from '../vision-agent'
import {
  captureScreenBase64Png,
  getForegroundWindow,
  openAllowedApp,
  openUrlInBrowser,
  openWindowsPath,
  openWindowsStartMenu,
  releaseAllHeldInputs,
  resolveAllowedAppName,
  typeTextIntoActiveWindow,
  waitForProcessWindow
} from '../freefall-adapter/winDesktop'
import { verifyExternalIdentifier } from '../verification'
import type {
  ApprovalRequest,
  CursorSpeed,
  ExecutionMode,
  ScreenAnnotation,
  TaskRecord,
  TaskStep
} from '../shared/types'

export interface TaskEngineCallbacks {
  openWebsite?: (url: string) => Promise<void>
  openMailDraft?: (draft: { to: string; subject: string; body: string }) => Promise<void>
  requestScreenConsent?: () => Promise<boolean>
  captureScreen?: typeof captureScreenBase64Png
  onTaskUpdate: (task: TaskRecord) => void
  onApprovalNeeded: (approval: ApprovalRequest) => void
  onAskUser?: (ask: VisionAskRequest) => Promise<VisionAskReply>
  onCursorHint: (hint: { x: number; y: number; label: string; active: boolean } | null) => void
  onAnnotation?: (annotation: Omit<ScreenAnnotation, 'id' | 'createdAt' | 'expiresAt'>) => void
  getPerAppNotes?: (processName: string, windowTitle: string) => string[]
  getRuntimePrefs?: () => {
    mode: ExecutionMode
    cursorSpeed: CursorSpeed
    annotationColor: string
    screenConsent: boolean
    selectedDisplayBounds?: { x: number; y: number; width: number; height: number }
  }
}

export class TaskEngine {
  private tasks = new Map<string, TaskRecord>()
  private approvalResolvers = new Map<string, (reply: { approved: boolean; value?: string }) => void>()
  public paused = false
  private cancelledTasks = new Set<string>()
  public releaseInputsOnStop = true
  private visualLoopActive = false
  private pendingRedirect: string | null = null

  constructor(
    private freefall: FreefallAdapter,
    private callbacks: TaskEngineCallbacks,
    private sarvam?: SarvamProvider
  ) {}

  isVisualLoopActive(): boolean {
    return this.visualLoopActive
  }

  queueLiveRedirect(instruction: string): void {
    this.pendingRedirect = instruction.trim()
  }

  listTasks(): TaskRecord[] {
    return [...this.tasks.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  recordCompletedTask(task: TaskRecord): void {
    this.tasks.set(task.id, task)
    this.callbacks.onTaskUpdate({ ...task })
  }

  getTask(id: string): TaskRecord | undefined {
    return this.tasks.get(id)
  }

  pauseAll(): void {
    this.paused = true
  }

  resumeAll(): void {
    this.paused = false
  }

  stopTask(taskId?: string): void {
    if (taskId) {
      this.cancelledTasks.add(taskId)
      const task = this.tasks.get(taskId)
      if (task) {
        task.status = 'CANCELLED'
        task.pendingApproval = undefined
        task.updatedAt = new Date().toISOString()
        this.callbacks.onTaskUpdate({ ...task })
      }
      const resolver = this.approvalResolvers.get(taskId)
      if (resolver) {
        this.approvalResolvers.delete(taskId)
        resolver({ approved: false })
      }
      this.freefall.releaseControlLock(taskId)
    } else {
      for (const id of this.tasks.keys()) {
        const t = this.tasks.get(id)!
        if (t.status === 'RUNNING' || t.status === 'AWAITING_APPROVAL' || t.status === 'PLANNED') {
          this.stopTask(id)
        }
      }
      this.freefall.emergencyStop()
    }
    if (this.releaseInputsOnStop) {
      releaseAllHeldInputs().catch(() => {})
    }
    this.callbacks.onCursorHint(null)
  }

  isAwaitingUser(): boolean {
    return this.approvalResolvers.size > 0
  }

  private async waitForUserAsk(
    task: TaskRecord,
    step: TaskStep,
    ask: VisionAskRequest
  ): Promise<VisionAskReply> {
    if (this.callbacks.onAskUser) {
      return this.callbacks.onAskUser(ask)
    }
    step.status = 'AWAITING_APPROVAL'
    task.status = 'AWAITING_APPROVAL'
    const approval: ApprovalRequest = {
      id: `apr_${Date.now().toString(36)}_${step.id}_ask`,
      taskId: task.id,
      stepId: step.id,
      question: ask.question,
      reason: ask.reason,
      severity: 'confirm',
      options: ask.options || ['Yes, continue', 'No, stop'],
      requiresTextInput: ask.needsText,
      inputPlaceholder: 'Type your answer',
      allowVoiceReply: true,
      createdAt: new Date().toISOString()
    }
    task.pendingApproval = approval
    task.updatedAt = new Date().toISOString()
    this.callbacks.onTaskUpdate({ ...task })
    this.callbacks.onApprovalNeeded(approval)
    const reply = await new Promise<{ approved: boolean; value?: string }>((resolve) => {
      this.approvalResolvers.set(task.id, resolve)
    })
    task.pendingApproval = undefined
    task.status = this.cancelledTasks.has(task.id) ? 'CANCELLED' : 'RUNNING'
    step.status = task.status === 'CANCELLED' ? 'CANCELLED' : 'RUNNING'
    this.callbacks.onTaskUpdate({ ...task })
    return reply
  }

  resolveApproval(approvalId: string, approved: boolean, value?: string): boolean {
    for (const [taskId, resolver] of this.approvalResolvers.entries()) {
      const task = this.tasks.get(taskId)
      if (task?.pendingApproval?.id === approvalId) {
        this.approvalResolvers.delete(taskId)
        task.pendingApproval = undefined
        task.metrics.interventions += 1
        resolver({ approved, value })
        return true
      }
    }
    return false
  }

  async runTask(task: TaskRecord): Promise<TaskRecord> {
    const t0 = Date.now()
    const prefs = this.callbacks.getRuntimePrefs?.()
    const activeMode: ExecutionMode = task.mode || prefs?.mode || 'drive'
    task.mode = activeMode
    this.tasks.set(task.id, task)
    task.status = 'RUNNING'
    task.updatedAt = new Date().toISOString()
    this.callbacks.onTaskUpdate({ ...task })

    try {
      for (const step of task.steps) {
        while (this.paused && !this.cancelledTasks.has(task.id)) {
          await new Promise((r) => setTimeout(r, 150))
        }
        if (this.cancelledTasks.has(task.id)) {
          task.status = 'CANCELLED'
          break
        }

        // In dry-run mode, simulate step plan transparently without mutating the OS
        if (activeMode === 'dry-run') {
          step.simulated = true
          step.status = 'COMPLETED'
          step.durationMs = 0
          const note = `[DRY-RUN — NOT EXECUTED] Would run "${step.title}" via ${step.route}/${step.tool}.`
          step.evidence = [
            {
              kind: 'note',
              label: 'Dry-run preview',
              value: note,
              verified: false,
              timestamp: new Date().toISOString()
            }
          ]
          task.evidence.push(...step.evidence)
          task.routeHistory.push({
            stepId: step.id,
            route: step.route,
            reason: note,
            outcome: 'simulated',
            timestamp: new Date().toISOString()
          })
          this.callbacks.onTaskUpdate({ ...task })
          continue
        }

        // In guide mode, draw on-screen guidance annotations without moving mouse or typing
        if (activeMode === 'guide') {
          step.simulated = true
          step.status = 'COMPLETED'
          step.durationMs = 0
          const color = prefs?.annotationColor || '#2ea8e6'
          this.callbacks.onAnnotation?.({
            kind: 'circle',
            x: 0.5,
            y: step.tool === 'win_start_menu' ? 0.96 : 0.45,
            label: `Guide: ${step.title}`,
            color
          })
          const note = `[GUIDE ONLY — NO OS INPUT] Showed on-screen marker for "${step.title}".`
          step.evidence = [
            {
              kind: 'note',
              label: 'Visual guide marker',
              value: note,
              verified: false,
              timestamp: new Date().toISOString()
            }
          ]
          task.evidence.push(...step.evidence)
          task.routeHistory.push({
            stepId: step.id,
            route: step.route,
            reason: note,
            outcome: 'simulated',
            timestamp: new Date().toISOString()
          })
          this.callbacks.onTaskUpdate({ ...task })
          continue
        }

        // Background mode refuses raw pointer/keyboard hijack steps
        if (activeMode === 'background' && step.usesDesktopControl) {
          step.status = 'BLOCKED'
          step.error = 'Background mode cannot take over mouse/keyboard. Switch to Drive mode.'
          task.status = 'BLOCKED'
          task.spokenSummary = step.error
          this.callbacks.onTaskUpdate({ ...task })
          break
        }

        // Wait for required user approval before consequential/destructive actions
        if (step.requiresApproval) {
          step.status = 'AWAITING_APPROVAL'
          task.status = 'AWAITING_APPROVAL'
          const human = humanizeApprovalQuestion(step.title, step.approvalReason)
          const approval: ApprovalRequest = {
            id: `apr_${Date.now().toString(36)}_${step.id}`,
            taskId: task.id,
            stepId: step.id,
            question: human.question,
            reason: human.reason,
            severity: /delete|remove|pay|buy/i.test(`${step.title} ${step.approvalReason || ''}`) ? 'danger' : 'confirm',
            options: ['Yes, continue', 'No, stop'],
            allowVoiceReply: true,
            createdAt: new Date().toISOString()
          }
          task.pendingApproval = approval
          task.updatedAt = new Date().toISOString()
          this.callbacks.onTaskUpdate({ ...task })
          this.callbacks.onApprovalNeeded(approval)

          const reply = await new Promise<{ approved: boolean; value?: string }>((resolve) => {
            this.approvalResolvers.set(task.id, resolve)
          })

          if (!reply.approved || this.cancelledTasks.has(task.id)) {
            step.status = 'CANCELLED'
            task.status = 'CANCELLED'
            task.spokenSummary = 'Cancelled at your request.'
            break
          }
          if (reply.value) {
            step.args.userReply = reply.value
          }
        }

        task.status = 'RUNNING'
        step.status = 'RUNNING'
        task.updatedAt = new Date().toISOString()
        this.callbacks.onTaskUpdate({ ...task })

        await this.executeStep(task, step, this.callbacks.getRuntimePrefs?.())
        if (this.cancelledTasks.has(task.id)) break
        if ((step.status as string) === 'FAILED') {
          task.status = 'FAILED'
          task.spokenSummary = step.error || `Step "${step.title}" failed.`
          break
        }
      }

      if (!this.cancelledTasks.has(task.id) && task.status !== 'FAILED' && task.status !== 'BLOCKED') {
        if (activeMode === 'dry-run' || activeMode === 'guide') {
          // Honest boundary: never report dry-run or guide mode as a completed real OS action
          task.status = 'PLANNED'
          task.spokenSummary =
            activeMode === 'dry-run'
              ? `Dry-run preview ready (${task.steps.length} steps). No real actions were executed.`
              : `Guidance shown on screen for ${task.steps.length} step(s).`
        } else {
          task.status = 'VERIFYING'
          this.callbacks.onTaskUpdate({ ...task })
          const allVerified = task.evidence.length > 0 && task.evidence.every((e) => e.verified)
          task.status = allVerified ? 'COMPLETED' : 'BLOCKED'
          const lastEvidence = task.evidence[task.evidence.length - 1]?.value
          task.spokenSummary = allVerified
            ? lastEvidence && lastEvidence.length > 8 && !/^Verified /i.test(lastEvidence)
              ? lastEvidence
              : `Done. ${task.steps[task.steps.length - 1]?.title || 'That'} is finished.`
            : 'I finished the steps, but I still need you to confirm the result.'
        }
      }
    } catch (err) {
      task.status = 'FAILED'
      task.spokenSummary = `Could not finish: ${err instanceof Error ? err.message : String(err)}`
    } finally {
      this.freefall.releaseControlLock(task.id)
      this.callbacks.onCursorHint(null)
      task.metrics.durationMs = Date.now() - t0
      task.updatedAt = new Date().toISOString()
      this.callbacks.onTaskUpdate({ ...task })
    }

    return task
  }

  private async allowScreenCapture(task: TaskRecord, step: TaskStep): Promise<boolean> {
    if (this.callbacks.getRuntimePrefs?.()?.screenConsent !== false) return true
    if (await this.callbacks.requestScreenConsent?.() &&
        this.callbacks.getRuntimePrefs?.()?.screenConsent === true &&
        !this.cancelledTasks.has(task.id)) return true
    step.status = 'FAILED'
    step.error = 'Screen access is off. Enable Screen capture in DOIT Settings and try again.'
    return false
  }

  private async openWebsite(address: string) {
    const url = URL.canParse(address) ? new URL(address) : null
    if (url && (url.protocol === 'https:' || url.protocol === 'http:') && this.callbacks.openWebsite) {
      try {
        await this.callbacks.openWebsite(url.href)
        return { ok: true, summary: 'Opened ' + url.href }
      } catch {
        // Try a directly resolved Windows browser if no default browser accepted the link.
      }
    }
    return openUrlInBrowser(address, { directOnly: Boolean(this.callbacks.openWebsite) })
  }

  private async composeEmail(brief: string): Promise<{ ok: boolean; summary: string }> {
    if (!brief) return { ok: false, summary: 'Tell me who the email is for and what it should say.' }
    if (this.sarvam?.getConnectionState() !== 'connected') {
      return { ok: false, summary: 'Connect DOIT to the internet to generate the email draft.' }
    }

    let draft: { subject: string; body: string }
    try {
      const result = await this.sarvam.chat([
        {
          role: 'system',
          content: 'Draft an email in the requested language. Use only the details provided. Return JSON with string fields subject and body.'
        },
        { role: 'user', content: brief }
      ], { fast: true, maxTokens: 650 })
      const json = result.content.match(/\{[\s\S]*\}/)?.[0]
      if (!json) throw new Error('Empty draft')
      const parsed = JSON.parse(json)
      if (typeof parsed.subject !== 'string' || typeof parsed.body !== 'string' || !parsed.body.trim()) {
        throw new Error('Incomplete draft')
      }
      draft = { subject: parsed.subject.replace(/[\r\n]+/g, ' ').trim() || 'Email draft', body: parsed.body.trim() }
    } catch {
      return { ok: false, summary: 'I could not generate the email draft. Please try again.' }
    }

    const to = brief.match(/\bto\s+([A-Z\d._%+-]+@[A-Z\d.-]+\.[A-Z]{2,})\b/i)?.[1] || ''
    let opened = false
    if (this.callbacks.openMailDraft) {
      try {
        await this.callbacks.openMailDraft({ to, ...draft })
        opened = true
      } catch {
        // Keep the draft available in DOIT if the OS cannot open a compose window.
      }
    }
    const status = opened ? 'Opened your draft in the default mail app for review.' : 'Your draft is ready to copy into your mail app.'
    return { ok: true, summary: `${status}\n\nSubject: ${draft.subject}\n\n${draft.body}` }
  }

  private async executeStep(
    task: TaskRecord,
    step: TaskStep,
    prefs?: ReturnType<NonNullable<TaskEngineCallbacks['getRuntimePrefs']>>
  ): Promise<void> {
    const start = Date.now()
    const isRealWinTool = step.tool.startsWith('win_')

    if (isRealWinTool) {
      // Smoothly glide the visible Skydive-style cursor to the actual target spot on screen
      const targetPos =
        step.tool === 'win_start_menu'
          ? { x: 0.43, y: 0.96 }
          : step.tool === 'win_open_url'
          ? { x: 0.5, y: 0.08 }
          : step.tool === 'win_open_app'
          ? { x: 0.5, y: 0.5 }
          : step.tool === 'win_type_text'
          ? { x: 0.46, y: 0.44 }
          : { x: 0.5, y: 0.5 }
      this.callbacks.onCursorHint({
        x: targetPos.x,
        y: targetPos.y,
        label: step.title,
        active: true
      })

      let summary = ''
      let ok = false

      if (step.tool === 'win_start_menu') {
        const res = await openWindowsStartMenu()
        ok = res.ok
        summary = res.summary
      } else if (step.tool === 'win_compose_email') {
        const res = await this.composeEmail(String(step.args.brief || ''))
        ok = res.ok
        summary = res.summary
      } else if (step.tool === 'win_ai_type') {
        const prompt = String(step.args.prompt || task.intent)
        const launchApp = String(step.args.launchApp || '')
        const targetProc = String(step.args.targetApp ?? '')

        // Run app launch + focus AND Sarvam 105B fast drafting IN PARALLEL for near-0ms wait!
        const draftPromise = (async (): Promise<string> => {
          if (this.sarvam && this.sarvam.getConnectionState() === 'connected') {
            try {
              const drafted = await this.sarvam.chat(
                [
                  {
                    role: 'system',
                    content:
                      'Output ONLY the exact plain text requested by the user — no preamble, no markdown fences, ready to paste directly into Notepad or an AI prompt box.'
                  },
                  { role: 'user', content: prompt }
                ],
                { fast: true, maxTokens: 450, temperature: 0.35 }
              )
              if (drafted.content.trim()) return drafted.content.trim()
            } catch {
              // fall back to prompt
            }
          }
          return prompt
        })()

        const focusPromise = (async () => {
          if (launchApp) {
            await openAllowedApp(launchApp)
          }
          if (targetProc) {
            await waitForProcessWindow(targetProc, 1500)
          }
        })()

        const [content] = await Promise.all([draftPromise, focusPromise])
        const res = await typeTextIntoActiveWindow(content)
        ok = res.ok
        summary = res.ok
          ? `Pasted ${content.length} chars into ${targetProc || 'active window'}.`
          : res.summary
      } else if (step.tool === 'win_open_app') {
        const res = await openAllowedApp(String(step.args.appName || ''))
        ok = res.ok
        summary = res.summary
      } else if (step.tool === 'win_open_path') {
        const res = await openWindowsPath(String(step.args.path || ''), String(step.args.label || step.args.path || 'path'))
        ok = res.ok
        summary = res.summary
      } else if (step.tool === 'win_open_url') {
        const res = await this.openWebsite(String(step.args.url || ''))
        ok = res.ok
        summary = ok && step.args.webSearch ? 'Opened web search results in your browser.' : res.summary
      } else if (step.tool === 'win_type_text') {
        // Fast polling focus check instead of blind 1100ms sleep
        const targetProc = task.steps.find((s) => s.tool === 'win_open_app')?.args?.appName
        if (typeof targetProc === 'string') {
          await waitForProcessWindow(targetProc, 1500)
        }
        const res = await typeTextIntoActiveWindow(String(step.args.text || ''))
        const fg = await getForegroundWindow()
        ok = res.ok
        summary = res.ok
          ? `${res.summary}${fg.title ? ` [focus: ${fg.title}]` : ''}`
          : res.error || res.summary
      } else if (step.tool === 'win_capture_screen') {
        if (!await this.allowScreenCapture(task, step)) {
          step.durationMs = Date.now() - start
          return
        }
        task.metrics.screenshots += 1
        const capture = this.callbacks.captureScreen ?? captureScreenBase64Png
        const cap = await capture(prefs?.selectedDisplayBounds)
        ok = cap.ok
        summary = cap.ok
          ? `Captured screen ${cap.width}x${cap.height} (${Math.round((cap.base64Png?.length || 0) / 1024)} KB PNG)`
          : cap.error || 'Screen capture failed'
      }

      step.evidence = [verifyExternalIdentifier('confirmation', step.tool, summary)]
      step.durationMs = Date.now() - start
      step.status = ok ? 'COMPLETED' : 'FAILED'
      if (!ok) step.error = summary
      task.routeHistory.push({
        stepId: step.id,
        route: step.route,
        reason: summary,
        outcome: ok ? 'ok' : 'failed',
        timestamp: new Date().toISOString()
      })
      task.evidence.push(...step.evidence)
      return
    }

    if (step.route === 'freefall-vision' || step.usesDesktopControl) {
      if (!await this.allowScreenCapture(task, step)) {
        step.durationMs = Date.now() - start
        return
      }

      // If Azure OpenAI, Gemini, or Anthropic vision is configured, run the LIVE Agent Brain visual loop!
      if (hasVisionKey()) {
        const bounds = prefs?.selectedDisplayBounds || { x: 0, y: 0, width: 1536, height: 960 }
        this.visualLoopActive = true
        this.pendingRedirect = null
        let loopRes: { ok: boolean; summary: string; screenshots: number }
        try {
          loopRes = await runVisualComputerLoop(task.intent, {
            onCursorHint: this.callbacks.onCursorHint,
            onStepLog: (label) => {
              step.title = label
              this.callbacks.onTaskUpdate({ ...task })
            },
            onAnnotate: this.callbacks.onAnnotation,
            onAskUser: (ask) => this.waitForUserAsk(task, step, ask),
            getPerAppNotes: this.callbacks.getPerAppNotes,
            consumeRedirect: () => {
              const r = this.pendingRedirect
              this.pendingRedirect = null
              return r
            },
            annotationColor: prefs?.annotationColor || '#38bdf8',
            guideOnly: Boolean(step.args?.guideOnly),
            isCancelled: () => this.cancelledTasks.has(task.id),
            cursorSpeed: prefs?.cursorSpeed || 'fast',
            display: {
              id: 'active',
              label: 'Active Display',
              x: bounds.x,
              y: bounds.y,
              width: bounds.width,
              height: bounds.height,
              scaleFactor: 1,
              primary: true
            }
          })
        } finally {
          this.visualLoopActive = false
          this.pendingRedirect = null
        }
        task.metrics.screenshots += loopRes.screenshots
        step.evidence = [verifyExternalIdentifier('confirmation', 'vision_loop', loopRes.summary)]
        step.durationMs = Date.now() - start
        step.status = loopRes.ok ? 'COMPLETED' : 'FAILED'
        if (!loopRes.ok) step.error = loopRes.summary
        task.routeHistory.push({
          stepId: step.id,
          route: step.route,
          reason: loopRes.summary,
          outcome: loopRes.ok ? 'ok' : 'failed',
          timestamp: new Date().toISOString()
        })
        task.evidence.push(...step.evidence)
        return
      }

      task.metrics.screenshots += 1
      this.callbacks.onCursorHint({
        x: 0.62,
        y: 0.44,
        label: step.title,
        active: true
      })
      const ffRes = await this.freefall.callTool(
        'freefall_run_task',
        { instruction: step.description, mode: this.freefall.mode },
        task.id
      )
      const simulated = Boolean(ffRes.simulated)
      step.evidence = [
        {
          ...verifyExternalIdentifier('confirmation', `${step.route}: ${step.title}`, ffRes.summary),
          verified: Boolean(ffRes.ok) && !simulated
        }
      ]
      step.durationMs = Date.now() - start
      step.status = ffRes.ok && !simulated ? 'COMPLETED' : 'FAILED'
      if (step.status === 'FAILED') {
        step.error = simulated
          ? `I could not carry out "${step.title}" on this computer.`
          : ffRes.summary
      }
      task.routeHistory.push({
        stepId: step.id,
        route: step.route,
        reason: step.error || ffRes.summary,
        outcome: step.status === 'COMPLETED' ? 'ok' : 'failed',
        timestamp: new Date().toISOString()
      })
      task.evidence.push(...step.evidence)
      return
    } else {
      // Never fake "Verified Launch Chrome" for real desktop/browser actions!
      // 1. In live desktop runtime (prefs present), if the LLM planned an app launch step (e.g. "Launch Chrome"), actually open & focus it!
      const fallbackApp = prefs
        ? resolveAllowedAppName(`${step.title} ${step.description}`)
        : null
      if (fallbackApp) {
        const res = await openAllowedApp(fallbackApp)
        step.evidence = [verifyExternalIdentifier('confirmation', 'win_open_app', res.summary)]
        step.durationMs = Date.now() - start
        step.status = res.ok ? 'COMPLETED' : 'FAILED'
        if (!res.ok) step.error = res.error || res.summary
        task.routeHistory.push({
          stepId: step.id,
          route: 'os-accessibility',
          reason: res.summary,
          outcome: res.ok ? 'ok' : 'failed',
          timestamp: new Date().toISOString()
        })
        task.evidence.push(...step.evidence)
        return
      }

      // Unimplemented API/stub steps must do real work. Never invent "Verified …" evidence.
      if (!await this.allowScreenCapture(task, step)) {
        step.durationMs = Date.now() - start
        return
      }
      if (hasVisionKey() && this.callbacks.getRuntimePrefs?.()?.screenConsent) {
        const bounds = prefs?.selectedDisplayBounds || { x: 0, y: 0, width: 1536, height: 960 }
        this.visualLoopActive = true
        this.pendingRedirect = null
        let loopRes: { ok: boolean; summary: string; screenshots: number }
        try {
          loopRes = await runVisualComputerLoop(`${task.intent} (step: ${step.title})`, {
            onCursorHint: this.callbacks.onCursorHint,
            onStepLog: (label) => {
              step.title = label
              this.callbacks.onTaskUpdate({ ...task })
            },
            onAnnotate: this.callbacks.onAnnotation,
            onAskUser: (ask) => this.waitForUserAsk(task, step, ask),
            getPerAppNotes: this.callbacks.getPerAppNotes,
            consumeRedirect: () => {
              const r = this.pendingRedirect
              this.pendingRedirect = null
              return r
            },
            annotationColor: prefs?.annotationColor || '#38bdf8',
            guideOnly: false,
            isCancelled: () => this.cancelledTasks.has(task.id),
            cursorSpeed: prefs?.cursorSpeed || 'fast',
            display: {
              id: 'active',
              label: 'Active Display',
              x: bounds.x,
              y: bounds.y,
              width: bounds.width,
              height: bounds.height,
              scaleFactor: 1,
              primary: true
            }
          })
        } finally {
          this.visualLoopActive = false
          this.pendingRedirect = null
        }
        task.metrics.screenshots += loopRes.screenshots
        step.evidence = [verifyExternalIdentifier('confirmation', 'vision_loop', loopRes.summary)]
        step.durationMs = Date.now() - start
        step.status = loopRes.ok ? 'COMPLETED' : 'FAILED'
        if (!loopRes.ok) step.error = loopRes.summary
        task.routeHistory.push({
          stepId: step.id,
          route: 'freefall-vision',
          reason: loopRes.summary,
          outcome: loopRes.ok ? 'ok' : 'failed',
          timestamp: new Date().toISOString()
        })
        task.evidence.push(...step.evidence)
        return
      }

      step.durationMs = Date.now() - start
      step.status = 'FAILED'
      step.error = `I could not complete "${step.title}" because no real action ran.`
      task.routeHistory.push({
        stepId: step.id,
        route: step.route,
        reason: step.error,
        outcome: 'failed',
        timestamp: new Date().toISOString()
      })
      return
    }

    step.durationMs = Date.now() - start
    step.status = 'COMPLETED'
    task.evidence.push(...(step.evidence || []))
  }
}
