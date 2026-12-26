// Ultra-low-latency Windows 11 desktop automation & screen observation engine for DOIT.
// Uses a single persistent, pre-compiled warm PowerShell Win32 worker over stdin/stdout JSON lines
// instead of cold-spawning powershell.exe + Add-Type on every action (~15x-40x faster).

import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { CursorSpeed } from '../shared/types'

export interface WinActionResult {
  ok: boolean
  action: string
  summary: string
  error?: string
  data?: Record<string, unknown>
}

export interface ForegroundWindowInfo {
  ok: boolean
  hwnd: number
  title: string
  processName: string
}

export const APP_ALLOWLIST: Record<string, string> = {
  notepad: 'notepad.exe',
  calc: 'calc.exe',
  calculator: 'calc.exe',
  paint: 'mspaint.exe',
  mspaint: 'mspaint.exe',
  explorer: 'explorer.exe',
  'file explorer': 'explorer.exe',
  files: 'explorer.exe',
  chrome: 'chrome',
  'google chrome': 'chrome',
  edge: 'msedge',
  'microsoft edge': 'msedge',
  browser: 'chrome',
  vscode: 'code',
  'vs code': 'code',
  'visual studio code': 'code',
  code: 'code',
  terminal: 'wt.exe',
  'windows terminal': 'wt.exe',
  powershell: 'powershell.exe',
  cmd: 'cmd.exe',
  'command prompt': 'cmd.exe',
  settings: 'ms-settings:',
  word: 'winword',
  excel: 'excel',
  powerpoint: 'powerpnt',
  outlook: 'outlook',
  teams: 'ms-teams:',
  whatsapp: 'whatsapp:',
  spotify: 'spotify:',
  discord: 'discord:',
  slack: 'slack:',
  firefox: 'firefox',
  brave: 'brave',
  vlc: 'vlc',
  telegram: 'tg:',
  notion: 'notion:',
  figma: 'figma:',
  postman: 'postman',
  photos: 'ms-photos:',
  clock: 'ms-clock:',
  calendar: 'outlookcal:',
  store: 'ms-windows-store:',
  taskmgr: 'taskmgr.exe',
  'task manager': 'taskmgr.exe',
  snipping: 'ms-screenclip:'
}

/**
 * Find an explicitly requested Windows allowlisted app next to a launch verb
 * (e.g. "open my Chrome", "launch vs code", "mera chrome khol do") without false-matching
 * generic nouns like "calendar" or "code" in unrelated sentences.
 */
export function resolveAllowedAppName(text: string): string | null {
  const lower = text.toLowerCase().replace(/[?!.,]+$/g, '').trim()
  const keys = Object.keys(APP_ALLOWLIST).sort((a, b) => b.length - a.length)
  for (const key of keys) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // Match "<verb> [my|the|up] <app>" OR "<app> <hindi-open-verb>"
    const enRe = new RegExp(
      `\\b(?:open|launch|start|run|switch\\s+to|bring\\s+up|focus)\\s+(?:up\\s+)?(?:my\\s+|the\\s+)?${escaped}\\b`,
      'i'
    )
    const hiRe = new RegExp(`\\b${escaped}\\s+(?:kholo|khol\\s+do|chalu\\s+karo|on\\s+karo)\\b`, 'i')
    if (enRe.test(lower) || hiRe.test(lower)) {
      return key
    }
  }
  return null
}

let mouseButtonHeld = false

const WORKER_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public struct DOIT_POINT { public int X; public int Y; }
public struct DOIT_RECT { public int Left; public int Top; public int Right; public int Bottom; }
public struct DOIT_MARGINS { public int Left; public int Right; public int Top; public int Bottom; }
public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
public class DoitNative {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out DOIT_RECT lpRect);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out DOIT_POINT lpPoint);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, int dwExtraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);
  [DllImport("dwmapi.dll")] public static extern int DwmExtendFrameIntoClientArea(IntPtr hwnd, ref DOIT_MARGINS margins);
}
"@
$ws = New-Object -ComObject WScript.Shell
# Enable Per-Monitor DPI Awareness v2 (-4) so CopyFromScreen and SetCursorPos share exact 1:1 physical pixels
try {
  if (-not [DoitNative]::SetProcessDpiAwarenessContext([IntPtr](-4))) {
    [DoitNative]::SetProcessDPIAware() | Out-Null
  }
} catch {
  try { [DoitNative]::SetProcessDPIAware() | Out-Null } catch {}
}
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::Out.WriteLine('{"ready":true}')
[Console]::Out.Flush()

