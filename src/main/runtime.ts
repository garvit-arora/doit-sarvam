// DOIT Main Process Runtime — connects Sarvam, Freefall, OpenClaw planner,
// Policy engine, Workflow Memory, Task engine, displays, consent, annotations, and IPC.

import { app, ipcMain, screen } from 'electron'
import { join } from 'path'
import { SarvamProvider } from '../../packages/sarvam-provider'
import { FreefallAdapter } from '../../packages/freefall-adapter'
import { pressHotkey, scrollWheel } from '../../packages/freefall-adapter/winDesktop'
import { getActiveVisionProviderLabel } from '../../packages/vision-agent'
import { matchInstantCommand } from '../../packages/command-grammar'
import { PolicyEngine } from '../../packages/policy-engine'
import { WorkflowMemoryStore } from '../../packages/workflow-memory'
import { planResponsibility } from '../../packages/openclaw-adapter'
import { TaskEngine } from '../../packages/task-engine'
import { DEFAULT_SHORTCUTS, registerDoitShortcuts } from './shortcuts'
import { DoitWindowManager } from './windows'
import type {
  ApprovalRequest,
  CompanionState,
  CursorSpeed,
  DisplayInfo,
  ExecutionMode,
  ModelConfig,
  RuntimeSnapshot,
  ScreenAnnotation,
  ShortcutConfig
} from '../../packages/shared/types'

export class DoitRuntime {
  public sarvam: SarvamProvider
  public freefall: FreefallAdapter
  public policy: PolicyEngine
  public memory: WorkflowMemoryStore
  public taskEngine: TaskEngine
  public windows: DoitWindowManager

  public companionState: CompanionState = 'idle'
  public companionLabel = 'Ready'
  public lastError: string | null = null
  public mode: ExecutionMode = 'drive'
  public cursorSpeed: CursorSpeed = 'normal'
  public annotationColor = '#2ea8e6'
  public micConsent = false
  public screenConsent = false
  public selectedDisplayId = ''
  public micActive = false
  public retainScreenshots = false
  public retainAudio = false
  public launchAtStartup = false
  public shortcuts: ShortcutConfig = { ...DEFAULT_SHORTCUTS }
  public shortcutErrors: Record<string, string> = {}
  public activeApproval: ApprovalRequest | null = null
  public cursorTarget: RuntimeSnapshot['cursorTarget'] = null
  public annotations: ScreenAnnotation[] = []
  private onSpeakingChange?: (speaking: boolean) => void
  private taskQueue: Array<{ text: string; source: 'voice' | 'hotkey' }> = []
  private queueRunning = false
  private modelConfig: ModelConfig
  private sweepTimer: NodeJS.Timeout

  setSpeakingCallback(cb: (speaking: boolean) => void): void {
    this.onSpeakingChange = cb
  }

