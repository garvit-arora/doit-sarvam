// DOIT Electron Main Entry — System-tray-first lifecycle.
// Never launches a giant dashboard window automatically on startup.

import { app, desktopCapturer, globalShortcut, session } from 'electron'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { DoitWindowManager } from './windows'
import { createDoitTray, createDoitTrayIcon } from './tray'
import { DoitRuntime } from './runtime'
import { shutdownWinWorker, warmupWinWorker } from '../../packages/freefall-adapter/winDesktop'

// Load local .env into main process environment only (never exposed to renderer)
function loadDotEnv(): void {
  const candidates = [join(process.cwd(), '.env'), join(app.getAppPath(), '.env')]
  for (const envPath of candidates) {
    if (!existsSync(envPath)) continue
    try {
      const raw = readFileSync(envPath, 'utf-8')
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) continue
        const eq = trimmed.indexOf('=')
        if (eq <= 0) continue
        const k = trimmed.slice(0, eq).trim()
        let v = trimmed.slice(eq + 1).trim()
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
          v = v.slice(1, -1)
        }
        if (k && v && !process.env[k]) process.env[k] = v
      }
    } catch {
      // ignore
    }
  }
}
loadDotEnv()

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
}

let windows: DoitWindowManager | null = null
let runtime: DoitRuntime | null = null

app.whenReady().then(() => {
  app.setName('DOIT')

  // Grant microphone ('media') and screen-recording ('display-capture') permissions cleanly
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => {
    const p = String(permission)
    return p === 'media' || p === 'display-capture' || p === 'mediaKeySystem'
  })
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    const p = String(permission)
    if (p === 'media' || p === 'display-capture') {
      callback(true)
      return
    }
    callback(false)
  })
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    desktopCapturer
      .getSources({ types: ['screen'] })
      .then((sources) => {
        if (sources.length > 0) {
          callback({ video: sources[0], audio: 'loopback' })
        } else {
          callback({})
        }
      })
      .catch(() => callback({}))
  })

  windows = new DoitWindowManager()
  runtime = new DoitRuntime(windows)
  runtime.registerIpc()

  // Tray-first: create floating orb + hidden tray popover + native tray icon
  windows.createOrbWindow()
  windows.createTrayPopover()

  const tray = createDoitTray({
    onTogglePopover: (bounds) => windows?.toggleTrayPopover(bounds),
    onSpeak: () => runtime?.toggleListening(),
    onPauseToggle: () => {
      if (runtime?.taskEngine.paused) runtime.taskEngine.resumeAll()
      else runtime?.taskEngine.pauseAll()
      runtime?.emitSnapshot()
    },
    onEmergencyStop: () => runtime?.emergencyStop(),
    onOpenSettings: () => windows?.openSettingsWindow(),
    onQuit: () => {
      windows?.setQuitting()
      app.quit()
    }
  })

  runtime.setSpeakingCallback((speaking) => {
    try {
      tray.setImage(createDoitTrayIcon(speaking))
    } catch {
      // ignore if tray disposed
    }
  })

  runtime.registerShortcuts()
  // Pre-warm the persistent Win32 automation worker in the background so first action is instant
  warmupWinWorker()
})

// Closing windows must NOT terminate the background agent
app.on('window-all-closed', () => {
  // Keep running in system tray
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  shutdownWinWorker()
})
