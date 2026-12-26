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
  replyApproval: (approvalId: string, approved: boolean, value?: string) => Promise<boolean>
  setSpeakingState?: (speaking: boolean) => Promise<boolean>
  moveOrbBy?: (dx: number, dy: number) => Promise<boolean>
  setOrbClickThrough?: (ignore: boolean) => Promise<boolean>
  setMode: (mode: ExecutionMode) => Promise<RuntimeSnapshot>
  setCursorSpeed: (speed: CursorSpeed) => Promise<RuntimeSnapshot>
  setAnnotationColor: (color: string) => Promise<RuntimeSnapshot>
  setConsent: (kind: 'mic' | 'screen', granted: boolean) => Promise<RuntimeSnapshot>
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
  runDemoTask: () => Promise<RuntimeSnapshot>
  onSnapshot: (cb: (snap: RuntimeSnapshot) => void) => () => void
  onSpeakAudio?: (cb: (payload: { audioBase64: string; mimeType: string; text: string }) => void) => () => void
}

declare global {
  interface Window {
    DOIT?: DoitAPI
  }
}
