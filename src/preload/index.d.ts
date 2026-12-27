import type {
  RuntimeSnapshot,
  ShortcutConfig,
  MemoryEntry,
  ReusableSkill,
  ExecutionMode,
  CursorSpeed,
  ModelConfig,
  ScreenAnnotation
} from '../../packages/shared/types'

export interface DoitAPI {
  getSnapshot: () => Promise<RuntimeSnapshot>
  toggleListening: () => Promise<RuntimeSnapshot>
  stopAll: () => Promise<RuntimeSnapshot>
  pauseToggle: () => Promise<RuntimeSnapshot>
  submitIntent: (text: string) => Promise<RuntimeSnapshot>
  submitAudio: (base64: string, mimeType: string) => Promise<{ transcript: string; live: boolean }>
  startRealtimeListen?: () => Promise<{ ok: boolean; live: boolean }>
  stopRealtimeListen?: () => Promise<boolean>
  sttChunk?: (audio: string) => void
  setSpeakReplies?: (enabled: boolean) => Promise<boolean>
  stopSpeak?: () => Promise<boolean>
  onSttEvent?: (
    cb: (payload: { type: 'partial' | 'final' | 'speech' | 'offline'; text?: string }) => void
  ) => () => void
  replyApproval: (approvalId: string, approved: boolean, value?: string) => Promise<boolean>
  setSpeakingState?: (speaking: boolean) => Promise<boolean>
  moveOrbBy?: (dx: number, dy: number) => Promise<boolean>
  setOrbClickThrough?: (ignore: boolean) => Promise<boolean>
  focusOrb?: () => Promise<boolean>
  setMode: (mode: ExecutionMode) => Promise<RuntimeSnapshot>
  setCursorSpeed: (speed: CursorSpeed) => Promise<RuntimeSnapshot>
  setAnnotationColor: (color: string) => Promise<RuntimeSnapshot>
  setConsent: (kind: 'mic' | 'screen', granted: boolean) => Promise<RuntimeSnapshot>
  openMicrophoneSettings: () => Promise<void>
  microphoneUnavailable: () => Promise<void>
  selectDisplay: (id: string) => Promise<RuntimeSnapshot>
  updateModelConfig: (patch: Partial<ModelConfig>) => Promise<RuntimeSnapshot>
  addAnnotation: (ann: Omit<ScreenAnnotation, 'id' | 'createdAt' | 'expiresAt'>) => Promise<ScreenAnnotation>
  clearAnnotations: () => Promise<RuntimeSnapshot>
  openSettings: () => Promise<void>
  hideSettings: () => Promise<void>
  hideTray: () => Promise<void>
  quit: () => Promise<void>
  updateShortcuts: (next: Partial<ShortcutConfig>) => Promise<RuntimeSnapshot>
  setMemoryEnabled: (enabled: boolean) => Promise<RuntimeSnapshot>
  clearMemory: () => Promise<RuntimeSnapshot>
  listMemory: () => Promise<MemoryEntry[]>
  addAppNote?: (appName: string, note: string) => Promise<RuntimeSnapshot>
  removeAppNote?: (appName: string, index: number) => Promise<RuntimeSnapshot>
  listSkills: () => Promise<ReusableSkill[]>
  setStartup: (enabled: boolean) => Promise<RuntimeSnapshot>
  setCompanionPrefs?: (patch: {
    wakeWordEnabled?: boolean
    quietMode?: boolean
    replyLanguage?: 'auto' | 'en-IN' | 'hi-IN'
  }) => Promise<RuntimeSnapshot>
  setProfile?: (patch: {
    name?: string
    email?: string
    phone?: string
    city?: string
    college?: string
    resumePath?: string
  }) => Promise<RuntimeSnapshot>
  runDemoTask: () => Promise<RuntimeSnapshot>
  setOnboardingDemo?: (active: boolean) => Promise<boolean>
  onSnapshot: (cb: (snap: RuntimeSnapshot) => void) => () => void
  onSpeakAudio?: (cb: (payload: { audioBase64: string; mimeType: string; text: string }) => void) => () => void
  onSpeakPcmStart?: (cb: (payload: { id: number; sampleRate: number; text: string }) => void) => () => void
  onSpeakPcmChunk?: (cb: (payload: { id: number; pcmBase64: string }) => void) => () => void
  onSpeakPcmEnd?: (cb: (payload: { id: number }) => void) => () => void
  onSpeakStop?: (cb: (payload: { id: number }) => void) => () => void
}

declare global {
  interface Window {
    DOIT?: DoitAPI
  }
}
