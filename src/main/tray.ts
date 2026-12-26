// DOIT system tray icon: black circle with a white cursor.
// Speaking uses the same mark on a blue circle so listening stays visible.

import { app, Menu, nativeImage, Tray } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'

function assetPath(name: string): string {
  const candidates = [
    join(process.resourcesPath || '', name),
    join(app.getAppPath(), 'resources', name),
    join(process.cwd(), 'resources', name)
  ]
  return candidates.find((filePath) => filePath && existsSync(filePath)) || candidates[1]
}

export function createDoitTrayIcon(speaking = false): Electron.NativeImage {
  const file = assetPath(speaking ? 'tray-speaking.png' : 'tray.png')
  const image = nativeImage.createFromPath(file)
  if (image.isEmpty()) return image
  return image.resize({ width: 16, height: 16 })
}

export function getDoitAppIcon(): Electron.NativeImage {
  const file = assetPath('icon.png')
  return nativeImage.createFromPath(file)
}

export interface TrayHandlers {
  onTogglePopover: (bounds: Electron.Rectangle) => void
  onSpeak: () => void
  onPauseToggle: () => void
  onEmergencyStop: () => void
  onOpenSettings: () => void
  onQuit: () => void
}

export function createDoitTray(handlers: TrayHandlers): Tray {
  const tray = new Tray(createDoitTrayIcon(false))
  tray.setToolTip('DOIT — Speak. Delegate. Done.')

  tray.on('click', (_ev, bounds) => {
    handlers.onTogglePopover(bounds)
  })

  const contextMenu = Menu.buildFromTemplate([
    { label: 'DOIT — Personal Execution OS', enabled: false },
    { type: 'separator' },
    { label: 'Speak (Ctrl+Shift+Space)', click: () => handlers.onSpeak() },
    { label: 'Pause / Resume Tasks', click: () => handlers.onPauseToggle() },
    { label: 'Emergency Stop (Ctrl+Shift+X)', click: () => handlers.onEmergencyStop() },
    { type: 'separator' },
    { label: 'Settings (Ctrl+Shift+,)', click: () => handlers.onOpenSettings() },
    { label: 'Quit DOIT', click: () => handlers.onQuit() }
  ])

  tray.setContextMenu(contextMenu)
  return tray
}
