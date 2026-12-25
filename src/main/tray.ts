// Native two-color Windows system tray icon for DOIT:
// - Whitish (pearl white + soft silver) when quiet / not speaking
// - Bluish (sky blue + cobalt) when speaking / listening

import { Menu, nativeImage, Tray } from 'electron'

export function createDoitTrayIcon(speaking = false): Electron.NativeImage {
  const size = 32
  const buf = Buffer.alloc(size * size * 4)
  const cx = size / 2
  const cy = size / 2

  // BGRA byte order on Windows
  const left = speaking ? [235, 99, 37] : [225, 213, 203] // cobalt blue vs soft silver-white
  const right = speaking ? [248, 189, 56] : [252, 250, 248] // sky blue vs pearl white

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx + 0.5
      const dy = y - cy + 0.5
      const dist = Math.sqrt(dx * dx + dy * dy)
      const idx = (y * size + x) * 4

      const inOuterRing = dist <= 12.5 && dist >= 6.8
      const inCore = dist <= 3.6
      if (inOuterRing || inCore) {
        const col = inCore ? right : dx < 0 ? left : right
        buf[idx] = col[0]
        buf[idx + 1] = col[1]
        buf[idx + 2] = col[2]
        buf[idx + 3] = 250
      } else {
        buf[idx + 3] = 0
      }
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size })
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
