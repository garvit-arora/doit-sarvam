// Shared typed contracts for DOIT — Autonomous Personal Execution OS (Genome Labs).

export type TaskStatus =
  | 'DISCOVERED'
  | 'PLANNED'
  | 'AWAITING_APPROVAL'
  | 'RUNNING'
  | 'BLOCKED'
  | 'VERIFYING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'

export type ExecutionMode = 'dry-run' | 'guide' | 'background' | 'drive'

export type CursorSpeed = 'slow' | 'normal' | 'fast'

export type ExecutionRoute =
  | 'direct-api'
  | 'browser-mcp'
  | 'os-accessibility'
  | 'freefall-vision'

export type SarvamConnectionState = 'connected' | 'reconnecting' | 'offline-demo' | 'unavailable'

export type CompanionState =
  | 'idle'
  | 'listening'
  | 'processing'
  | 'executing'
  | 'speaking'
  | 'awaiting'
  | 'error'

export interface DisplayInfo {
  id: string
  label: string
  x: number
  y: number
  width: number
  height: number
  scaleFactor: number
  primary: boolean
}

export interface ScreenAnnotation {
  id: string
  kind: 'circle' | 'rect' | 'label' | 'arrow'
  /** Normalized 0..1 coordinates on the target display */
  x: number
  y: number
  width?: number
  height?: number
  x2?: number
  y2?: number
  label?: string
  color: string
  createdAt: number
  expiresAt: number
}

export interface EvidenceArtifact {
  kind: 'file' | 'url' | 'event-id' | 'confirmation' | 'note' | 'screenshot'
  label: string
  value: string
  verified: boolean
  timestamp: string
}

export interface ApprovalRequest {
  id: string
  taskId: string
  stepId: string
  question: string
  reason: string
  severity: 'info' | 'confirm' | 'danger'
  options?: string[]
  requiresTextInput?: boolean
  inputPlaceholder?: string
  allowVoiceReply?: boolean
  createdAt: string
}

export interface TaskStep {
  id: string
  title: string
  description: string
  route: ExecutionRoute
  tool: string
  args: Record<string, unknown>
  dependencies: string[]
  requiresApproval: boolean
  approvalReason?: string
  usesDesktopControl: boolean
  status: TaskStatus
  simulated?: boolean
  retries: number
  maxRetries: number
  evidence?: EvidenceArtifact[]
  error?: string
  durationMs?: number
}

export interface TaskRecord {
  id: string
  intent: string
  mode: ExecutionMode
  language: string
  source: 'voice' | 'hotkey' | 'discovery' | 'skill'
  status: TaskStatus
  priority: 'low' | 'normal' | 'high' | 'urgent'
  deadline?: string
  createdAt: string
  updatedAt: string
  steps: TaskStep[]
  spokenSummary?: string
  evidence: EvidenceArtifact[]
  pendingApproval?: ApprovalRequest
  routeHistory: Array<{
    stepId: string
    route: ExecutionRoute
    reason: string
    outcome: 'ok' | 'simulated' | 'fallback' | 'failed'
    timestamp: string
  }>
  metrics: {
    modelCalls: number
    screenshots: number
    durationMs: number
    interventions: number
  }
}

export interface ReusableSkill {
  id: string
  name: string
  description: string
  triggerPhrases: string[]
  parameters: string[]
  steps: Array<{
    title: string
    route: ExecutionRoute
    tool: string
    argsTemplate: Record<string, unknown>
  }>
  preconditions: string[]
  postconditions: string[]
  createdAt: string
  runCount: number
  replayIntent?: string
}

export interface MemoryEntry {
  id: string
  category: 'preference' | 'workflow' | 'app-knowledge' | 'evidence'
  key: string
  value: string
  createdAt: string
  enabled: boolean
}

export interface ShortcutConfig {
  activateVoice: string
  emergencyStop: string
  openTasks: string
  openSettings: string
}

export interface ModelConfig {
  provider: 'sarvam' | 'local-offline'
  chatModel: string
  sttModel: string
  ttsModel: string
  visionModel: string
}

export interface CompanionReply {
  kind: 'answer' | 'ask' | 'status' | 'error'
  title: string
  text: string
}

export interface RuntimeSnapshot {
  sarvamState: SarvamConnectionState
  companionState: CompanionState
  companionLabel: string
  lastError: string | null
  lastReply: CompanionReply | null
  mode: ExecutionMode
  cursorSpeed: CursorSpeed
  annotationColor: string
  micConsent: boolean
  screenConsent: boolean
  selectedDisplayId: string
  displays: DisplayInfo[]
  modelConfig: ModelConfig
  micActive: boolean
  paused: boolean
  freefallAvailable: boolean
  memoryEnabled: boolean
  retainScreenshots: boolean
  retainAudio: boolean
  launchAtStartup: boolean
  shortcuts: ShortcutConfig
  shortcutErrors: Record<string, string>
  tasks: TaskRecord[]
  activeApproval: ApprovalRequest | null
  memoryCount: number
  skillsCount: number
  appNotes: Record<string, string[]>
  visionProviderLabel: string
  cursorTarget: { x: number; y: number; label: string; active: boolean } | null
  annotations: ScreenAnnotation[]
  wakeWordEnabled: boolean
  quietMode: boolean
  replyLanguage: 'auto' | 'en-IN' | 'hi-IN'
  dictationActive: boolean
  checklist: string[]
  profile: {
    name: string
    email: string
    phone: string
    city: string
    college: string
    resumePath: string
  }
}
