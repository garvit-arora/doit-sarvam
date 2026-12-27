// DOIT Main Process Runtime — connects Sarvam, Freefall, OpenClaw planner,
// Policy engine, Workflow Memory, Task engine, displays, consent, annotations, and IPC.

import { app, clipboard, dialog, ipcMain, screen, shell, systemPreferences, type MessageBoxOptions } from 'electron'
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { DOIT_STT_KEYTERMS, RealtimeSttSession, SarvamProvider } from '../../packages/sarvam-provider'
import { FreefallAdapter } from '../../packages/freefall-adapter'
import {
  captureScreenBase64Png,
  controlForegroundWindow,
  focusProcessWindow,
  getForegroundWindowRect,
  pressHotkey,
  resolveAllowedAppName,
  scrollWheel,
  typeTextIntoActiveWindow
} from '../../packages/freefall-adapter/winDesktop'
import { decideWithFailover, getActiveVisionProviderLabel, hasVisionKey } from '../../packages/vision-agent'
import {
  JsonFileStore,
  defaultCompanionPrefs,
  defaultCompanionProfile,
  deleteUserFile,
  findUserFiles,
  languageLockInstruction,
  listFolderFiles,
  lockedReplyLanguage,
  matchCompanionAction,
  moveUserFile,
  parseWakeUtterance,
  profileFillInstruction,
  profileSummary,
  renameUserFile,
  resolveNamedFile,
  resolveUserFolder,
  sortFolderByType,
  undoFileChange,
  zipFolder,
  type CompanionMatch,
  type CompanionPrefs,
  type CompanionProfile,
  type ReplyLanguageLock,
  type UndoRecord
} from '../../packages/companion-actions'
import { matchInstantCommand } from '../../packages/command-grammar'
import {
  CONVERSATION_IDLE_MS,
  ConversationBrain,
  clipSpoken,
  detectReplyLanguage,
  isAffirmativeReply,
  isBareGreeting,
  isNegativeReply,
  looksLikeClarifyingQuestion,
  looksLikeFailedActionFollowUp,
  looksLikeIndependentRequest,
  polishDisplayAnswer,
  shouldAnswerPendingAsk
} from '../../packages/brain'
import {
  applySpokenCorrection,
  foldSpokenCommand,
  isDuplicateSpokenCommand,
  isShortVoiceReply,
  mergeVoicePieces,
  voiceHoldMs
} from '../../packages/shared/voiceTurn'
import { PolicyEngine } from '../../packages/policy-engine'
import { WorkflowMemoryStore } from '../../packages/workflow-memory'
import { planResponsibility, resolveEmailDraftRequest, resolveWebSearchQuery, resolveWebsiteRequest } from '../../packages/openclaw-adapter'
import { TaskEngine } from '../../packages/task-engine'
import { DEFAULT_SHORTCUTS, registerDoitShortcuts } from './shortcuts'
import { DoitWindowManager } from './windows'
import type {
  ApprovalRequest,
  CompanionReply,
  CompanionState,
  CursorSpeed,
  DisplayInfo,
  ExecutionMode,
  ModelConfig,
  RuntimeSnapshot,
  ScreenAnnotation,
  ShortcutConfig
} from '../../packages/shared/types'

