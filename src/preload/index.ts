import { contextBridge, ipcRenderer } from 'electron'

const api = {
  getSnapshot: () => ipcRenderer.invoke('doit:getSnapshot'),
  toggleListening: () => ipcRenderer.invoke('doit:toggleListening'),
  stopAll: () => ipcRenderer.invoke('doit:stopAll'),
  pauseToggle: () => ipcRenderer.invoke('doit:pauseToggle'),
  submitIntent: (text: string) => ipcRenderer.invoke('doit:submitIntent', text),
  submitAudio: (base64: string, mimeType: string) =>
    ipcRenderer.invoke('doit:submitAudio', base64, mimeType),
  replyApproval: (approvalId: string, approved: boolean, value?: string) =>
    ipcRenderer.invoke('doit:replyApproval', approvalId, approved, value),
  setSpeakingState: (speaking: boolean) => ipcRenderer.invoke('doit:setSpeakingState', speaking),
  moveOrbBy: (dx: number, dy: number) => ipcRenderer.invoke('doit:moveOrbBy', dx, dy),
  setOrbClickThrough: (ignore: boolean) => ipcRenderer.invoke('doit:setOrbClickThrough', ignore),
  setMode: (mode: string) => ipcRenderer.invoke('doit:setMode', mode),
  setCursorSpeed: (speed: string) => ipcRenderer.invoke('doit:setCursorSpeed', speed),
  setAnnotationColor: (color: string) => ipcRenderer.invoke('doit:setAnnotationColor', color),
  setConsent: (kind: 'mic' | 'screen', granted: boolean) =>
    ipcRenderer.invoke('doit:setConsent', kind, granted),
  selectDisplay: (id: string) => ipcRenderer.invoke('doit:selectDisplay', id),
  updateModelConfig: (patch: Record<string, unknown>) =>
    ipcRenderer.invoke('doit:updateModelConfig', patch),
  addAnnotation: (ann: Record<string, unknown>) => ipcRenderer.invoke('doit:addAnnotation', ann),
  clearAnnotations: () => ipcRenderer.invoke('doit:clearAnnotations'),
  openSettings: () => ipcRenderer.invoke('doit:openSettings'),
  hideSettings: () => ipcRenderer.invoke('doit:hideSettings'),
  hideTray: () => ipcRenderer.invoke('doit:hideTray'),
  quit: () => ipcRenderer.invoke('doit:quit'),
  updateShortcuts: (next: Record<string, string>) => ipcRenderer.invoke('doit:updateShortcuts', next),
  setMemoryEnabled: (enabled: boolean) => ipcRenderer.invoke('doit:setMemoryEnabled', enabled),
  clearMemory: () => ipcRenderer.invoke('doit:clearMemory'),
  listMemory: () => ipcRenderer.invoke('doit:listMemory'),
  addAppNote: (appName: string, note: string) => ipcRenderer.invoke('doit:addAppNote', appName, note),
  removeAppNote: (appName: string, index: number) => ipcRenderer.invoke('doit:removeAppNote', appName, index),
  listSkills: () => ipcRenderer.invoke('doit:listSkills'),
  setStartup: (enabled: boolean) => ipcRenderer.invoke('doit:setStartup', enabled),
  runDemoTask: () => ipcRenderer.invoke('doit:runDemoTask'),
  onSnapshot: (cb: (snap: unknown) => void) => {
    const listener = (_: Electron.IpcRendererEvent, payload: unknown) => cb(payload)
    ipcRenderer.on('doit:snapshot', listener)
    return () => ipcRenderer.removeListener('doit:snapshot', listener)
  },
  onSpeakAudio: (cb: (payload: { audioBase64: string; mimeType: string; text: string }) => void) => {
    const listener = (
      _: Electron.IpcRendererEvent,
      payload: { audioBase64: string; mimeType: string; text: string }
    ) => cb(payload)
    ipcRenderer.on('doit:speakAudio', listener)
    return () => ipcRenderer.removeListener('doit:speakAudio', listener)
  }
}

contextBridge.exposeInMainWorld('DOIT', api)