  constructor(windows: DoitWindowManager) {
    this.windows = windows
    const storageDir = join(app.getPath('userData'), 'doit')
    this.sarvam = new SarvamProvider()
    this.modelConfig = {
      provider: this.sarvam.getConnectionState() === 'connected' ? 'sarvam' : 'local-offline',
      chatModel: this.sarvam.config.chatModel,
      sttModel: this.sarvam.config.sttModel,
      ttsModel: this.sarvam.config.ttsModel,
      visionModel: this.sarvam.config.visionModel
    }
    this.freefall = new FreefallAdapter(join(app.getAppPath(), 'third-party', 'freefall'))
    this.policy = new PolicyEngine()
    this.memory = new WorkflowMemoryStore(storageDir)
    const displays = this.getDisplays()
    this.selectedDisplayId = displays.find((d) => d.primary)?.id || displays[0]?.id || ''

    this.taskEngine = new TaskEngine(this.freefall, {
      onTaskUpdate: (task) => {
        if (task.status === 'RUNNING') {
          this.setCompanion('executing', task.steps.find((s) => s.status === 'RUNNING')?.title || 'Working…')
        } else if (task.status === 'FAILED') {
          this.lastError = task.spokenSummary || 'Task failed.'
          this.setCompanion('error', task.spokenSummary || 'Failed')
        } else if (task.status === 'BLOCKED') {
          this.lastError = task.spokenSummary || 'Task blocked.'
          this.setCompanion('idle', 'Blocked')
        } else if (task.status === 'COMPLETED' || task.status === 'CANCELLED' || task.status === 'PLANNED') {
          this.lastError = null
          this.setCompanion(this.micActive ? 'listening' : 'idle', this.micActive ? 'Listening…' : 'Ready')
        }
        this.emitSnapshot()
      },
      onApprovalNeeded: (approval) => {
        this.activeApproval = approval
        this.setCompanion('awaiting', 'Waiting for confirmation…')
        this.windows.showApprovalOverlay()
        this.emitSnapshot()
      },
      onCursorHint: (hint) => {
        this.cursorTarget = hint
        if ((hint && hint.active) || this.annotations.length > 0) {
          this.windows.showCursorOverlay(() => this.emitSnapshot())
        } else {
          this.windows.hideCursorOverlay()
        }
        this.emitSnapshot()
      },
      onAnnotation: (ann) => {
        this.addAnnotation(ann, 9000)
      },
      getPerAppNotes: (proc, title) => this.memory.getNotesForWindow(proc, title),
      getRuntimePrefs: () => {
        const display = this.getDisplays().find((d) => d.id === this.selectedDisplayId)
        return {
          mode: this.mode,
          cursorSpeed: this.cursorSpeed,
          annotationColor: this.annotationColor,
          screenConsent: this.screenConsent,
          selectedDisplayBounds: display
            ? { x: display.x, y: display.y, width: display.width, height: display.height }
            : undefined
        }
      }
    }, this.sarvam)

    // Periodically expire stale annotations so they never clutter the user's screen
    this.sweepTimer = setInterval(() => {
      const now = Date.now()
      const before = this.annotations.length
      this.annotations = this.annotations.filter((a) => a.expiresAt > now)
      if (this.annotations.length !== before) {
        if (this.annotations.length === 0 && !this.cursorTarget?.active) {
          this.windows.hideCursorOverlay()
        }
        this.emitSnapshot()
      }
    }, 1000)
  }

  dispose(): void {
    clearInterval(this.sweepTimer)
  }

  getDisplays(): DisplayInfo[] {
    try {
      const primaryId = screen.getPrimaryDisplay().id
      return screen.getAllDisplays().map((d, idx) => ({
        id: String(d.id),
        label: `Display ${idx + 1}${d.id === primaryId ? ' (Primary)' : ''} — ${d.bounds.width}×${d.bounds.height}`,
        x: d.bounds.x,
        y: d.bounds.y,
        width: d.bounds.width,
        height: d.bounds.height,
        scaleFactor: d.scaleFactor || 1,
        primary: d.id === primaryId
      }))
    } catch {
      return []
    }
  }