function prettyOpenLabel(raw: string): string {
  const clean = raw.trim()
  if (!clean) return 'it'
  if (/[\\/]/.test(clean)) return clean.split(/[\\/]/).filter(Boolean).pop() || clean
  return clean.replace(/\b\w/g, (ch) => ch.toUpperCase())
}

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
  public lastReply: CompanionReply | null = null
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
  private brain = new ConversationBrain()
  private pendingBrainAsk: ((reply: { approved: boolean; value?: string; abandoned?: boolean }) => void) | null = null
  private askStartedAt = 0
  private realtimeStt: RealtimeSttSession | null = null
  private lastFinalTranscript = ''
  private lastFinalAt = 0
  private lastAcceptedIntent = ''
  private lastAcceptedAt = 0
  private listenEpoch = 0
  private listenLock: Promise<void> = Promise.resolve()
  private onboardingDemo = false
  private pendingVoiceText = ''
  private pendingVoiceTimer: NodeJS.Timeout | null = null
  private speakRepliesEnabled = true
  private speakSeq = 0
  private speakAbort: AbortController | null = null
  private prefsStore: JsonFileStore<CompanionPrefs>
  private profileStore: JsonFileStore<CompanionProfile>
  public companionPrefs: CompanionPrefs = defaultCompanionPrefs()
  public profile: CompanionProfile = defaultCompanionProfile()
  public dictationActive = false
  public checklist: string[] = []
  private lastUndo: UndoRecord | null = null
  private lastSavableIntent = ''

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
    this.prefsStore = new JsonFileStore(join(storageDir, 'doit-prefs.json'), defaultCompanionPrefs())
    this.profileStore = new JsonFileStore(join(storageDir, 'doit-profile.json'), defaultCompanionProfile())
    this.companionPrefs = this.prefsStore.load()
    this.profile = this.profileStore.load()
    this.speakRepliesEnabled = !this.companionPrefs.quietMode
    this.micConsent = this.companionPrefs.micConsent === true
    this.screenConsent = this.companionPrefs.screenConsent === true
    if (process.platform === 'win32' && app.isPackaged) {
      this.launchAtStartup = app.getLoginItemSettings().openAtLogin
    }
    const displays = this.getDisplays()
    this.selectedDisplayId = displays.find((d) => d.primary)?.id || displays[0]?.id || ''

    this.taskEngine = new TaskEngine(this.freefall, {
      openWebsite: (url) => shell.openExternal(url),
      openMailDraft: ({ to, subject, body }) => {
        const address = encodeURIComponent(to).replace('%40', '@')
        return shell.openExternal(`mailto:${address}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replace(/\r?\n/g, '\r\n'))}`)
      },
      requestScreenConsent: () => this.requestScreenAccess(),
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
          if (task.status === 'COMPLETED' && task.spokenSummary) {
            this.lastReply = {
              kind: 'answer',
              title: 'Done',
              text: polishDisplayAnswer(task.spokenSummary)
            }
          }
          this.setCompanion(this.micActive ? 'listening' : 'idle', this.micActive ? 'Listening…' : 'Ready')
        }
        this.emitSnapshot()
      },
      onApprovalNeeded: (approval) => {
        this.presentAsk(approval)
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
      if (this.activeApproval && this.askStartedAt && now - this.askStartedAt >= CONVERSATION_IDLE_MS) {
        this.abandonActiveAsk()
        this.brain.clear()
        if (this.taskEngine.isVisualLoopActive()) this.taskEngine.stopTask()
        this.setCompanion(this.micActive ? 'listening' : 'idle', this.micActive ? 'Listening…' : 'Ready')
      } else {
        this.brain.expireIfIdle(now)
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
      lastReply: this.lastReply,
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
      annotations: this.annotations,
      wakeWordEnabled: this.companionPrefs.wakeWordEnabled,
      quietMode: this.companionPrefs.quietMode,
      replyLanguage: this.companionPrefs.replyLanguage,
      dictationActive: this.dictationActive,
      checklist: [...this.checklist],
      profile: { ...this.profile }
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

  async toggleListening(): Promise<void> {
    if (this.micActive) {
      this.micActive = false
      if (!this.companionPrefs.wakeWordEnabled) void this.stopRealtimeListen()
      this.setCompanion('idle', 'Ready')
    } else {
      if (!this.micConsent && !await this.requestMicrophoneAccess(true)) return
      this.micActive = true
      this.setCompanion('listening', 'Listening…')
    }
    this.windows.orbWin?.showInactive()
  }

  emergencyStop(): void {
    this.stopSpeak()
    this.micActive = false
    void this.stopRealtimeListen()
    this.activeApproval = null
    this.askStartedAt = 0
    this.pendingBrainAsk?.({ approved: false })
    this.pendingBrainAsk = null
    this.brain.clear()
    this.taskQueue = []
    this.windows.hideApprovalOverlay()
    this.clearAnnotations()
    this.taskEngine.stopTask()
    this.dictationActive = false
    this.checklist = []
    this.lastError = null
    this.setCompanion('idle', 'Stopped')
  }

  async submitIntent(text: string, source: 'voice' | 'hotkey' = 'voice', replay = false): Promise<void> {
    const clean = text.trim()
    if (!clean) return
    if (this.onboardingDemo) return

    const folded = foldSpokenCommand(clean)
    const now = Date.now()
    if (
      !replay && !this.activeApproval &&
      !isShortVoiceReply(clean) &&
      isDuplicateSpokenCommand(this.lastAcceptedIntent, folded, now - this.lastAcceptedAt)
    ) {
      return
    }
    if (!replay && !isShortVoiceReply(clean)) {
      this.lastAcceptedIntent = folded
      this.lastAcceptedAt = now
    }

    // 1. Voice emergency stop ("stop", "ruko", "band karo", "cancel") halts everything immediately
    if (/^(stop|stop it|stop everything|ruko|band karo|cancel|abort)[!?. ]*$/i.test(clean)) {
      this.emergencyStop()
      return
    }

    if (this.dictationActive) {
      const dictationCmd = matchCompanionAction(clean)
      if (dictationCmd?.kind === 'dictation' && !dictationCmd.enabled) {
        this.dictationActive = false
        await this.replyToUser(clean, source, 'Dictation stopped.', 'Dictation stopped.')
        return
      }
      if (this.mode !== 'drive') {
        this.dictationActive = false
        const message = 'Dictation stopped. Switch to Do the work to type into another app.'
        await this.replyToUser(clean, source, message, message)
        return
      }
      if (!/^(stop dictation|end dictation|dictation band)[!?. ]*$/i.test(clean)) {
        if (/\b(password|otp|passcode|pin)\b/i.test(clean)) {
          await this.replyToUser(clean, source, 'I will not type passwords or one time codes.', 'I will not type passwords or one time codes.')
          return
        }
        const typed = await typeTextIntoActiveWindow(clean.endsWith(' ') ? clean : `${clean} `)
        this.lastUndo = { kind: 'hotkey', label: 'dictation', hotkey: '^z' }
        await this.replyToUser(
          clean,
          source,
          typed.ok ? 'Typed that into the current window.' : typed.summary,
          typed.ok ? 'Typed that.' : typed.summary
        )
        return
      }
    }

    const companion = resolveWebSearchQuery(clean) ? null : matchCompanionAction(clean)
    if (companion) {
      await this.runCompanionAction(companion, clean, source)
      return
    }

    if (!replay && !this.activeApproval) {
      const skill = this.memory.matchReplaySkill(clean)
      if (skill?.replayIntent) {
        this.memory.incrementSkillRun(skill.id)
        await this.submitIntent(skill.replayIntent, source, true)
        return
      }
    }

    if (this.brain.expireIfIdle()) {
      if (this.activeApproval) this.abandonActiveAsk()
    }

    // 2. If DOIT is waiting on a question, treat the next utterance as the answer
    // unless the user clearly started a new request such as Hi or What is 2+2?
    if (this.activeApproval) {
      if (shouldAnswerPendingAsk(clean)) {
        this.answerActiveAsk(clean)
        return
      }
      this.abandonActiveAsk()
      this.brain.clear()
      if (this.taskEngine.isVisualLoopActive()) this.taskEngine.stopTask()
    }

    // 3. Live mid-task redirection, unless the user clearly started a new request.
    if (this.taskEngine.isVisualLoopActive()) {
      if (looksLikeIndependentRequest(clean)) {
        this.taskEngine.stopTask()
        this.brain.clear()
      } else {
        this.taskEngine.queueLiveRedirect(clean)
        this.setCompanion('executing', `Redirect: ${clean.slice(0, 26)}`)
        return
      }
    }

    // 4. Freefall-style <1ms Instant Command Grammar (zero LLM calls, zero screenshots!)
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

    // 5. Fast FIFO task queue so rapid voice/typed commands are never dropped
    // Keep micActive intact during continuous voice sessions so the user can keep talking smoothly!
    this.taskQueue.push({ text: clean, source })
    this.lastError = null
    if (!this.queueRunning) {
      this.queueRunning = true
      this.drainTaskQueue().catch(() => {})
    }
  }

  private presentAsk(approval: ApprovalRequest): void {
    this.activeApproval = approval
    this.askStartedAt = Date.now()
    this.setCompanion('awaiting', approval.question.slice(0, 42))
    this.windows.hideApprovalOverlay()
    const orb = this.windows.orbWin
    if (orb && !orb.isDestroyed()) {
      orb.setIgnoreMouseEvents(false, { forward: true })
      orb.show()
      orb.focus()
    }
    this.emitSnapshot()
    void this.speakReply(approval.question)
  }

  private answerActiveAsk(text: string): void {
    const approval = this.activeApproval
    if (!approval) return
    if (isNegativeReply(text)) {
      this.resolveActiveAsk(false)
      return
    }
    if (isAffirmativeReply(text)) {
      this.resolveActiveAsk(true, text)
      return
    }
    this.resolveActiveAsk(true, text)
  }

  private resolveActiveAsk(approved: boolean, value?: string): boolean {
    const approval = this.activeApproval
    if (!approval) return false
    let ok = this.taskEngine.resolveApproval(approval.id, approved, value)
    if (!ok && this.pendingBrainAsk) {
      this.pendingBrainAsk({ approved, value })
      this.pendingBrainAsk = null
      ok = true
    }
    if (ok) {
      this.activeApproval = null
      this.askStartedAt = 0
      this.windows.hideApprovalOverlay()
      this.lastReply = approved
        ? { kind: 'status', title: 'Got it', text: value?.trim() || 'Continuing.' }
        : { kind: 'status', title: 'Stopped', text: 'Okay, I will not continue that.' }
      this.emitSnapshot()
    }
    return ok
  }

  private abandonActiveAsk(): void {
    const approval = this.activeApproval
    if (!approval) return
    this.taskEngine.resolveApproval(approval.id, false)
    this.pendingBrainAsk?.({ approved: false, abandoned: true })
    this.pendingBrainAsk = null
    this.activeApproval = null
    this.askStartedAt = 0
    this.windows.hideApprovalOverlay()
    this.emitSnapshot()
  }

  private askBrainQuestion(question: string, reason: string, needsText: boolean, options: string[]): Promise<{ approved: boolean; value?: string; abandoned?: boolean }> {
    return new Promise((resolve) => {
      this.pendingBrainAsk = resolve
      this.presentAsk({
        id: `ask_${Date.now().toString(36)}`,
        taskId: 'brain',
        stepId: 'clarify',
        question,
        reason,
        severity: 'info',
        options: options.length > 0 ? options : needsText ? undefined : ['Yes', 'No'],
        requiresTextInput: needsText,
        inputPlaceholder: needsText ? 'Type your answer' : undefined,
        allowVoiceReply: true,
        createdAt: new Date().toISOString()
      })
    })
  }

  private publishReply(kind: CompanionReply['kind'], title: string, text: string): void {
    this.lastReply = { kind, title, text: polishDisplayAnswer(text) }
    this.emitSnapshot()
  }

  private clearPendingVoice(): void {
    if (this.pendingVoiceTimer) {
      clearTimeout(this.pendingVoiceTimer)
      this.pendingVoiceTimer = null
    }
  }

  private holdVoicePrompt(text: string): void {
    const spoken = applySpokenCorrection(text)
    if (this.companionPrefs.wakeWordEnabled && !this.micActive) {
      const wake = parseWakeUtterance(spoken)
      if (!wake.woke) return
      this.micActive = true
      this.windows.orbWin?.showInactive()
      this.setCompanion('listening', 'Listening…')
      if (!wake.rest) {
        void this.replyToUser(spoken, 'voice', 'Yes?', 'Yes?')
        return
      }
      this.pendingVoiceText = mergeVoicePieces(this.pendingVoiceText, wake.rest)
    } else {
      this.pendingVoiceText = mergeVoicePieces(this.pendingVoiceText, spoken)
    }
    this.clearPendingVoice()
    const wait = voiceHoldMs(this.pendingVoiceText)
    this.setCompanion('listening', 'Listening…')
    this.pendingVoiceTimer = setTimeout(() => {
      const prompt = this.pendingVoiceText.trim()
      this.pendingVoiceText = ''
      this.pendingVoiceTimer = null
      if (prompt) void this.submitIntent(prompt, 'voice')
    }, wait)
  }

  stopSpeak(): void {
    this.speakSeq += 1
    this.speakAbort?.abort()
    this.speakAbort = null
    this.windows.broadcast('doit:speakStop', { id: this.speakSeq })
  }

  private async speakReply(text: string): Promise<void> {
    const clean = clipSpoken(text, 420)
    if (!clean || !this.speakRepliesEnabled || this.sarvam.getConnectionState() !== 'connected') return
    this.stopSpeak()
    const id = this.speakSeq
    const abort = new AbortController()
    this.speakAbort = abort
    const language = lockedReplyLanguage(this.companionPrefs.replyLanguage, detectReplyLanguage(clean))
    try {
      let started = false
      for await (const chunk of this.sarvam.streamSpeak(clean, { language, signal: abort.signal })) {
        if (abort.signal.aborted || id !== this.speakSeq) return
        if (!started) {
          started = true
          this.windows.broadcast('doit:speakPcmStart', {
            id,
            sampleRate: chunk.sampleRate,
            text: clean
          })
        }
        this.windows.broadcast('doit:speakPcmChunk', {
          id,
          pcmBase64: Buffer.from(chunk.pcm).toString('base64')
        })
      }
      if (abort.signal.aborted || id !== this.speakSeq) return
      if (started) {
        this.windows.broadcast('doit:speakPcmEnd', { id })
        return
      }
    } catch (err) {
      if (abort.signal.aborted || id !== this.speakSeq) return
      const message = err instanceof Error ? err.message : String(err)
      console.error('[DOIT TTS] stream failed, falling back to REST:', message)
    }

    try {
      const tts = await this.sarvam.speak(clean, { language, signal: abort.signal })
      if (abort.signal.aborted || id !== this.speakSeq) return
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

  private recordChatAnswer(intent: string, source: 'voice' | 'hotkey', display: string): void {
    const now = new Date().toISOString()
    this.taskEngine.recordCompletedTask({
      id: `ans_${Date.now().toString(36)}`,
      intent,
      mode: this.mode,
      language: detectReplyLanguage(intent),
      source,
      status: 'COMPLETED',
      priority: 'normal',
      createdAt: now,
      updatedAt: now,
      steps: [],
      spokenSummary: display,
      evidence: [
        {
          kind: 'note',
          label: 'DOIT answer',
          value: display,
          verified: true,
          timestamp: now
        }
      ],
      routeHistory: [],
      metrics: { modelCalls: 1, screenshots: 0, durationMs: 0, interventions: 0 }
    })
  }

  private async replyToUser(intent: string, source: 'voice' | 'hotkey', display: string, spoken: string): Promise<void> {
    this.brain.remember('user', intent)
    this.brain.remember('assistant', display)
    this.recordChatAnswer(intent, source, display)
    this.publishReply('answer', 'DOIT', display)
    this.setCompanion('speaking', spoken.slice(0, 44))
    void this.speakReply(spoken)
  }

  private async drainTaskQueue(): Promise<void> {
    this.queueRunning = true

    try {
      while (this.taskQueue.length > 0) {
        const next = this.taskQueue.shift()!
        const lower = next.text.toLowerCase().trim()
        let desktopIntent = next.text

        if (looksLikeIndependentRequest(next.text)) {
          this.brain.clear()
        }

        if (isBareGreeting(next.text)) {
          const display = 'Hey. Ask me anything, or tell me what you want done.'
          await this.replyToUser(next.text, next.source, display, display)
          continue
        }

        const draftBrief = resolveEmailDraftRequest(next.text)
        const directRequest = draftBrief !== null || Boolean(resolveWebsiteRequest(next.text) || resolveWebSearchQuery(next.text))
        const isFastChat =
          !directRequest && /^(hi+|hello+|hey+|hii+|heyy+|yo+|namaste|namaskar|hola|sup|good\s+(morning|afternoon|evening)|what'?s\s+up|kaise\s+ho|kya\s+haal|how\s+are\s+you|who\s+are\s+you|what\s+can\s+you\s+do|can\s+you\s+hear\s+me|are\s+you\s+there|thank(s|\s+you)|ok(ay)?|cool|nice|great|awesome|bye|goodbye)\b/i.test(
            lower
          ) &&
          !/\b(open|launch|click|play|search|type|write|mail|email|gmail|apply|jobs|linkedin|resume|form|scroll|tab|screen|show\s+me|circle|point|notepad|chrome|youtube)\b/i.test(
            lower
          )

        if (isFastChat) {
          let display = 'Hey, I am DOIT. Ask me anything, or tell me what to get done on your computer.'
          let spoken = display
          if (this.sarvam.getConnectionState() === 'connected') {
            try {
              const ans = await this.brain.answer(
                this.sarvam,
                next.text,
                languageLockInstruction(this.companionPrefs.replyLanguage)
              )
              display = ans.display
              spoken = ans.spoken
            } catch {
              // keep friendly fallback
            }
          }
          await this.replyToUser(next.text, next.source, display, spoken)
          continue
        }

        const isRetryFollowUp =
          Boolean(this.brain.lastDesktopIntent) && looksLikeFailedActionFollowUp(next.text)

        const isExplicitDesktopAction =
          isRetryFollowUp || directRequest ||
          /\b(start\s*menu|open\s+|launch\s+|start\s+|play\s+|click\s+|press\s+|scroll\s+|fill\s+|type\s+|write\s+|draft\s+|mail\s+|email\s+|gmail|search\s+|google\s+|youtube|apply\s+(?:to|for)|jobs?|linkedin|resume|cv|recruiter|assignment|deadline|organize|sort|screenshot|observe\s+screen|capture\s+screen|screen\s+dekho|on\s+my\s+screen|analyze\s+screen|analyse\s+screen|first\s+video|second\s+video|show\s+me\s+where|point\s+to|circle\s+|highlight\s+|notepad|chrome|tab|window|folder|file|kholo|khol\s+do|chalu\s+karo|downloads|documents|desktop|settings)\b/.test(
            lower
          )

        if (isRetryFollowUp) {
          desktopIntent = this.brain.lastDesktopIntent
        }
        if (draftBrief === '' && !isRetryFollowUp && (this.mode === 'drive' || this.mode === 'background')) {
          const details = await this.askBrainQuestion('What should the email say?', 'Include who it is for and the main points.', true, [])
          if (!details.approved || !details.value?.trim()) continue
          desktopIntent = 'Draft an email ' + details.value.trim()
        }

        if (!isExplicitDesktopAction && this.sarvam.getConnectionState() === 'connected') {
          this.setCompanion('processing', 'Thinking…')
          try {
            const decision = await this.brain.decide(this.sarvam, next.text)
            if (decision.kind === 'ask_user') {
              const question = decision.question || decision.reply || 'I need one detail before I continue.'
              const reply = await this.askBrainQuestion(
                question,
                decision.reason,
                decision.needsText,
                decision.options
              )
              if (!reply.approved) {
                if (!reply.abandoned) {
                  await this.replyToUser(next.text, next.source, 'Okay, I will leave that for now.', 'Okay, I will leave that for now.')
                }
                continue
              }
              const clarified = (reply.value || '').trim()
              if (clarified && !isAffirmativeReply(clarified)) {
                this.taskQueue.unshift({
                  text: `${next.text}. User clarified: ${clarified}`,
                  source: next.source
                })
              }
              continue
            }
            if (decision.kind !== 'desktop_action') {
              const ans = await this.brain.answer(
                this.sarvam,
                next.text,
                languageLockInstruction(this.companionPrefs.replyLanguage)
              )
              if (looksLikeClarifyingQuestion(ans.display) || looksLikeClarifyingQuestion(ans.spoken)) {
                const question = ans.display || ans.spoken
                const reply = await this.askBrainQuestion(
                  question,
                  'I need this before I can continue.',
                  true,
                  []
                )
                if (!reply.approved) {
                  if (!reply.abandoned) {
                    await this.replyToUser(next.text, next.source, 'Okay, I will leave that for now.', 'Okay, I will leave that for now.')
                  }
                  continue
                }
                const clarified = (reply.value || '').trim()
                if (clarified && !isAffirmativeReply(clarified)) {
                  this.taskQueue.unshift({
                    text: `${next.text}. User clarified: ${clarified}`,
                    source: next.source
                  })
                }
                continue
              }
              await this.replyToUser(next.text, next.source, ans.display, ans.spoken)
              continue
            }
            if (decision.intent) desktopIntent = decision.intent
          } catch {
            // Fall through to desktop planning if routing fails
          }
        }

        this.brain.remember('user', next.text)
        this.brain.lastDesktopIntent = desktopIntent
        this.setCompanion('processing', this.taskQueue.length > 0 ? `Running (${this.taskQueue.length} queued)…` : 'Working…')
        const task = await planResponsibility(
          desktopIntent,
          detectReplyLanguage(next.text),
          next.source,
          this.sarvam,
          this.policy,
          this.mode
        )
        this.memory.remember('workflow', next.text.slice(0, 48), `[${this.mode}] Planned ${task.steps.length} step(s)`)
        this.lastSavableIntent = desktopIntent
        this.checklist = task.steps.map((step) => step.title).filter(Boolean).slice(0, 6)
        this.emitSnapshot()
        const finished = await this.taskEngine.runTask(task)
        this.checklist = []
        this.lastUndo = { kind: 'hotkey', label: desktopIntent, hotkey: '^z' }
        const summary =
          finished.steps.length === 1 &&
          finished.status === 'COMPLETED' &&
          (finished.steps[0].tool === 'win_open_app' || finished.steps[0].tool === 'win_open_path')
            ? `Opened ${prettyOpenLabel(String(finished.steps[0].args.appName || finished.steps[0].args.label || 'it'))}.`
            : finished.steps.length === 1 &&
                finished.status === 'COMPLETED' &&
                finished.steps[0].tool === 'win_open_url' &&
                /mail\.google\.com/i.test(String(finished.steps[0].args.url || ''))
              ? 'Opened Gmail.'
              : finished.spokenSummary || ''
        if (summary) {
          this.brain.remember('assistant', summary)
          this.publishReply(
            finished.status === 'FAILED' || finished.status === 'BLOCKED' ? 'error' : 'answer',
            finished.status === 'COMPLETED' ? 'Done' : finished.status === 'CANCELLED' ? 'Stopped' : 'Update',
            summary
          )
          if (next.source === 'voice' || finished.status !== 'COMPLETED') {
            const draftReady = finished.status === 'COMPLETED' && finished.steps[0]?.tool === 'win_compose_email'
            void this.speakReply(draftReady ? 'Your email draft is ready for review.' : summary)
          }
        }
        if (finished.status === 'COMPLETED' && finished.steps.length >= 2 && this.lastSavableIntent) {
          const save = await this.askBrainQuestion(
            'Save this as a routine?',
            'You can run it later by saying the same task.',
            false,
            ['Yes', 'No']
          )
          if (save.approved) this.saveCurrentRoutine(this.lastSavableIntent)
        }
      }
    } finally {
      this.queueRunning = false
      if (this.companionState !== 'error' && this.companionState !== 'awaiting') {
        this.setCompanion(this.micActive ? 'listening' : 'idle', this.micActive ? 'Listening…' : 'Ready')
      }
    }
  }

  async processAudioBlob(base64Audio: string, mimeType: string): Promise<{ transcript: string; live: boolean }> {
    if (!this.micConsent) {
      this.lastError = 'Microphone consent denied. Enable Mic Access in Settings.'
      this.setCompanion('error', 'Mic consent required')
      return { transcript: '', live: false }
    }
    if (this.realtimeStt?.isOpen()) {
      this.setCompanion(this.micActive ? 'listening' : 'idle', this.micActive ? 'Listening…' : 'Ready')
      return { transcript: '', live: true }
    }
    this.setCompanion('processing', 'Transcribing…')
    try {
      const buf = Buffer.from(base64Audio, 'base64')
      console.log(`[DOIT STT] received ${buf.length} bytes (${mimeType})`)
      const res = await this.sarvam.transcribe(buf, mimeType, 'unknown', undefined, {
        mode: 'codemix',
        keyterms: DOIT_STT_KEYTERMS
      })
      if (!this.micConsent) return { transcript: '', live: false }
      if (this.realtimeStt?.isOpen()) {
        this.setCompanion(this.micActive ? 'listening' : 'idle', this.micActive ? 'Listening…' : 'Ready')
        return { transcript: '', live: true }
      }
      if (res.transcript) {
        const spoken = applySpokenCorrection(res.transcript)
        this.holdVoicePrompt(spoken)
        return { transcript: spoken, live: true }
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

  private emitSttEvent(payload: { type: 'partial' | 'final' | 'speech' | 'offline'; text?: string }): void {
    this.windows.orbWin?.webContents.send('doit:sttEvent', payload)
  }

  private withListenLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.listenLock.then(fn, fn)
    this.listenLock = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  async startRealtimeListen(): Promise<{ ok: boolean; live: boolean }> {
    return this.withListenLock(async () => {
      if (!this.micConsent) {
        return { ok: false, live: false }
      }
      try {
        const epoch = this.listenEpoch
        if (!this.realtimeStt) {
          this.realtimeStt = new RealtimeSttSession(
            () => this.sarvam.resolveApiKey(),
            this.sarvam.config.baseUrl,
            {
              onSpeechStart: () => {
                if (epoch !== this.listenEpoch) return
                this.clearPendingVoice()
                this.emitSttEvent({ type: 'speech' })
              },
              onPartial: (text) => {
                if (epoch !== this.listenEpoch) return
                this.clearPendingVoice()
                this.emitSttEvent({ type: 'partial', text: applySpokenCorrection(text) || text })
              },
              onFinal: (text) => {
                if (epoch !== this.listenEpoch) return
                const spoken = applySpokenCorrection(text)
                const now = Date.now()
                if (isDuplicateSpokenCommand(this.lastFinalTranscript, spoken, now - this.lastFinalAt)) return
                this.lastFinalTranscript = spoken
                this.lastFinalAt = now
                if (spoken) this.emitSttEvent({ type: 'final', text: spoken })
                if (spoken) this.holdVoicePrompt(spoken)
              },
              onError: (message, fatal) => {
                if (epoch !== this.listenEpoch) return
                console.error('[DOIT STT] realtime error:', message)
                if (fatal) this.emitSttEvent({ type: 'offline' })
              }
            },
            this.sarvam.usesGateway() ? this.sarvam.config.gatewayUrl : ''
          )
        }
        await this.realtimeStt.start()
        console.log('[DOIT STT] realtime listener ready')
        return { ok: true, live: true }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        console.error('[DOIT STT] realtime start failed:', msg)
        const session = this.realtimeStt
        this.realtimeStt = null
        if (session) await session.stop()
        return { ok: false, live: false }
      }
    })
  }

  async stopRealtimeListen(): Promise<void> {
    return this.withListenLock(async () => {
      this.listenEpoch += 1
      this.clearPendingVoice()
      this.pendingVoiceText = ''
      const session = this.realtimeStt
      this.realtimeStt = null
      if (session) await session.stop()
    })
  }

  private persistPrefs(): void {
    this.prefsStore.save(this.companionPrefs)
    this.emitSnapshot()
  }

  private showPermissionMessage(options: MessageBoxOptions) {
    const parent = this.windows.settingsWin?.isFocused() ? this.windows.settingsWin : this.windows.orbWin
    return parent && !parent.isDestroyed()
      ? dialog.showMessageBox(parent, options)
      : dialog.showMessageBox(options)
  }

  private async requestScreenAccess(): Promise<boolean> {
    if (this.screenConsent) return true
    const { response } = await this.showPermissionMessage({
      type: 'question',
      title: 'DOIT screen access',
      message: 'Allow DOIT to capture your screen?',
      detail: 'DOIT needs a screenshot for the requested task. Screen understanding can send screenshots to the DOIT gateway. You can turn this off in DOIT Settings.',
      buttons: ['Allow', 'Not now'],
      defaultId: 1,
      cancelId: 1
    })
    if (response === 0) this.setScreenAccess(true)
    return this.screenConsent
  }

  private setScreenAccess(granted: boolean): void {
    this.screenConsent = this.companionPrefs.screenConsent = granted
    if (!granted && this.taskEngine.isVisualLoopActive()) this.taskEngine.stopTask()
    this.persistPrefs()
  }

  private async requestMicrophoneAccess(confirm: boolean): Promise<boolean> {
    if (confirm) {
      const { response } = await this.showPermissionMessage({
        type: 'question',
        title: 'DOIT microphone access',
        message: 'Allow DOIT to use your microphone?',
        detail: 'DOIT uses the microphone when you start listening or turn on the wake phrase. Audio is sent for transcription.',
        buttons: ['Allow', 'Not now'],
        defaultId: 1,
        cancelId: 1
      })
      if (response !== 0) return false
    }
    if (process.platform === 'win32') {
      const status = systemPreferences.getMediaAccessStatus('microphone')
      if (status === 'denied' || status === 'restricted') {
        await this.showMicrophoneSettings()
        return false
      }
    }
    this.micConsent = this.companionPrefs.micConsent = true
    this.persistPrefs()
    return true
  }

  private async showMicrophoneSettings(): Promise<void> {
    const { response } = await this.showPermissionMessage({
      type: 'warning',
      title: 'DOIT microphone access',
      message: 'DOIT could not access a microphone.',
      detail: 'In Windows Microphone privacy settings, turn on Microphone access and Let desktop apps access your microphone. If DOIT has its own switch, turn it on too. Then return to DOIT and retry.',
      buttons: ['Open Windows Settings', 'Close'],
      cancelId: 1
    })
    if (response === 0) await shell.openExternal('ms-settings:privacy-microphone')
  }

  private saveCurrentRoutine(intent: string): void {
    const clean = intent.trim()
    if (!clean) return
    const phrase = clean.toLowerCase().slice(0, 48)
    this.memory.registerSkill({
      name: clean.slice(0, 48),
      description: `Replay: ${clean}`,
      triggerPhrases: [phrase, `run ${phrase}`],
      parameters: [],
      steps: [],
      preconditions: [],
      postconditions: [],
      replayIntent: clean
    })
    this.publishReply('answer', 'Saved', `Saved routine: ${clean}`)
  }

  private selectedBounds(): { x: number; y: number; width: number; height: number } | undefined {
    const display = this.getDisplays().find((d) => d.id === this.selectedDisplayId)
    return display ? { x: display.x, y: display.y, width: display.width, height: display.height } : undefined
  }

  private async readClipboardText(): Promise<string> {
    let text = clipboard.readText().trim()
    if (text || this.mode !== 'drive') return text
    await pressHotkey('^c')
    await new Promise((resolve) => setTimeout(resolve, 180))
    text = clipboard.readText().trim()
    return text
  }

  private async askVision(question: string, imageBase64: string, mimeType: 'image/png' | 'image/jpeg'): Promise<string> {
    if (!hasVisionKey()) return 'Screen reading needs vision access on this PC.'
    const result = await decideWithFailover(
      `${question}\nRead the screenshot and answer in plain language. Do not click or type. Return action done with the answer.`,
      [],
      {},
      [],
      [],
      true,
      imageBase64,
      mimeType
    )
    const decision = result.decision
    const fromBatch = decision.actions?.map((step) => step.answer).find(Boolean)
    return String(decision.answer || fromBatch || decision.thought || decision.label || 'I could not read that screen.')
  }

  private async runCompanionAction(
    action: CompanionMatch,
    intent: string,
    source: 'voice' | 'hotkey'
  ): Promise<void> {
    const requiresDrive =
      action.kind === 'undo' ||
      action.kind === 'window' ||
      action.kind === 'screenshot' ||
      action.kind === 'profile_fill' ||
      (action.kind === 'clipboard' && action.op === 'reply') ||
      (action.kind === 'dictation' && action.enabled) ||
      (action.kind === 'files' && action.op.type !== 'list' && action.op.type !== 'find')
    if (requiresDrive && this.mode !== 'drive') {
      const message = 'Switch to Do the work to run that action.'
      await this.replyToUser(intent, source, message, message)
      return
    }
    this.setCompanion('processing', 'Working…')
    try {
      if (action.kind === 'save_routine') {
        if (!this.lastSavableIntent) {
          await this.replyToUser(intent, source, 'Finish a task first, then say save this as a routine.', 'Finish a task first, then say save this as a routine.')
          return
        }
        this.saveCurrentRoutine(this.lastSavableIntent)
        return
      }
      if (action.kind === 'list_routines') {
        const lines = this.memory
          .listSkills()
          .filter((skill) => skill.replayIntent)
          .map((skill) => skill.name)
        await this.replyToUser(
          intent,
          source,
          lines.length ? lines.join('\n') : 'No saved routines yet.',
          lines.length ? `You have ${lines.length} saved routine${lines.length === 1 ? '' : 's'}.` : 'No saved routines yet.'
        )
        return
      }
      if (action.kind === 'clipboard') {
        const clip = await this.readClipboardText()
        if (!clip) {
          await this.replyToUser(intent, source, 'Select some text first, or copy it, then ask again.', 'Select some text first, then ask again.')
          return
        }
        if (this.sarvam.getConnectionState() !== 'connected') {
          await this.replyToUser(intent, source, 'I need a connection to rewrite or translate clipboard text.', 'I need a connection for that.')
          return
        }
        const prompt =
          action.op === 'summarize'
            ? `Summarize this text in a few short sentences:\n\n${clip}`
            : action.op === 'translate'
              ? `Translate this text to ${action.targetLang || 'Hindi'}:\n\n${clip}`
              : action.op === 'rewrite'
                ? `Rewrite this text so it is shorter and clearer:\n\n${clip}`
                : `Write a short reply to this message:\n\n${clip}`
        const ans = await this.brain.answer(this.sarvam, prompt, languageLockInstruction(this.companionPrefs.replyLanguage))
        if (action.op === 'reply') {
          clipboard.writeText(ans.display)
          await pressHotkey('^v')
          this.lastUndo = { kind: 'hotkey', label: 'paste reply', hotkey: '^z' }
        }
        await this.replyToUser(intent, source, ans.display, ans.spoken)
        return
      }
      if (action.kind === 'read_screen' || (action.kind === 'screenshot' && action.mode === 'read_text')) {
        if (!await this.requestScreenAccess()) {
          await this.replyToUser(intent, source, 'Allow screen access first so I can read this window.', 'Allow screen access first.')
          return
        }
        const cap = await captureScreenBase64Png(this.selectedBounds(), { format: 'jpeg', maxWidth: 1280 })
        if (!cap.ok || !cap.base64Png) {
          await this.replyToUser(intent, source, cap.error || 'I could not capture the screen.', 'I could not capture the screen.')
          return
        }
        const answer = await this.askVision(
          action.kind === 'read_screen' ? action.question : 'Copy the visible text from this screen.',
          cap.base64Png,
          cap.mimeType
        )
        if (action.kind === 'screenshot') clipboard.writeText(answer)
        await this.replyToUser(intent, source, answer, answer)
        return
      }
      if (action.kind === 'undo') {
        const last = this.lastUndo
        if (last?.kind === 'file_move' || last?.kind === 'file_rename') {
          if (last.to && last.from) {
            undoFileChange({ kind: last.kind, from: last.from, to: last.to }, app.getPath('home'))
            this.lastUndo = null
            await this.replyToUser(intent, source, `Moved it back to ${last.from}.`, 'Moved it back.')
            return
          }
        }
        if (last?.kind === 'screenshot' && last.to) {
          deleteUserFile(last.to)
          this.lastUndo = null
          await this.replyToUser(intent, source, 'Removed the screenshot I just saved.', 'Removed the screenshot.')
          return
        }
        const result = await pressHotkey(last?.hotkey || '^z')
        if (!result.ok) {
          await this.replyToUser(intent, source, result.summary, result.summary)
          return
        }
        this.lastUndo = null
        await this.replyToUser(intent, source, 'Sent Undo to the current window.', 'Sent Undo to the current window.')
        return
      }
      if (action.kind === 'history') {
        const lines = this.taskEngine
          .listTasks()
          .slice(0, 6)
          .map((task) => `${task.intent} (${task.status.toLowerCase()})`)
        await this.replyToUser(
          intent,
          source,
          lines.length ? lines.join('\n') : 'No recent tasks yet.',
          lines.length ? `Here are the last ${lines.length} tasks.` : 'No recent tasks yet.'
        )
        return
      }
      if (action.kind === 'quiet') {
        this.companionPrefs.quietMode = action.enabled
        this.speakRepliesEnabled = !action.enabled
        if (action.enabled) this.stopSpeak()
        this.persistPrefs()
        await this.replyToUser(
          intent,
          source,
          action.enabled ? 'Quiet mode is on. I will not speak replies.' : 'Quiet mode is off. I will speak replies again.',
          action.enabled ? 'Quiet mode is on.' : 'Quiet mode is off.'
        )
        return
      }
      if (action.kind === 'language') {
        this.companionPrefs.replyLanguage = action.lock
        this.persistPrefs()
        const label = action.lock === 'hi-IN' ? 'Hindi' : action.lock === 'en-IN' ? 'English' : 'your language'
        await this.replyToUser(intent, source, `I will reply in ${label}.`, `I will reply in ${label}.`)
        return
      }
      if (action.kind === 'wake') {
        this.companionPrefs.wakeWordEnabled = action.enabled
        this.persistPrefs()
        await this.replyToUser(
          intent,
          source,
          action.enabled ? 'Say Hey DOIT when you want me to listen.' : 'Hey DOIT wake is off. Use Ctrl+Shift+Space to start.',
          action.enabled ? 'Wake word is on.' : 'Wake word is off.'
        )
        return
      }
      if (action.kind === 'dictation') {
        this.dictationActive = action.enabled
        this.emitSnapshot()
        await this.replyToUser(
          intent,
          source,
          action.enabled
            ? 'Dictation is on. Speak, and I will type into the current window. Say stop dictation when you are done.'
            : 'Dictation stopped.',
          action.enabled ? 'Dictation is on.' : 'Dictation stopped.'
        )
        return
      }
      if (action.kind === 'files') {
        await this.runFileAction(action.op, intent, source)
        return
      }
      if (action.kind === 'window') {
        await this.runWindowAction(action.op, action.target, intent, source)
        return
      }
      if (action.kind === 'screenshot') {
        if (!await this.requestScreenAccess()) {
          await this.replyToUser(intent, source, 'Allow screen access first so I can take a screenshot.', 'Allow screen access first.')
          return
        }
        let bounds = this.selectedBounds()
        if (action.mode === 'window') {
          const rect = await getForegroundWindowRect()
          if (rect.ok) bounds = { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
        }
        const cap = await captureScreenBase64Png(bounds, { format: 'png' })
        if (!cap.ok || !cap.base64Png) {
          await this.replyToUser(intent, source, cap.error || 'Screenshot failed.', 'Screenshot failed.')
          return
        }
        const dir = join(resolveUserFolder('pictures'), 'DOIT')
        mkdirSync(dir, { recursive: true })
        const file = join(dir, `doit-${Date.now()}.png`)
        writeFileSync(file, Buffer.from(cap.base64Png, 'base64'))
        this.lastUndo = { kind: 'screenshot', label: 'screenshot', to: file }
        await this.replyToUser(intent, source, `Saved screenshot to ${file}.`, 'Screenshot saved.')
        return
      }
      if (action.kind === 'profile_show') {
        await this.replyToUser(intent, source, profileSummary(this.profile), 'Here is your saved profile.')
        return
      }
      if (action.kind === 'profile_fill') {
        if (!profileSummary(this.profile).includes(':')) {
          await this.replyToUser(intent, source, 'Add your details in Settings first.', 'Add your details in Settings first.')
          return
        }
        const ok = await this.askBrainQuestion(
          'Fill this form with your saved details?',
          'I will skip password and payment fields, and I will not submit the form.',
          false,
          ['Yes', 'No']
        )
        if (!ok.approved) {
          await this.replyToUser(intent, source, 'Okay, I will not fill the form.', 'Okay, I will not fill the form.')
          return
        }
        this.taskQueue.unshift({ text: profileFillInstruction(this.profile), source })
        if (!this.queueRunning) void this.drainTaskQueue()
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      await this.replyToUser(intent, source, message, message)
    }
  }

  private async runFileAction(
    op: Extract<CompanionMatch, { kind: 'files' }>['op'],
    intent: string,
    source: 'voice' | 'hotkey'
  ): Promise<void> {
    const home = app.getPath('home')
    if (op.type === 'list') {
      const folder = resolveUserFolder(op.folder, home)
      const files = listFolderFiles(folder)
      await this.replyToUser(
        intent,
        source,
        files.length ? files.join('\n') : `No files found in ${op.folder}.`,
        files.length ? `I found ${files.length} files in ${op.folder}.` : `No files found in ${op.folder}.`
      )
      return
    }
    if (op.type === 'find') {
      const roots = ['downloads', 'documents', 'desktop'].map((folder) => resolveUserFolder(folder, home))
      const hits = findUserFiles(op.query, roots)
      await this.replyToUser(
        intent,
        source,
        hits.length ? hits.join('\n') : `I could not find ${op.query}.`,
        hits.length ? `I found ${hits.length} matching file${hits.length === 1 ? '' : 's'}.` : `I could not find ${op.query}.`
      )
      return
    }
    if (op.type === 'sort') {
      const folder = resolveUserFolder(op.folder, home)
      const result = sortFolderByType(folder, home)
      this.lastUndo = null
      await this.replyToUser(
        intent,
        source,
        `Sorted ${result.moved} file${result.moved === 1 ? '' : 's'} in ${op.folder}. Skipped ${result.skipped}.`,
        `Sorted ${result.moved} files in ${op.folder}.`
      )
      return
    }
    if (op.type === 'rename') {
      const from = resolveNamedFile(op.from, home)
      if (!from) {
        await this.replyToUser(intent, source, `I could not find ${op.from}.`, `I could not find ${op.from}.`)
        return
      }
      const dest = renameUserFile(from, op.to, home)
      this.lastUndo = { kind: 'file_rename', label: 'rename', from, to: dest }
      await this.replyToUser(intent, source, `Renamed to ${dest}.`, 'Renamed the file.')
      return
    }
    if (op.type === 'move') {
      const from = resolveNamedFile(op.from, home)
      if (!from) {
        await this.replyToUser(intent, source, `I could not find ${op.from}.`, `I could not find ${op.from}.`)
        return
      }
      const dest = moveUserFile(from, resolveUserFolder(op.folder, home), home)
      this.lastUndo = { kind: 'file_move', label: 'move', from, to: dest }
      await this.replyToUser(intent, source, `Moved to ${dest}.`, 'Moved the file.')
      return
    }
    if (op.type === 'zip') {
      const dest = await zipFolder(resolveUserFolder(op.folder, home), op.name, home)
      await this.replyToUser(intent, source, `Created ${dest}.`, 'Created the zip file.')
      return
    }
    const target = resolveNamedFile(op.target, home)
    if (!target) {
      await this.replyToUser(intent, source, `I could not find ${op.target}.`, `I could not find ${op.target}.`)
      return
    }
    const ok = await this.askBrainQuestion(`Delete ${target}?`, 'This removes the file from disk.', false, ['Yes', 'No'])
    if (!ok.approved) {
      await this.replyToUser(intent, source, 'Okay, I left the file alone.', 'Okay, I left the file alone.')
      return
    }
    deleteUserFile(target, home)
    await this.replyToUser(intent, source, `Deleted ${target}.`, 'Deleted the file.')
  }

  private async runWindowAction(
    op: Extract<CompanionMatch, { kind: 'window' }>['op'],
    target: string | undefined,
    intent: string,
    source: 'voice' | 'hotkey'
  ): Promise<void> {
    if (op === 'switch') {
      const cleaned = (target || '').replace(/^(the|my)\s+/i, '').trim()
      const name = resolveAllowedAppName(`switch to ${cleaned}`) || cleaned
      const focused = await focusProcessWindow(name === 'browser' ? 'chrome' : name)
      await this.replyToUser(
        intent,
        source,
        focused ? `Switched to ${name}.` : `I could not find an open window for ${name}.`,
        focused ? `Switched to ${name}.` : `I could not find ${name}.`
      )
      return
    }
    if (op === 'close') {
      const ok = await this.askBrainQuestion('Close this window?', 'This closes the current window.', false, ['Yes', 'No'])
      if (!ok.approved) {
        await this.replyToUser(intent, source, 'Okay, I left the window open.', 'Okay, I left the window open.')
        return
      }
    }
    const result = await controlForegroundWindow(op)
    this.lastUndo = { kind: 'window', label: op }
    await this.replyToUser(intent, source, result.ok ? result.summary : result.error || result.summary, result.ok ? 'Done.' : result.summary)
  }

  registerIpc(): void {
    ipcMain.handle('doit:getSnapshot', () => this.getSnapshot())
    ipcMain.handle('doit:toggleListening', async () => {
      await this.toggleListening()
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
    ipcMain.handle('doit:setOnboardingDemo', (_, active: boolean) => {
      this.onboardingDemo = Boolean(active)
      return true
    })
    ipcMain.handle('doit:submitAudio', async (_, base64: string, mimeType: string) => {
      return this.processAudioBlob(String(base64 || ''), String(mimeType || 'audio/webm'))
    })
    ipcMain.handle('doit:startRealtimeListen', async () => this.startRealtimeListen())
    ipcMain.handle('doit:stopRealtimeListen', async () => {
      await this.stopRealtimeListen()
      return true
    })
    ipcMain.on('doit:sttChunk', (_, audio: string) => {
      if (this.micConsent) this.realtimeStt?.sendPcmBase64(String(audio || ''))
    })
    ipcMain.handle('doit:setSpeakReplies', (_, enabled: boolean) => {
      this.speakRepliesEnabled = Boolean(enabled)
      this.companionPrefs.quietMode = !this.speakRepliesEnabled
      this.prefsStore.save(this.companionPrefs)
      if (!this.speakRepliesEnabled) this.stopSpeak()
      this.emitSnapshot()
      return this.speakRepliesEnabled
    })
    ipcMain.handle('doit:setCompanionPrefs', (_, patch: Partial<CompanionPrefs>) => {
      this.companionPrefs = {
        ...this.companionPrefs,
        quietMode: typeof patch.quietMode === 'boolean' ? patch.quietMode : this.companionPrefs.quietMode,
        wakeWordEnabled: typeof patch.wakeWordEnabled === 'boolean' ? patch.wakeWordEnabled : this.companionPrefs.wakeWordEnabled,
        replyLanguage: (['auto', 'en-IN', 'hi-IN'] as ReplyLanguageLock[]).includes(
          (patch.replyLanguage || this.companionPrefs.replyLanguage) as ReplyLanguageLock
        )
          ? ((patch.replyLanguage || this.companionPrefs.replyLanguage) as ReplyLanguageLock)
          : this.companionPrefs.replyLanguage
      }
      if (typeof patch.quietMode === 'boolean') {
        this.speakRepliesEnabled = !patch.quietMode
        if (patch.quietMode) this.stopSpeak()
      }
      this.prefsStore.save(this.companionPrefs)
      this.emitSnapshot()
      return this.getSnapshot()
    })
    ipcMain.handle('doit:setProfile', (_, patch: Partial<CompanionProfile>) => {
      this.profile = { ...this.profile, ...patch }
      this.profileStore.save(this.profile)
      this.emitSnapshot()
      return this.getSnapshot()
    })
    ipcMain.handle('doit:stopSpeak', () => {
      this.stopSpeak()
      return true
    })
    ipcMain.handle('doit:replyApproval', (_, approvalId: string, approved: boolean, value?: string) => {
      if (this.activeApproval && this.activeApproval.id === String(approvalId)) {
        const text = String(value || '').trim()
        if (approved && text && !shouldAnswerPendingAsk(text)) {
          this.abandonActiveAsk()
          this.brain.clear()
          if (this.taskEngine.isVisualLoopActive()) this.taskEngine.stopTask()
          void this.submitIntent(text, 'voice')
          return true
        }
        return this.resolveActiveAsk(Boolean(approved), value)
      }
      return this.taskEngine.resolveApproval(String(approvalId), Boolean(approved), value)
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
    ipcMain.handle('doit:focusOrb', () => {
      const win = this.windows.orbWin
      if (win && !win.isDestroyed()) {
        win.setIgnoreMouseEvents(false, { forward: true })
        win.focus()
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
    ipcMain.handle('doit:setConsent', async (_, kind: 'mic' | 'screen', granted: boolean) => {
      if (kind === 'mic') {
        if (granted === true) await this.requestMicrophoneAccess(false)
        else {
          this.micConsent = this.companionPrefs.micConsent = false
          this.micActive = false
          this.dictationActive = false
          this.clearPendingVoice()
          void this.stopRealtimeListen()
          if (this.companionState === 'listening') this.setCompanion('idle', 'Ready')
          this.persistPrefs()
        }
      }
      if (kind === 'screen') this.setScreenAccess(granted === true)
      return this.getSnapshot()
    })
    ipcMain.handle('doit:openMicrophoneSettings', () => shell.openExternal('ms-settings:privacy-microphone'))
    ipcMain.handle('doit:microphoneUnavailable', async (event) => {
      if (event.sender !== this.windows.orbWin?.webContents || !this.micActive) return
      this.micActive = false
      void this.stopRealtimeListen()
      if (this.companionState === 'listening') this.setCompanion('idle', 'Stopped')
      await this.showMicrophoneSettings()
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
