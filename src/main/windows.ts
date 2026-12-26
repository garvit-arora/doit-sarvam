// Native glassmorphic window manager for DOIT:
// - Floating Companion Orb / Listening Pill (draggable, position persisted, zero focus steal)
// - Compact Tray Popover (anchored near actual system tray icon)
// - Required User Input / Approval Overlay (transient floating glass card)
// - Visible Agent Cursor Overlay (click-through)
// - Compact Settings Panel

import { app, BrowserWindow, screen } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { stripWindowChromeWin32 } from '../../packages/freefall-adapter/winDesktop'
import { getDoitAppIcon } from './tray'

function getNativeHwnd(win: BrowserWindow): number {
  try {
    const buf = win.getNativeWindowHandle()
    if (buf.length >= 8) return Number(buf.readBigUInt64LE(0))
    if (buf.length >= 4) return buf.readUInt32LE(0)
  } catch {
    // ignore
  }
  return 0
}

function applyFramelessOverlayFixes(win: BrowserWindow): void {
  const run = () => {
    if (win.isDestroyed()) return
    const hwnd = getNativeHwnd(win)
    if (hwnd) void stripWindowChromeWin32(hwnd)
  }
  win.once('ready-to-show', run)
  win.webContents.on('did-finish-load', run)
  win.on('show', run)
  win.on('focus', run)
  win.on('blur', run)
  run()
  setTimeout(run, 250)
  setTimeout(run, 1200)
}

interface OrbPosition {
  x: number
  y: number
}

function getOrbStatePath(): string {
  return join(app.getPath('userData'), 'doit-orb-pos.json')
}

function loadOrbPosition(): OrbPosition {
  const display = screen.getPrimaryDisplay()
  const fallback: OrbPosition = {
    x: display.workArea.x + display.workArea.width - 320,
    y: display.workArea.y + display.workArea.height - 96
  }
  try {
    const p = getOrbStatePath()
    if (!existsSync(p)) return fallback
    const saved = JSON.parse(readFileSync(p, 'utf-8')) as OrbPosition
    if (typeof saved.x === 'number' && typeof saved.y === 'number') {
      const targetDisplay = screen.getDisplayNearestPoint(saved)
      if (targetDisplay) return saved
    }
  } catch {
    // fallback
  }
  return fallback
}

function saveOrbPosition(pos: OrbPosition): void {
  try {
    writeFileSync(getOrbStatePath(), JSON.stringify(pos), 'utf-8')
  } catch {
    // ignore
  }
}

function tryApplyAcrylic(win: BrowserWindow): void {
  if (process.platform !== 'win32') return
  try {
    const maybe = win as unknown as { setBackgroundMaterial?: (m: string) => void }
    maybe.setBackgroundMaterial?.('acrylic')
  } catch {
    // Safe opaque/glass CSS fallback on unsupported Windows builds
  }
}

function loadRoute(win: BrowserWindow, hash: string): void {
  const preload = process.env['ELECTRON_RENDERER_URL']
  if (preload) {
    win.loadURL(`${preload}#${hash}`)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), { hash })
  }
}

export class DoitWindowManager {
  public orbWin: BrowserWindow | null = null
  public trayWin: BrowserWindow | null = null
  public approvalWin: BrowserWindow | null = null
  public cursorWin: BrowserWindow | null = null
  public settingsWin: BrowserWindow | null = null
  private quitting = false

  setQuitting(): void {
    this.quitting = true
  }