  addAnnotation(
    ann: Omit<ScreenAnnotation, 'id' | 'createdAt' | 'expiresAt'>,
    ttlMs = 8000
  ): ScreenAnnotation {
    const now = Date.now()
    const created: ScreenAnnotation = {
      ...ann,
      id: `ann_${now.toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      createdAt: now,
      expiresAt: now + ttlMs
    }
    this.annotations.push(created)
    this.windows.showCursorOverlay()
    this.emitSnapshot()
    return created
  }

  clearAnnotations(): void {
    this.annotations = []
    if (!this.cursorTarget?.active) {
      this.windows.hideCursorOverlay()
    }
    this.emitSnapshot()
  }

  setCompanion(state: CompanionState, label: string): void {
    this.companionState = state
    this.companionLabel = label
    this.emitSnapshot()
  }

  getSnapshot(): RuntimeSnapshot {
    return {
      sarvamState: this.sarvam.getConnectionState(),
      companionState: this.companionState,
      companionLabel: this.companionLabel,
      lastError: this.lastError,
      mode: this.mode,
      cursorSpeed: this.cursorSpeed,
      annotationColor: this.annotationColor,
      micConsent: this.micConsent,
      screenConsent: this.screenConsent,
      selectedDisplayId: this.selectedDisplayId,
      displays: this.getDisplays(),
      modelConfig: { ...this.modelConfig },
      micActive: this.micActive,
      paused: this.taskEngine.paused,
      freefallAvailable: this.freefall.isInstalled(),
      memoryEnabled: this.memory.enabled,
      retainScreenshots: this.retainScreenshots,
      retainAudio: this.retainAudio,
      launchAtStartup: this.launchAtStartup,
      shortcuts: { ...this.shortcuts },
      shortcutErrors: { ...this.shortcutErrors },
      tasks: this.taskEngine.listTasks(),
      activeApproval: this.activeApproval,
      memoryCount: this.memory.listEntries().length,
      skillsCount: this.memory.listSkills().length,
      appNotes: this.memory.getAppNotes(),
      visionProviderLabel: getActiveVisionProviderLabel(),
      cursorTarget: this.cursorTarget,
      annotations: this.annotations
    }
  }

  emitSnapshot(): void {
    this.windows.broadcast('doit:snapshot', this.getSnapshot())
  }

  registerShortcuts(): void {
    this.shortcutErrors = registerDoitShortcuts(this.shortcuts, {
      activateVoice: () => this.toggleListening(),
      emergencyStop: () => this.emergencyStop(),
      openTasks: () => this.windows.toggleTrayPopover(),
      openSettings: () => this.windows.openSettingsWindow()
    })
    this.emitSnapshot()
  }

  toggleListening(): void {
    if (this.micActive) {
      this.micActive = false
      this.setCompanion('idle', 'Ready')
    } else {
      this.micActive = true
      this.setCompanion('listening', 'Listening…')
    }
    this.windows.orbWin?.showInactive()
  }

  emergencyStop(): void {
    this.micActive = false
    this.activeApproval = null
    this.taskQueue = []
    this.windows.hideApprovalOverlay()
    this.clearAnnotations()
    this.taskEngine.stopTask()
    this.lastError = null
    this.setCompanion('idle', 'Stopped')
  }

  async submitIntent(text: string, source: 'voice' | 'hotkey' = 'voice'): Promise<void> {
    const clean = text.trim()
    if (!clean) return

    // 1. Voice emergency stop ("stop", "ruko", "band karo", "cancel") halts everything immediately
    if (/^(stop|stop it|stop everything|ruko|band karo|cancel|abort)[!?. ]*$/i.test(clean)) {
      this.emergencyStop()
      return
    }

    // 2. OpenAI Skydive-style live mid-task voice redirection when visual Brain is actively running!
    if (this.taskEngine.isVisualLoopActive()) {
      this.taskEngine.queueLiveRedirect(clean)
      this.setCompanion('executing', `Redirect: ${clean.slice(0, 26)}`)
      return
    }

    // 3. Freefall-style <1ms Instant Command Grammar (zero LLM calls, zero screenshots!)
    const instant = matchInstantCommand(clean)
    if (instant && this.mode === 'drive') {
      this.setCompanion('executing', instant.label)
      if (instant.kind === 'scroll' && typeof instant.deltaY === 'number') {
        await scrollWheel(instant.deltaY)
      } else if (instant.kind === 'hotkey' && instant.keys) {
        await pressHotkey(instant.keys)
      }
      this.setCompanion('idle', 'Ready')
      return
    }

    // 4. Fast FIFO task queue so rapid voice/typed commands are never dropped
    // Keep micActive intact during continuous voice sessions so the user can keep talking smoothly!
    this.taskQueue.push({ text: clean, source })
    this.lastError = null
    if (!this.queueRunning) {
      this.drainTaskQueue().catch(() => {})
    }
  }

  private async speakReply(text: string): Promise<void> {
    const clean = text.trim().slice(0, 320)
    if (!clean || this.sarvam.getConnectionState() !== 'connected') return
    try {
      const tts = await this.sarvam.speak(clean, { language: 'en-IN' })
      if (tts.base64Wav) {
        this.windows.broadcast('doit:speakAudio', {
          audioBase64: tts.base64Wav,
          mimeType: 'audio/wav',
          text: clean
        })
      }
    } catch {
      // TTS is best-effort; never fail a task if audio synthesis hiccups
    }
  }

  private async drainTaskQueue(): Promise<void> {
    this.queueRunning = true
    const DOIT_SYSTEM_PROMPT = [
      'You are DOIT, a fast, friendly, knowledgeable voice-first Windows desktop companion built by Genome Labs and powered by Sarvam AI (Saaras v4, Sarvam 105B, Bulbul v3).',
      'You can operate the user’s Windows desktop (open apps, click buttons on screen, play videos on the current page, search Gmail for recipients and compose emails, fill forms, scroll, type in English/Hindi/Hinglish) and answer general knowledge, coding, science, math, and everyday questions.',
      'Reply warmly and concisely in 1-2 natural spoken sentences (plain text, no markdown, no bullet lists). Match the user’s language (English, Hindi, or Hinglish).'
    ].join(' ')

    try {
      while (this.taskQueue.length > 0) {
        const next = this.taskQueue.shift()!
        const lower = next.text.toLowerCase().trim()

        // 1. Fast greeting / small-talk check ("hi", "hi there", "hello doit", "hey bro", "can you hear me", "thanks", etc.)
        const isFastChat =
          /^(hi+|hello+|hey+|hii+|heyy+|yo+|namaste|namaskar|hola|sup|good\s+(morning|afternoon|evening)|what'?s\s+up|kaise\s+ho|kya\s+haal|how\s+are\s+you|who\s+are\s+you|what\s+can\s+you\s+do|can\s+you\s+hear\s+me|are\s+you\s+there|thank(s|\s+you)|ok(ay)?|cool|nice|great|awesome|bye|goodbye)\b/i.test(
            lower
          ) &&
          !/\b(open|launch|click|play|search|type|write|mail|email|gmail|apply|jobs|linkedin|resume|form|scroll|tab|screen|show\s+me|circle|point|notepad|chrome|youtube)\b/i.test(
            lower
          )

        if (isFastChat) {
          let reply = 'Hey! I am DOIT. Tell me what work I can get done for you!'
          if (this.sarvam.getConnectionState() === 'connected') {
            try {
              const ans = await this.sarvam.chat(
                [
                  { role: 'system', content: DOIT_SYSTEM_PROMPT },
                  { role: 'user', content: next.text }
                ],
                { fast: true, maxTokens: 120, temperature: 0.45 }
              )
              if (ans.content.trim()) reply = ans.content.trim()
            } catch {
              // keep friendly fallback
            }
          }
          this.setCompanion('speaking', reply.slice(0, 44))
          void this.speakReply(reply)
          continue
        }

        const isExplicitDesktopAction =
          /\b(start\s*menu|open\s+|launch\s+|start\s+|play\s+|click\s+|press\s+|scroll\s+|fill\s+|type\s+|write\s+|draft\s+|mail\s+|email\s+|gmail|search\s+|google\s+|youtube|apply\s+(?:to|for)|jobs?|linkedin|resume|cv|recruiter|assignment|deadline|organize|sort|screenshot|observe\s+screen|capture\s+screen|screen\s+dekho|on\s+my\s+screen|analyze\s+screen|analyse\s+screen|first\s+video|second\s+video|show\s+me\s+where|point\s+to|circle\s+|highlight\s+|notepad|chrome|tab|window|folder|file)\b/.test(
            lower
          )

        // 2. Smart Brain Router (~165ms via Sarvam 105B): if NOT an explicit desktop action,
        // decide intelligently whether this is conversation/Q&A vs a real desktop task — NEVER analyze screen on casual chat!
        if (!isExplicitDesktopAction && this.sarvam.getConnectionState() === 'connected') {
          this.setCompanion('processing', 'Thinking…')
          try {
            const routed = await this.sarvam.chat(
              [
                {
                  role: 'system',
                  content:
                    `${DOIT_SYSTEM_PROMPT} Decide whether the user wants a conversational/knowledge reply ("chat") or wants you to actually look at/control their Windows desktop ("desktop_action"). Return ONLY JSON: {"kind":"chat"|"desktop_action","reply":"concise natural spoken reply if chat, else empty string"}.`
                },
                { role: 'user', content: next.text }
              ],
              { fast: true, maxTokens: 320, temperature: 0.25 }
            )
            const match = routed.content.match(/\{[\s\S]*\}/)
            const parsed = match ? (JSON.parse(match[0]) as { kind?: string; reply?: string }) : null
            if (!parsed || parsed.kind !== 'desktop_action') {
              const replyText = (parsed?.reply || routed.content || '').trim()
              if (replyText) {
                const isQuestion =
                  lower.endsWith('?') ||
                  /\b(what|why|how|who|when|where|explain|tell me|define|summarize|compare|capital|meaning|difference|calculate|convert|kya|kyun|kaise|kaun|batao)\b/.test(
                    lower
                  )
                if (isQuestion) {
                  const now = new Date().toISOString()
                  this.taskEngine.recordCompletedTask({
                    id: `ans_${Date.now().toString(36)}`,
                    intent: next.text,
                    mode: this.mode,
                    language: 'en-IN',
                    source: next.source,
                    status: 'COMPLETED',
                    priority: 'normal',
                    createdAt: now,
                    updatedAt: now,
                    steps: [],
                    spokenSummary: replyText,
                    evidence: [
                      {
                        kind: 'note',
                        label: routed.model,
                        value: replyText,
                        verified: true,
                        timestamp: now
                      }
                    ],
                    routeHistory: [],
                    metrics: { modelCalls: 1, screenshots: 0, durationMs: 0, interventions: 0 }
                  })
                  this.emitSnapshot()
                } else {
                  this.setCompanion('speaking', replyText.slice(0, 44))
                }
                void this.speakReply(replyText)
                continue
              }
            }
          } catch {
            // Fall through cleanly
          }
        }

        this.setCompanion('processing', this.taskQueue.length > 0 ? `Running (${this.taskQueue.length} queued)…` : 'Working…')
        const task = await planResponsibility(
          next.text,
          'en-IN',
          next.source,
          this.sarvam,
          this.policy,
          this.mode
        )
        this.memory.remember('workflow', next.text.slice(0, 48), `[${this.mode}] Planned ${task.steps.length} step(s)`)
        this.emitSnapshot()
        const finished = await this.taskEngine.runTask(task)
        if (next.source === 'voice' && finished.status === 'COMPLETED') {
          const quickSpoken =
            finished.steps.length === 1 && finished.steps[0].tool === 'win_open_app'
              ? `Opened ${String(finished.steps[0].args.appName || 'the app')}.`
              : finished.spokenSummary || ''
          if (quickSpoken) {
            void this.speakReply(quickSpoken)
          }
        }
      }
    } finally {
      this.queueRunning = false
      if (this.companionState !== 'error') {
        this.setCompanion(this.micActive ? 'listening' : 'idle', this.micActive ? 'Listening…' : 'Ready')
      }
    }
  }

  async processAudioBlob(base64Audio: string, mimeType: string): Promise<{ transcript: string; live: boolean }> {
    if (!this.micConsent && this.sarvam.getConnectionState() !== 'connected') {
      this.lastError = 'Microphone consent denied. Enable Mic Access in Settings.'
      this.setCompanion('error', 'Mic consent required')
      return { transcript: '', live: false }
    }
    this.setCompanion('processing', 'Transcribing…')
    try {
      const buf = Buffer.from(base64Audio, 'base64')
      console.log(`[DOIT STT] received ${buf.length} bytes (${mimeType})`)
      const res = await this.sarvam.transcribe(buf, mimeType)
      console.log(`[DOIT STT] saaras:v4 (${res.languageCode}): "${res.transcript}"`)
      if (res.transcript) {
        // Fire concurrently so mic can keep listening without blocking on full task execution
        void this.submitIntent(res.transcript, 'voice')
        return { transcript: res.transcript, live: true }
      }
      this.setCompanion(this.micActive ? 'listening' : 'idle', this.micActive ? 'Listening…' : 'Ready')
      return { transcript: '', live: true }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error('[DOIT STT] error:', msg)
      this.lastError = `Voice transcription error: ${msg}`
      this.setCompanion('error', 'STT error')
      return { transcript: '', live: false }
    }
  }

  registerIpc(): void {
    ipcMain.handle('doit:getSnapshot', () => this.getSnapshot())
    ipcMain.handle('doit:toggleListening', () => {
      this.toggleListening()
      return this.getSnapshot()
    })
    ipcMain.handle('doit:stopAll', () => {
      this.emergencyStop()
      return this.getSnapshot()
    })
    ipcMain.handle('doit:pauseToggle', () => {
      if (this.taskEngine.paused) this.taskEngine.resumeAll()
      else this.taskEngine.pauseAll()
      this.emitSnapshot()
      return this.getSnapshot()
    })
    ipcMain.handle('doit:submitIntent', async (_, text: string) => {
      await this.submitIntent(String(text || ''), 'voice')
      return this.getSnapshot()
    })
    ipcMain.handle('doit:submitAudio', async (_, base64: string, mimeType: string) => {
      return this.processAudioBlob(String(base64 || ''), String(mimeType || 'audio/webm'))
    })
    ipcMain.handle('doit:replyApproval', (_, approvalId: string, approved: boolean, value?: string) => {
      const ok = this.taskEngine.resolveApproval(String(approvalId), Boolean(approved), value)
      if (ok) {
        this.activeApproval = null
        this.windows.hideApprovalOverlay()
        this.emitSnapshot()
      }
      return ok
    })
    ipcMain.handle('doit:setSpeakingState', (_, speaking: boolean) => {
      this.onSpeakingChange?.(Boolean(speaking))
      return true
    })
    ipcMain.handle('doit:moveOrbBy', (_, dx: number, dy: number) => {
      const win = this.windows.orbWin
      if (win && !win.isDestroyed()) {
        const [x, y] = win.getPosition()
        win.setPosition(Math.round(x + dx), Math.round(y + dy), false)
      }
      return true
    })
    ipcMain.handle('doit:setOrbClickThrough', (_, ignore: boolean) => {
      const win = this.windows.orbWin
      if (win && !win.isDestroyed()) {
        win.setIgnoreMouseEvents(Boolean(ignore), { forward: true })
      }
      return true
    })
    ipcMain.handle('doit:setMode', (_, mode: ExecutionMode) => {
      if (['dry-run', 'guide', 'background', 'drive'].includes(mode)) {
        this.mode = mode
        this.emitSnapshot()
      }
      return this.getSnapshot()
    })
    ipcMain.handle('doit:setCursorSpeed', (_, speed: CursorSpeed) => {
      if (['slow', 'normal', 'fast'].includes(speed)) {
        this.cursorSpeed = speed
        this.emitSnapshot()
      }
      return this.getSnapshot()
    })
    ipcMain.handle('doit:setAnnotationColor', (_, color: string) => {
      if (/^#[0-9a-fA-F]{6}$/.test(color)) {
        this.annotationColor = color
        this.emitSnapshot()
      }
      return this.getSnapshot()
    })
    ipcMain.handle('doit:setConsent', (_, kind: 'mic' | 'screen', granted: boolean) => {
      if (kind === 'mic') this.micConsent = Boolean(granted)
      if (kind === 'screen') this.screenConsent = Boolean(granted)
      this.emitSnapshot()
      return this.getSnapshot()
    })
    ipcMain.handle('doit:selectDisplay', (_, id: string) => {
      this.selectedDisplayId = String(id || '')
      this.emitSnapshot()
      return this.getSnapshot()
    })
    ipcMain.handle('doit:updateModelConfig', (_, patch: Partial<ModelConfig>) => {
      this.modelConfig = { ...this.modelConfig, ...patch }
      if (patch.chatModel) this.sarvam.config.chatModel = patch.chatModel
      if (patch.sttModel) this.sarvam.config.sttModel = patch.sttModel
      if (patch.ttsModel) this.sarvam.config.ttsModel = patch.ttsModel
      this.emitSnapshot()
      return this.getSnapshot()
    })
    ipcMain.handle('doit:addAnnotation', (_, ann: Omit<ScreenAnnotation, 'id' | 'createdAt' | 'expiresAt'>) => {
      return this.addAnnotation(ann)
    })
    ipcMain.handle('doit:clearAnnotations', () => {
      this.clearAnnotations()
      return this.getSnapshot()
    })
    ipcMain.handle('doit:openSettings', () => {
      this.windows.openSettingsWindow()
      return true
    })
    ipcMain.handle('doit:hideSettings', () => this.windows.settingsWin?.hide())
    ipcMain.handle('doit:hideTray', () => this.windows.trayWin?.hide())
    ipcMain.handle('doit:quit', () => {
      this.windows.setQuitting()
      app.quit()
    })
    ipcMain.handle('doit:updateShortcuts', (_, next: Partial<ShortcutConfig>) => {
      this.shortcuts = { ...this.shortcuts, ...next }
      this.registerShortcuts()
      return this.getSnapshot()
    })
    ipcMain.handle('doit:setMemoryEnabled', (_, enabled: boolean) => {
      this.memory.setEnabled(Boolean(enabled))
      this.emitSnapshot()
      return this.getSnapshot()
    })
    ipcMain.handle('doit:clearMemory', () => {
      this.memory.clearAll()
      this.emitSnapshot()
      return this.getSnapshot()
    })
    ipcMain.handle('doit:listMemory', () => this.memory.listEntries())
    ipcMain.handle('doit:addAppNote', (_, appName: string, note: string) => {
      this.memory.addAppNote(String(appName || ''), String(note || ''))
      this.emitSnapshot()
      return this.getSnapshot()
    })
    ipcMain.handle('doit:removeAppNote', (_, appName: string, index: number) => {
      this.memory.removeAppNote(String(appName || ''), Number(index))
      this.emitSnapshot()
      return this.getSnapshot()
    })
    ipcMain.handle('doit:listSkills', () => this.memory.listSkills())
    ipcMain.handle('doit:setStartup', (_, enabled: boolean) => {
      this.launchAtStartup = Boolean(enabled)
      try {
        app.setLoginItemSettings({ openAtLogin: this.launchAtStartup })
      } catch {
        // ignore in dev
      }
      this.emitSnapshot()
      return this.getSnapshot()
    })
    ipcMain.handle('doit:runDemoTask', async () => {
      await this.submitIntent('Meri college assignment ki deadline check karo aur submission ready kar do.', 'voice')
      return this.getSnapshot()
    })
  }
}