while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  $reqId = ''
  try {
    $req = $line | ConvertFrom-Json
    $reqId = [string]$req.id
    $cmd = [string]$req.cmd
    $out = @{ id = $reqId; ok = $true }

    switch ($cmd) {
      'fg' {
        $h = [DoitNative]::GetForegroundWindow()
        $sb = New-Object System.Text.StringBuilder 256
        [DoitNative]::GetWindowText($h, $sb, 256) | Out-Null
        $pidOut = 0
        [DoitNative]::GetWindowThreadProcessId($h, [ref]$pidOut) | Out-Null
        $pname = ''
        try { $pname = (Get-Process -Id $pidOut -ErrorAction SilentlyContinue).ProcessName } catch {}
        $out.hwnd = $h.ToInt64()
        $out.processName = $pname
        $out.title = $sb.ToString()
      }
      'focus' {
        $out.focused = [bool]$ws.AppActivate([string]$req.target)
      }
      'start_menu' {
        [System.Windows.Forms.SendKeys]::SendWait('^{ESC}')
        $out.summary = 'Opened Windows Start menu.'
      }
      'open_app' {
        $target = [string]$req.target
        $procGuess = ($target -replace '\\.exe$', '' -replace ':$', '').ToLower()
        $focusByProc = {
          param($pName)
          if (-not $pName -or $pName -match '^ms-') { return $false }
          $procs = @(Get-Process -Name $pName -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero })
          if ($procs.Count -gt 0) {
            $h = $procs[0].MainWindowHandle
            if ([DoitNative]::IsIconic($h)) { [DoitNative]::ShowWindow($h, 9) | Out-Null }
            else { [DoitNative]::ShowWindow($h, 5) | Out-Null }
            [DoitNative]::BringWindowToTop($h) | Out-Null
            [DoitNative]::SetForegroundWindow($h) | Out-Null
            $ws.AppActivate($procs[0].Id) | Out-Null
            return $true
          }
          return $false
        }

        # If Chrome/Edge/Spotify/Discord/VS Code is already running (even minimized), restore & bring to front immediately!
        $alreadyFocused = $false
        if ($procGuess -in @('chrome', 'msedge', 'brave', 'firefox', 'code', 'spotify', 'discord', 'slack', 'teams', 'outlook', 'whatsapp', 'vlc')) {
          $alreadyFocused = & $focusByProc $procGuess
        }

        if (-not $alreadyFocused) {
          $resolved = $target
          $pf = [Environment]::GetFolderPath('ProgramFiles')
          $pf86 = [Environment]::GetFolderPath('ProgramFilesX86')
          $localApp = [Environment]::GetFolderPath('LocalApplicationData')
          if ($target -eq 'chrome') {
            $candidates = @(
              (Join-Path $pf 'Google\\Chrome\\Application\\chrome.exe'),
              (Join-Path $pf86 'Google\\Chrome\\Application\\chrome.exe'),
              (Join-Path $localApp 'Google\\Chrome\\Application\\chrome.exe')
            )
            foreach ($c in $candidates) { if ($c -and (Test-Path $c)) { $resolved = $c; break } }
          } elseif ($target -eq 'msedge') {
            $candidates = @(
              (Join-Path $pf86 'Microsoft\\Edge\\Application\\msedge.exe'),
              (Join-Path $pf 'Microsoft\\Edge\\Application\\msedge.exe')
            )
            foreach ($c in $candidates) { if ($c -and (Test-Path $c)) { $resolved = $c; break } }
          } elseif ($target -eq 'brave') {
            $candidates = @(
              (Join-Path $pf 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'),
              (Join-Path $localApp 'BraveSoftware\\Brave-Browser\\Application\\brave.exe')
            )
            foreach ($c in $candidates) { if ($c -and (Test-Path $c)) { $resolved = $c; break } }
          } elseif ($target -eq 'firefox') {
            $candidates = @(
              (Join-Path $pf 'Mozilla Firefox\\firefox.exe'),
              (Join-Path $pf86 'Mozilla Firefox\\firefox.exe')
            )
            foreach ($c in $candidates) { if ($c -and (Test-Path $c)) { $resolved = $c; break } }
          }
          Start-Process $resolved
          # Wait briefly (up to 900ms) for the window to appear and force it into the foreground
          for ($w = 0; $w -lt 9; $w++) {
            Start-Sleep -Milliseconds 100
            if (& $focusByProc $procGuess) { break }
          }
        }
        $out.summary = "Opened $($req.label)."
      }
      'open_url' {
        Start-Process ([string]$req.url)
        $out.summary = "Opened $($req.url)"
      }
      'type' {
        [System.Windows.Forms.SendKeys]::SendWait([string]$req.keys)
        $h = [DoitNative]::GetForegroundWindow()
        $sb = New-Object System.Text.StringBuilder 256
        [DoitNative]::GetWindowText($h, $sb, 256) | Out-Null
        $out.title = $sb.ToString()
      }
      'hotkey' {
        [System.Windows.Forms.SendKeys]::SendWait([string]$req.keys)
      }
      'strip_frame' {
        $hwnd = [IntPtr][Int64]$req.hwnd
        # CRITICAL Windows 11 / Electron 35 fix (#46882):
        # Without WS_POPUP (0x80000000), a top-level HWND has style 0x00000000 (WS_OVERLAPPED),
        # causing Windows 11 DWM to paint a white inactive titlebar strip at y=0 on blur/unfocus!
        # Setting WS_POPUP while clearing WS_CAPTION|WS_THICKFRAME|WS_SYSMENU|WS_MINIMIZEBOX|WS_MAXIMIZEBOX (0x00CF0000)
        # makes DWM treat it as a true borderless popup with 100% intact per-pixel alpha transparency.
        $GWL_STYLE = -16
        $style = [DoitNative]::GetWindowLong($hwnd, $GWL_STYLE)
        $newStyle = ($style -band (-bnot 0x00CF0000)) -bor ([int]-2147483648)
        if ($newStyle -ne $style) {
          [DoitNative]::SetWindowLong($hwnd, $GWL_STYLE, $newStyle) | Out-Null
          # Clear DWM border (34 = DWMWA_BORDER_COLOR, -2 = DWMWA_COLOR_NONE) & caption color (35)
          $none = -2
          [DoitNative]::DwmSetWindowAttribute($hwnd, 34, [ref]$none, 4) | Out-Null
          [DoitNative]::DwmSetWindowAttribute($hwnd, 35, [ref]$none, 4) | Out-Null
          # Disable rounded frame corners (33 = DWMWA_WINDOW_CORNER_PREFERENCE, 1 = DWMWCP_DONOTROUND)
          $noRound = 1
          [DoitNative]::DwmSetWindowAttribute($hwnd, 33, [ref]$noRound, 4) | Out-Null
          # Force DWM frame recalculation (SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED | SWP_NOACTIVATE)
          [DoitNative]::SetWindowPos($hwnd, [IntPtr]::Zero, 0, 0, 0, 0, 0x0037) | Out-Null
        }
      }
      'cursor_pos' {
        $p = New-Object DOIT_POINT
        [DoitNative]::GetCursorPos([ref]$p) | Out-Null
        $out.x = $p.X
        $out.y = $p.Y
      }
      'click' {
        $tx = [int]$req.x
        $ty = [int]$req.y
        $steps = [int]$req.steps
        $delayMs = [int]$req.delayMs
        $p = New-Object DOIT_POINT
        [DoitNative]::GetCursorPos([ref]$p) | Out-Null
        for ($i = 1; $i -le $steps; $i++) {
          $cx = [int]($p.X + ($tx - $p.X) * ($i / [double]$steps))
          $cy = [int]($p.Y + ($ty - $p.Y) * ($i / [double]$steps))
          [DoitNative]::SetCursorPos($cx, $cy) | Out-Null
          if ($delayMs -gt 0) { Start-Sleep -Milliseconds $delayMs }
        }
        [DoitNative]::mouse_event(0x0002, 0, 0, 0, 0)
        Start-Sleep -Milliseconds 15
        [DoitNative]::mouse_event(0x0004, 0, 0, 0, 0)
      }
      'right_click' {
        $tx = [int]$req.x
        $ty = [int]$req.y
        $steps = [int]$req.steps
        $delayMs = [int]$req.delayMs
        $p = New-Object DOIT_POINT
        [DoitNative]::GetCursorPos([ref]$p) | Out-Null
        for ($i = 1; $i -le $steps; $i++) {
          $cx = [int]($p.X + ($tx - $p.X) * ($i / [double]$steps))
          $cy = [int]($p.Y + ($ty - $p.Y) * ($i / [double]$steps))
          [DoitNative]::SetCursorPos($cx, $cy) | Out-Null
          if ($delayMs -gt 0) { Start-Sleep -Milliseconds $delayMs }
        }
        [DoitNative]::mouse_event(0x0008, 0, 0, 0, 0)
        Start-Sleep -Milliseconds 15
        [DoitNative]::mouse_event(0x0010, 0, 0, 0, 0)
      }
      'paste_text' {
        [System.Windows.Forms.Clipboard]::SetText([string]$req.text)
        Start-Sleep -Milliseconds 12
        [System.Windows.Forms.SendKeys]::SendWait('^v')
        $h = [DoitNative]::GetForegroundWindow()
        $sb = New-Object System.Text.StringBuilder 256
        [DoitNative]::GetWindowText($h, $sb, 256) | Out-Null
        $out.title = $sb.ToString()
      }
      'drag' {
        $fx = [int]$req.fx; $fy = [int]$req.fy
        $tx = [int]$req.tx; $ty = [int]$req.ty
        $steps = [int]$req.steps; $delayMs = [int]$req.delayMs
        [DoitNative]::SetCursorPos($fx, $fy) | Out-Null
        Start-Sleep -Milliseconds 20
        [DoitNative]::mouse_event(0x0002, 0, 0, 0, 0)
        for ($i = 1; $i -le $steps; $i++) {
          $cx = [int]($fx + ($tx - $fx) * ($i / [double]$steps))
          $cy = [int]($fy + ($ty - $fy) * ($i / [double]$steps))
          [DoitNative]::SetCursorPos($cx, $cy) | Out-Null
          if ($delayMs -gt 0) { Start-Sleep -Milliseconds $delayMs }
        }
        [DoitNative]::mouse_event(0x0004, 0, 0, 0, 0)
      }
      'scroll' {
        [DoitNative]::mouse_event(0x0800, 0, 0, [int]$req.delta, 0)
      }
      'release' {
        [DoitNative]::mouse_event(0x0004, 0, 0, 0, 0)
        [DoitNative]::mouse_event(0x0010, 0, 0, 0, 0)
        foreach ($vk in @(0x10, 0x11, 0x12, 0x5B)) {
          [DoitNative]::keybd_event($vk, 0, 0x0002, [UIntPtr]::Zero)
        }
      }
      'capture' {
        if ($req.hasBounds) {
          $bounds = New-Object System.Drawing.Rectangle([int]$req.x, [int]$req.y, [int]$req.w, [int]$req.h)
        } else {
          $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        }
        $bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
        # Freefall v0.3.1 Privacy Shield: fast pre-check before EnumWindows (~15ms vs ~700ms when no vault is open!)
        $pmPattern = '(?i)(1password|bitwarden|keepass|dashlane|lastpass|nordpass|proton\s*pass|enpass|roboform|windows\s+security)'
        $blackoutCount = 0
        try {
          $pmPids = @{}
          foreach ($pr in (Get-Process -ErrorAction SilentlyContinue)) {
            if (($pr.ProcessName -match $pmPattern) -or ($pr.MainWindowTitle -match $pmPattern)) {
              $pmPids[$pr.Id] = $true
            }
          }
          if ($pmPids.Count -gt 0) {
            $cb = [EnumWindowsProc]{
              param($hw, $lp)
              if (-not [DoitNative]::IsWindowVisible($hw)) { return $true }
              $wPid = 0
              [DoitNative]::GetWindowThreadProcessId($hw, [ref]$wPid) | Out-Null
              if ($pmPids.ContainsKey([int]$wPid)) {
                $rc = New-Object DOIT_RECT
                if ([DoitNative]::GetWindowRect($hw, [ref]$rc)) {
                  $rx = $rc.Left - $bounds.X
                  $ry = $rc.Top - $bounds.Y
                  $rw = $rc.Right - $rc.Left
                  $rh = $rc.Bottom - $rc.Top
                  if ($rw -gt 10 -and $rh -gt 10) {
                    $g.FillRectangle([System.Drawing.Brushes]::Black, $rx, $ry, $rw, $rh)
                    $script:blackoutCount++
                  }
                }
              }
              return $true
            }
            [DoitNative]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null
          }
        } catch {}
        $outBmp = $bmp
        $maxW = [int]($req.maxWidth)
        if ($maxW -gt 0 -and $bounds.Width -gt $maxW) {
          $newH = [int][Math]::Round($bounds.Height * ($maxW / [double]$bounds.Width))
          $resized = New-Object System.Drawing.Bitmap($maxW, $newH)
          $rg = [System.Drawing.Graphics]::FromImage($resized)
          $rg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
          $rg.DrawImage($bmp, 0, 0, $maxW, $newH)
          $rg.Dispose()
          $outBmp = $resized
        }
        $ms = New-Object System.IO.MemoryStream
        if ($req.format -eq 'jpeg') {
          $jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
          $encParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
          $encParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [int64]75)
          $outBmp.Save($ms, $jpegCodec, $encParams)
          $out.mimeType = 'image/jpeg'
        } else {
          $outBmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
          $out.mimeType = 'image/png'
        }
        $out.x = $bounds.X
        $out.y = $bounds.Y
        $out.width = $bounds.Width
        $out.height = $bounds.Height
        $out.base64Png = [Convert]::ToBase64String($ms.ToArray())
        if ($outBmp -ne $bmp) { $outBmp.Dispose() }
        $g.Dispose(); $bmp.Dispose(); $ms.Dispose()
      }
      default {
        $out.ok = $false
        $out.error = "Unknown worker command: $cmd"
      }
    }
    [Console]::Out.WriteLine(($out | ConvertTo-Json -Compress))
    [Console]::Out.Flush()
  } catch {
    $errOut = @{ id = $reqId; ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
    [Console]::Out.WriteLine($errOut)
    [Console]::Out.Flush()
  }
}
`

interface PendingCall {
  resolve: (data: Record<string, unknown>) => void
  reject: (err: Error) => void
  timer: NodeJS.Timeout
}

class WinAutomationWorker {
  private proc: ChildProcessWithoutNullStreams | null = null
  private readyPromise: Promise<void> | null = null
  private pending = new Map<string, PendingCall>()
  private buffer = ''
  private seq = 0

  private ensureStarted(): Promise<void> {
    if (this.proc && !this.proc.killed && this.readyPromise) {
      return this.readyPromise
    }

    this.readyPromise = new Promise<void>((resolveReady, rejectReady) => {
      // Write worker script to a temp .ps1 file instead of -EncodedCommand so Windows NEVER hits ENAMETOOLONG!
      const scriptPath = join(tmpdir(), 'doit-win-worker.ps1')
      writeFileSync(scriptPath, WORKER_SCRIPT, 'utf8')
      const proc = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
      )
      this.proc = proc
      let ready = false

      const onData = (chunk: Buffer) => {
        this.buffer += chunk.toString('utf8')
        let nl = this.buffer.indexOf('\n')
        while (nl >= 0) {
          const raw = this.buffer.slice(0, nl).trim()
          this.buffer = this.buffer.slice(nl + 1)
          nl = this.buffer.indexOf('\n')
          if (!raw || !raw.startsWith('{')) continue
          try {
            const msg = JSON.parse(raw) as Record<string, unknown>
            if (msg.ready && !ready) {
              ready = true
              resolveReady()
              continue
            }
            const id = String(msg.id || '')
            const pending = this.pending.get(id)
            if (pending) {
              this.pending.delete(id)
              clearTimeout(pending.timer)
              pending.resolve(msg)
            }
          } catch {
            // ignore non-JSON diagnostic lines
          }
        }
      }

      proc.stdout.on('data', onData)
      proc.on('exit', () => {
        this.proc = null
        this.readyPromise = null
        for (const p of this.pending.values()) {
          clearTimeout(p.timer)
          p.reject(new Error('WinAutomationWorker exited'))
        }
        this.pending.clear()
        if (!ready) rejectReady(new Error('WinAutomationWorker failed to start'))
      })
      proc.on('error', (err) => {
        if (!ready) rejectReady(err)
      })
    })

    return this.readyPromise
  }

  async warmup(): Promise<void> {
    await this.ensureStarted()
  }

  async call(cmd: string, payload: Record<string, unknown> = {}, timeoutMs = 10_000): Promise<Record<string, unknown>> {
    await this.ensureStarted()
    const id = String(++this.seq)
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`Worker command "${cmd}" timed out`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.proc!.stdin.write(`${JSON.stringify({ id, cmd, ...payload })}\n`)
      } catch (err) {
        this.pending.delete(id)
        clearTimeout(timer)
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    })
  }

  shutdown(): void {
    try {
      this.proc?.kill()
    } catch {
      // ignore
    }
    this.proc = null
    this.readyPromise = null
  }
}

const worker = new WinAutomationWorker()

export function warmupWinWorker(): Promise<void> {
  return worker.warmup().catch(() => {})
}

export function shutdownWinWorker(): void {
  worker.shutdown()
}

function escapeSendKeys(text: string): string {
  return text.replace(/([+^%~(){}[\]])/g, '{$1}')
}

/**
 * Normalize human-readable hotkey names (e.g. "Ctrl+L", "Enter", "CTRL+SHIFT+T")
 * into Windows Forms SendKeys syntax (e.g. "^l", "{ENTER}", "^+t").
 */
export function normalizeHotkey(keys: string): string {
  const raw = keys.trim()
  if (!raw) return ''
  // Already in SendKeys syntax like ^l, {ENTER}, %{TAB}
  if (/^[\^+%]/.test(raw) || /^\{[A-Z0-9_]+\}$/i.test(raw)) {
    return raw
  }
  const upper = raw.toUpperCase()
  const specials: Record<string, string> = {
    ENTER: '{ENTER}',
    RETURN: '{ENTER}',
    TAB: '{TAB}',
    ESC: '{ESC}',
    ESCAPE: '{ESC}',
    BACKSPACE: '{BACKSPACE}',
    BS: '{BACKSPACE}',
    DELETE: '{DELETE}',
    DEL: '{DELETE}',
    UP: '{UP}',
    DOWN: '{DOWN}',
    LEFT: '{LEFT}',
    RIGHT: '{RIGHT}',
    HOME: '{HOME}',
    END: '{END}',
    PGUP: '{PGUP}',
    PGDN: '{PGDN}',
    SPACE: ' '
  }
  if (specials[upper]) return specials[upper]

  if (raw.includes('+')) {
    const parts = raw.split('+').map((p) => p.trim()).filter(Boolean)
    let mods = ''
    let main = parts.pop() || ''
    for (const p of parts) {
      const pm = p.toUpperCase()
      if (pm === 'CTRL' || pm === 'CONTROL') mods += '^'
      else if (pm === 'ALT') mods += '%'
      else if (pm === 'SHIFT') mods += '+'
    }
    const mainUpper = main.toUpperCase()
    const mainKey = specials[mainUpper] || (main.length === 1 ? main.toLowerCase() : `{${mainUpper}}`)
    return `${mods}${mainKey}`
  }

  return raw
}

/**
 * Split text that accidentally embeds SendKeys tokens like "{ENTER}", "{TAB}",
 * or raw newlines so literal text is typed and control keys are actually pressed.
 */
export function splitTextAndControlKeys(text: string): Array<{ kind: 'text' | 'key'; value: string }> {
  const segments: Array<{ kind: 'text' | 'key'; value: string }> = []
  const re = /(\{ENTER\}|\{RETURN\}|\{TAB\}|\{ESC\}|\{ESCAPE\}|\{BACKSPACE\}|\r\n|\n|\r)/gi
  let lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', value: text.slice(lastIndex, match.index) })
    }
    const tok = match[0]
    if (tok === '\r\n' || tok === '\n' || tok === '\r') {
      segments.push({ kind: 'key', value: '{ENTER}' })
    } else {
      segments.push({ kind: 'key', value: normalizeHotkey(tok) })
    }
    lastIndex = re.lastIndex
  }
  if (lastIndex < text.length) {
    segments.push({ kind: 'text', value: text.slice(lastIndex) })
  }
  return segments
}

function speedToSteps(speed: CursorSpeed): { steps: number; delayMs: number } {
  if (speed === 'slow') return { steps: 16, delayMs: 12 }
  if (speed === 'fast') return { steps: 6, delayMs: 5 }
  return { steps: 10, delayMs: 8 }
}

export async function getCursorPos(): Promise<{ ok: boolean; x: number; y: number }> {
  try {
    const res = await worker.call('cursor_pos', {}, 2500)
    return {
      ok: Boolean(res.ok),
      x: Number(res.x || 0),
      y: Number(res.y || 0)
    }
  } catch {
    return { ok: false, x: 0, y: 0 }
  }
}

/**
 * Physically strip Windows 11 WS_CAPTION / WS_THICKFRAME / DWM border & caption bar
 * from a transparent Electron overlay HWND so DWM never paints a white bar on blur.
 */
export async function stripWindowChromeWin32(hwnd: number): Promise<void> {
  if (process.platform !== 'win32' || !hwnd) return
  try {
    await worker.call('strip_frame', { hwnd }, 3000)
  } catch {
    // ignore
  }
}

export async function getForegroundWindow(): Promise<ForegroundWindowInfo> {
  try {
    const res = await worker.call('fg', {}, 4000)
    return {
      ok: Boolean(res.ok),
      hwnd: Number(res.hwnd || 0),
      processName: String(res.processName || ''),
      title: String(res.title || '')
    }
  } catch {
    return { ok: false, hwnd: 0, title: '', processName: '' }
  }
}

export async function focusProcessWindow(processName: string): Promise<boolean> {
  try {
    const target = processName.replace(/\.exe$/i, '')
    const res = await worker.call('focus', { target }, 3000)
    return Boolean(res.focused)
  } catch {
    return false
  }
}

/**
 * Fast polling focus wait — resolves immediately when the window appears
 * instead of blindly sleeping 1100ms.
 */
export async function waitForProcessWindow(processName: string, timeoutMs = 1500): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await focusProcessWindow(processName)) return true
    await new Promise((r) => setTimeout(r, 35))
  }
  return false
}

export async function releaseAllHeldInputs(): Promise<WinActionResult> {
  mouseButtonHeld = false
  try {
    const res = await worker.call('release', {}, 3000)
    return {
      ok: Boolean(res.ok),
      action: 'release_inputs',
      summary: 'Released all held mouse buttons and modifier keys.',
      error: res.error ? String(res.error) : undefined
    }
  } catch (err) {
    return {
      ok: false,
      action: 'release_inputs',
      summary: 'Failed to release held inputs.',
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export async function openWindowsStartMenu(): Promise<WinActionResult> {
  try {
    const res = await worker.call('start_menu', {}, 4000)
    return {
      ok: Boolean(res.ok),
      action: 'open_start_menu',
      summary: String(res.summary || 'Opened Windows Start menu.')
    }
  } catch (err) {
    return {
      ok: false,
      action: 'open_start_menu',
      summary: 'Failed to open Start menu.',
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export async function openAllowedApp(appName: string): Promise<WinActionResult> {
  const key = appName.trim().toLowerCase()
  const target = APP_ALLOWLIST[key]
  if (!target) {
    return {
      ok: false,
      action: 'open_app',
      summary: `App "${appName}" is not in the allowlist.`,
      error: 'APP_NOT_ALLOWLISTED'
    }
  }
  try {
    const res = await worker.call('open_app', { target, label: appName }, 5000)
    return {
      ok: Boolean(res.ok),
      action: 'open_app',
      summary: String(res.summary || `Opened ${appName}.`)
    }
  } catch (err) {
    return {
      ok: false,
      action: 'open_app',
      summary: `Could not open ${appName}.`,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export async function openUrlInBrowser(url: string): Promise<WinActionResult> {
  const clean = url.trim()
  if (!/^https?:\/\//i.test(clean)) {
    return { ok: false, action: 'open_url', summary: 'Only http/https URLs are permitted.' }
  }
  try {
    const res = await worker.call('open_url', { url: clean }, 5000)
    return { ok: Boolean(res.ok), action: 'open_url', summary: String(res.summary || `Opened ${clean}`) }
  } catch (err) {
    return {
      ok: false,
      action: 'open_url',
      summary: `Failed to open ${clean}`,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export async function typeTextIntoActiveWindow(text: string): Promise<WinActionResult> {
  if (!text) return { ok: false, action: 'type_text', summary: 'Empty text.' }
  try {
    const segments = splitTextAndControlKeys(text.slice(0, 2000))
    let title = ''
    let pressedKeys = 0
    for (const seg of segments) {
      if (seg.kind === 'text') {
        // Use ~18ms instant clipboard paste for any multi-char or Unicode/Hindi text so writing prompts/Notepad feels 0-latency!
        const needsPaste = seg.value.length >= 4 || /[^\x20-\x7E]/.test(seg.value)
        const res = needsPaste
          ? await worker.call('paste_text', { text: seg.value }, 6000)
          : await worker.call('type', { keys: escapeSendKeys(seg.value) }, 6000)
        if (!res.ok) {
          return { ok: false, action: 'type_text', summary: 'Failed to type text.', error: String(res.error || '') }
        }
        title = String(res.title || title)
      } else {
        const res = await worker.call('hotkey', { keys: seg.value }, 4000)
        if (!res.ok) {
          return { ok: false, action: 'type_text', summary: `Failed to press ${seg.value}.`, error: String(res.error || '') }
        }
        pressedKeys += 1
      }
    }
    return {
      ok: true,
      action: 'type_text',
      summary: `Typed ${text.length} char(s)${pressedKeys > 0 ? ` + ${pressedKeys} key(s)` : ''} into "${title || 'active window'}".`,
      data: { windowTitle: title }
    }
  } catch (err) {
    return {
      ok: false,
      action: 'type_text',
      summary: 'Failed to type text.',
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export async function rightClickAtScreenPosition(
  x: number,
  y: number,
  speed: CursorSpeed = 'fast'
): Promise<WinActionResult> {
  const { steps, delayMs } = speedToSteps(speed)
  try {
    const res = await worker.call('right_click', { x: Math.round(x), y: Math.round(y), steps, delayMs }, 5000)
    return { ok: Boolean(res.ok), action: 'right_click_at', summary: `Right-clicked at (${Math.round(x)}, ${Math.round(y)}).` }
  } catch (err) {
    return {
      ok: false,
      action: 'right_click_at',
      summary: 'Right-click failed.',
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export async function pressHotkey(keys: string): Promise<WinActionResult> {
  try {
    const normalized = normalizeHotkey(keys)
    const res = await worker.call('hotkey', { keys: normalized }, 4000)
    return { ok: Boolean(res.ok), action: 'press_key', summary: `Pressed hotkey ${normalized}.` }
  } catch (err) {
    return {
      ok: false,
      action: 'press_key',
      summary: `Failed to press ${keys}.`,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export async function clickAtScreenPosition(
  x: number,
  y: number,
  speed: CursorSpeed = 'fast'
): Promise<WinActionResult> {
  const { steps, delayMs } = speedToSteps(speed)
  try {
    const res = await worker.call('click', { x: Math.round(x), y: Math.round(y), steps, delayMs }, 5000)
    return { ok: Boolean(res.ok), action: 'click_at', summary: `Clicked at (${Math.round(x)}, ${Math.round(y)}).` }
  } catch (err) {
    return {
      ok: false,
      action: 'click_at',
      summary: 'Click failed.',
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export async function dragOnScreen(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  speed: CursorSpeed = 'fast'
): Promise<WinActionResult> {
  const { steps, delayMs } = speedToSteps(speed)
  mouseButtonHeld = true
  try {
    const res = await worker.call(
      'drag',
      { fx: Math.round(fromX), fy: Math.round(fromY), tx: Math.round(toX), ty: Math.round(toY), steps, delayMs },
      6000
    )
    return {
      ok: Boolean(res.ok),
      action: 'drag',
      summary: `Dragged (${Math.round(fromX)},${Math.round(fromY)}) → (${Math.round(toX)},${Math.round(toY)}).`
    }
  } catch (err) {
    await releaseAllHeldInputs()
    return {
      ok: false,
      action: 'drag',
      summary: 'Drag failed; released mouse button.',
      error: err instanceof Error ? err.message : String(err)
    }
  } finally {
    mouseButtonHeld = false
  }
}

export async function scrollWheel(deltaY: number): Promise<WinActionResult> {
  try {
    const delta = Math.max(-1200, Math.min(1200, Math.round(deltaY)))
    const res = await worker.call('scroll', { delta }, 3000)
    return { ok: Boolean(res.ok), action: 'scroll', summary: `Scrolled wheel delta ${delta}.` }
  } catch (err) {
    return {
      ok: false,
      action: 'scroll',
      summary: 'Scroll failed.',
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export function isMouseHeld(): boolean {
  return mouseButtonHeld
}

export async function captureScreenBase64Png(
  bounds?: {
    x: number
    y: number
    width: number
    height: number
  },
  options?: { format?: 'png' | 'jpeg'; maxWidth?: number }
): Promise<{
  ok: boolean
  x: number
  y: number
  width: number
  height: number
  mimeType: 'image/png' | 'image/jpeg'
  base64Png?: string
  error?: string
}> {
  try {
    const payload = {
      ...(bounds
        ? { hasBounds: true, x: Math.round(bounds.x), y: Math.round(bounds.y), w: Math.round(bounds.width), h: Math.round(bounds.height) }
        : { hasBounds: false }),
      format: options?.format || 'png',
      maxWidth: options?.maxWidth || 0
    }
    const res = await worker.call('capture', payload, 10_000)
    if (!res.ok) {
      return { ok: false, x: 0, y: 0, width: 0, height: 0, mimeType: 'image/png', error: String(res.error || 'Capture failed') }
    }
    return {
      ok: true,
      x: Number(res.x || 0),
      y: Number(res.y || 0),
      width: Number(res.width || 0),
      height: Number(res.height || 0),
      mimeType: res.mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png',
      base64Png: String(res.base64Png || '')
    }
  } catch (err) {
    return {
      ok: false,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      mimeType: 'image/png',
      error: err instanceof Error ? err.message : String(err)
    }
  }
}