  private commonWebPrefs(): Electron.WebPreferences {
    return {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  }

  createOrbWindow(): BrowserWindow {
    const display = screen.getPrimaryDisplay().workArea
    const win = new BrowserWindow({
      title: 'DOIT',
      icon: getDoitAppIcon(),
      width: display.width,
      height: display.height,
      x: Math.round(display.x),
      y: Math.round(display.y),
      type: 'toolbar',
      frame: false,
      thickFrame: false,
      titleBarOverlay: false,
      roundedCorners: false,
      autoHideMenuBar: true,
      transparent: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      backgroundColor: '#00000000',
      webPreferences: this.commonWebPrefs()
    })
    win.setBackgroundColor('#00000000')
    win.setMenuBarVisibility(false)
    win.setAlwaysOnTop(true, 'screen-saver')
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    applyFramelessOverlayFixes(win)
    win.webContents.setBackgroundThrottling(false)
    win.showInactive()
    loadRoute(win, 'orb')

    win.on('moved', () => {
      if (!win.isDestroyed()) {
        const [x, y] = win.getPosition()
        saveOrbPosition({ x, y })
      }
    })
    win.on('close', (e) => {
      if (!this.quitting) {
        e.preventDefault()
        win.hide()
      }
    })

    this.orbWin = win
    return win
  }

  createTrayPopover(): BrowserWindow {
    const win = new BrowserWindow({
      width: 392,
      height: 620,
      show: false,
      title: 'DOIT',
      icon: getDoitAppIcon(),
      type: 'toolbar',
      frame: false,
      thickFrame: false,
      titleBarOverlay: false,
      roundedCorners: false,
      autoHideMenuBar: true,
      transparent: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      backgroundColor: '#00000000',
      webPreferences: this.commonWebPrefs()
    })
    win.setBackgroundColor('#00000000')
    win.setMenuBarVisibility(false)
    applyFramelessOverlayFixes(win)
    loadRoute(win, 'tray')

    win.on('blur', () => {
      if (!win.isDestroyed()) win.hide()
    })
    win.on('close', (e) => {
      if (!this.quitting) {
        e.preventDefault()
        win.hide()
      }
    })

    this.trayWin = win
    return win
  }

  toggleTrayPopover(trayBounds?: Electron.Rectangle): void {
    if (!this.trayWin || this.trayWin.isDestroyed()) {
      this.createTrayPopover()
    }
    const win = this.trayWin!
    if (win.isVisible()) {
      win.hide()
      return
    }
    const { width, height } = win.getBounds()
    const anchor = trayBounds || { x: screen.getPrimaryDisplay().workArea.width - 100, y: screen.getPrimaryDisplay().workArea.height, width: 24, height: 24 }
    const display = screen.getDisplayNearestPoint({ x: anchor.x, y: anchor.y })
    const wa = display.workArea
    const x = Math.round(Math.min(wa.x + wa.width - width - 12, Math.max(wa.x + 12, anchor.x + anchor.width / 2 - width / 2)))
    const y =
      anchor.y > wa.y + wa.height / 2
        ? Math.round(wa.y + wa.height - height - 12)
        : Math.round(anchor.y + anchor.height + 8)
    win.setPosition(x, y, false)
    win.show()
    win.focus()
  }

  showApprovalOverlay(): BrowserWindow {
    if (!this.approvalWin || this.approvalWin.isDestroyed()) {
      const display = screen.getPrimaryDisplay().workArea
      const win = new BrowserWindow({
        title: 'DOIT',
        icon: getDoitAppIcon(),
        type: 'toolbar',
        width: 460,
        height: 320,
        x: Math.round(display.x + (display.width - 460) / 2),
        y: Math.round(display.y + display.height - 360),
        frame: false,
        thickFrame: false,
        titleBarOverlay: false,
        roundedCorners: false,
        autoHideMenuBar: true,
        hasShadow: false,
        transparent: true,
        resizable: false,
        maximizable: false,
        minimizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        backgroundColor: '#00000000',
        webPreferences: this.commonWebPrefs()
      })
      win.setBackgroundColor('#00000000')
      win.setMenuBarVisibility(false)
      applyFramelessOverlayFixes(win)
      loadRoute(win, 'approval')
      win.on('close', (e) => {
        if (!this.quitting) {
          e.preventDefault()
          win.hide()
        }
      })
      this.approvalWin = win
    }
    this.approvalWin.show()
    this.approvalWin.focus()
    return this.approvalWin
  }

  hideApprovalOverlay(): void {
    if (this.approvalWin && !this.approvalWin.isDestroyed()) {
      this.approvalWin.hide()
    }
  }

  showCursorOverlay(onReady?: () => void): void {
    if (!this.cursorWin || this.cursorWin.isDestroyed()) {
      const primary = screen.getPrimaryDisplay().bounds
      const win = new BrowserWindow({
        title: 'DOIT',
        icon: getDoitAppIcon(),
        type: 'toolbar',
        x: primary.x,
        y: primary.y,
        width: primary.width,
        height: primary.height,
        frame: false,
        thickFrame: false,
        titleBarOverlay: false,
        roundedCorners: false,
        autoHideMenuBar: true,
        hasShadow: false,
        transparent: true,
        resizable: false,
        maximizable: false,
        minimizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        focusable: false,
        backgroundColor: '#00000000',
        webPreferences: this.commonWebPrefs()
      })
      win.setBackgroundColor('#00000000')
      win.setMenuBarVisibility(false)
      applyFramelessOverlayFixes(win)
      win.setIgnoreMouseEvents(true, { forward: true })
      win.setAlwaysOnTop(true, 'screen-saver')
      if (onReady) {
        win.webContents.once('did-finish-load', () => onReady())
      }
      loadRoute(win, 'cursor')
      this.cursorWin = win
    }
    this.cursorWin.showInactive()
  }

  hideCursorOverlay(): void {
    if (this.cursorWin && !this.cursorWin.isDestroyed()) {
      this.cursorWin.hide()
    }
  }

  openSettingsWindow(): BrowserWindow {
    if (!this.settingsWin || this.settingsWin.isDestroyed()) {
      const win = new BrowserWindow({
        title: 'DOIT',
        icon: getDoitAppIcon(),
        width: 430,
        height: 640,
        type: 'toolbar',
        frame: false,
        thickFrame: false,
        titleBarOverlay: false,
        transparent: true,
        resizable: false,
        maximizable: false,
        minimizable: false,
        fullscreenable: false,
        autoHideMenuBar: true,
        hasShadow: false,
        roundedCorners: false,
        alwaysOnTop: true,
        backgroundColor: '#00000000',
        webPreferences: this.commonWebPrefs()
      })
      win.setBackgroundColor('#00000000')
      win.setMenuBarVisibility(false)
      applyFramelessOverlayFixes(win)
      loadRoute(win, 'settings')
      win.on('close', (e) => {
        if (!this.quitting) {
          e.preventDefault()
          win.hide()
        }
      })
      this.settingsWin = win
    }
    const display = screen.getPrimaryDisplay().workArea
    const [width, height] = this.settingsWin.getSize()
    this.settingsWin.setPosition(
      Math.round(display.x + (display.width - width) / 2),
      Math.round(display.y + (display.height - height) / 2),
      false
    )
    this.settingsWin.show()
    this.settingsWin.focus()
    return this.settingsWin
  }

  broadcast(channel: string, payload: unknown): void {
    for (const win of [this.orbWin, this.trayWin, this.approvalWin, this.cursorWin, this.settingsWin]) {
      if (win && !win.isDestroyed()) {
        win.webContents.send(channel, payload)
      }
    }
  }
}
