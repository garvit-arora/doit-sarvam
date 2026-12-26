// DOIT Electron Main Entry — System-tray-first lifecycle.
// Never launches a giant dashboard window automatically on startup.

import { app, desktopCapturer, globalShortcut, session } from 'electron'
import { existsSync, readFileSync, watch, type FSWatcher } from 'fs'
import { dirname, join } from 'path'
import { DoitWindowManager } from './windows'
import { createDoitTray, createDoitTrayIcon, getDoitAppIcon } from './tray'
import { DoitRuntime } from './runtime'
import { shutdownWinWorker, warmupWinWorker } from '../../packages/freefall-adapter/winDesktop'
import { resetVisionFailoverState } from '../../packages/vision-agent'

app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-background-timer-throttling')

// Load local .env into main process environment only (never exposed to renderer)
function loadDotEnv(override = false): string | null {
  const candidates = [
    join(process.cwd(), '.env'),
    join(app.getAppPath(), '.env'),
    join(app.getPath('userData'), '.env'),
    join(dirname(process.execPath), '.env')
  ]
  let loadedPath: string | null = null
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
        if (!k) continue
        if (override) {
          if (v) process.env[k] = v
          else delete process.env[k]
        } else if (v && !process.env[k]) {
          process.env[k] = v
        }
      }
      if (!loadedPath) loadedPath = envPath
    } catch {
      // ignore
    }
  }
  return loadedPath
}

function preferLiveGateway(): void {
  if ((process.env.DOIT_USE_GATEWAY || '').trim() !== '1') return
  delete process.env.SARVAM_API_KEY
  delete process.env.AZURE_OPENAI_API_KEY
  delete process.env.GEMINI_API_KEY
  delete process.env.GROQ_API_KEY
  delete process.env.OPENROUTER_API_KEY
  if (!(process.env.DOIT_GATEWAY_URL || '').trim()) {
    process.env.DOIT_GATEWAY_URL = 'https://doit-gateway.onrender.com'
  }
}

function loadGatewayConfig(): void {
  if ((process.env.DOIT_GATEWAY_URL || '').trim()) {
    preferLiveGateway()
    return
  }
  const baked = 'https://doit-gateway.onrender.com'
  const candidates = [
    join(process.cwd(), 'doit-gateway.json'),
    join(app.getAppPath(), 'doit-gateway.json'),
    join(process.resourcesPath || '', 'doit-gateway.json'),
    join(app.getPath('userData'), 'doit-gateway.json')
  ]
  for (const filePath of candidates) {
    if (!filePath || !existsSync(filePath)) continue
    try {
      const data = JSON.parse(readFileSync(filePath, 'utf-8')) as { url?: string }
      const url = (data.url || '').trim()
      if (url) {
        process.env.DOIT_GATEWAY_URL = url
        preferLiveGateway()
        return
      }
    } catch {
      // ignore invalid gateway config
    }
  }
  process.env.DOIT_GATEWAY_URL = baked
  preferLiveGateway()
}
const activeEnvPath = loadDotEnv(true)
loadGatewayConfig()
let envWatcher: FSWatcher | null = null
let envReloadTimer: NodeJS.Timeout | null = null

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
}

let windows: DoitWindowManager | null = null
let runtime: DoitRuntime | null = null

app.whenReady().then(() => {
  app.setName('DOIT')
  app.setAppUserModelId('com.genomelabs.doit')
  const appIcon = getDoitAppIcon()
  if (!appIcon.isEmpty() && process.platform === 'win32') {
    app.dock?.setIcon?.(appIcon)
  }
  loadGatewayConfig()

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

  // Hot-reload vision keys from .env on save so pasting GROQ_API_KEY / OPENROUTER_API_KEY works immediately
  if (activeEnvPath) {
    try {
      envWatcher = watch(activeEnvPath, () => {
        if (envReloadTimer) clearTimeout(envReloadTimer)
        envReloadTimer = setTimeout(() => {
          loadDotEnv(true)
          resetVisionFailoverState()
          runtime?.emitSnapshot()
        }, 250)
      })
    } catch {
      // ignore watcher errors
    }
  }
})

// Closing windows must NOT terminate the background agent
app.on('window-all-closed', () => {
  // Keep running in system tray
})

app.on('will-quit', () => {
  if (envReloadTimer) clearTimeout(envReloadTimer)
  try {
    envWatcher?.close()
  } catch {
    // ignore
  }
  globalShortcut.unregisterAll()
  shutdownWinWorker()
})
