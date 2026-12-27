// Ultra-low-latency Windows 11 desktop automation & screen observation engine for DOIT.
// Uses a single persistent, pre-compiled warm PowerShell Win32 worker over stdin/stdout JSON lines
// instead of cold-spawning powershell.exe + Add-Type on every action (~15x-40x faster).

import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { existsSync, writeFileSync } from 'fs'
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

const NON_APP_TARGETS =
  /^(it|that|this|them|those|the|a|an|new tab|tab|file|folder|window|menu|start menu|youtube|gmail|google|github|linkedin|maps|drive|mail|email|browser|page|screen|listening|recording|working)$/i

const UI_TARGET_PATTERN =
  /\b(video|result|link|item|email|mail|message|button|tab|form|page|screen|post|reel|song|track)\b/i

/**
 * Pull the app/place name out of a launch request, including apps that are not
 * in the common alias list: "open Cursor", "launch Zoom please", "steam kholo".
 */
export function extractRequestedAppName(text: string): string | null {
  const cleaned = text.trim().replace(/[?!.]+$/g, '').trim()
  const en = cleaned.match(
    /\b(?:open|launch|start|run|switch\s+to|bring\s+up|focus)\s+(?:up\s+)?(?:my\s+|the\s+)?(.+)$/i
  )
  const hi = cleaned.match(/^(?:hey[,\s]+|please\s+)?(.+?)\s+(?:kholo|khol\s+do|chalu\s+karo|on\s+karo)$/i)
  let name = String(en?.[1] || hi?.[1] || '')
    .replace(/\b(?:please|for me|now|quickly|fast)\b/gi, ' ')
    .split(/\b(?:and|then)\b/i)[0]
    .replace(/^(?:the|my)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!name || name.length < 2 || name.length > 60) return null
  if (NON_APP_TARGETS.test(name) || UI_TARGET_PATTERN.test(name)) return null
  if (/^https?:\/\//i.test(name) || /[\\/]/.test(name)) return null
  if (name.split(/\s+/).length > 6) return null
  return name.toLowerCase()
}

const KNOWN_FOLDER_KEYS: Record<string, string> = {
  downloads: 'Downloads',
  download: 'Downloads',
  documents: 'Documents',
  document: 'Documents',
  desktop: 'Desktop',
  pictures: 'Pictures',
  photos: 'Pictures',
  music: 'Music',
  videos: 'Videos',
  video: 'Videos'
}

/** Resolve "open Downloads", a typed path, or a few shell folders. */
export function resolveWindowsPathRequest(text: string): string | null {
  const cleaned = text.trim().replace(/[?!.]+$/g, '').trim()
  const pathMatch = cleaned.match(/([a-zA-Z]:\\[^\n"]+|\\\\[^\n"]+)/)
  if (pathMatch) return pathMatch[1].trim()

  const folderMatch = cleaned.match(
    /\b(?:open|launch|show|go\s+to)\s+(?:up\s+)?(?:my\s+|the\s+)?(downloads?|documents?|desktop|pictures|photos|music|videos?)(?:\s+folder)?\b/i
  )
  if (folderMatch) {
    const key = folderMatch[1].toLowerCase()
    const folder = KNOWN_FOLDER_KEYS[key]
    const home = process.env.USERPROFILE || process.env.HOME || ''
    if (folder && home) return `${home}\\${folder}`
  }

  if (/\b(?:open|show)\s+(?:the\s+)?recycle\s+bin\b/i.test(cleaned)) {
    return 'shell:RecycleBinFolder'
  }
  return null
}

/**
 * Find an explicitly requested Windows app next to a launch verb
 * (e.g. "open my Chrome", "launch vs code", "mera chrome khol do") without false-matching
 * generic nouns like "calendar" or "code" in unrelated sentences.
 * Falls back to any named installed app so DOIT is not limited to the alias list.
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
  return extractRequestedAppName(text)
}

let mouseButtonHeld = false

const SCREEN_CAPTURE_SCRIPT = `
$pmPattern = '(?i)(1password|bitwarden|keepass|dashlane|lastpass|nordpass|proton\\s*pass|enpass|roboform|windows\\s+security)'
function Test-ProtectedWindows {
  foreach ($pr in (Get-Process -ErrorAction Stop)) {
    if (($pr.ProcessName -match $pmPattern) -or ($pr.MainWindowTitle -match $pmPattern)) {
      return $true
    }
  }
  return $false
}

function Invoke-DoitCapture($req, $out, [bool]$fallback) {
  if ($fallback) { Add-Type -AssemblyName System.Windows.Forms, System.Drawing }
  if ($req.hasBounds) {
    $bounds = New-Object System.Drawing.Rectangle([int]$req.x, [int]$req.y, [int]$req.w, [int]$req.h)
  } else {
    $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  }
  # Refuse fallback capture if window-level blackout is unavailable and a protected app is present.
  if ($fallback -and (Test-ProtectedWindows)) {
    throw 'Close password managers and Windows Security before capturing in fallback mode.'
  }
  $bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
  if ($fallback) {
    if (Test-ProtectedWindows) {
      $g.Dispose(); $bmp.Dispose()
      throw 'Close password managers and Windows Security before capturing in fallback mode.'
    }
  } else {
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
            }
          }
        }
        return $true
      }
      [DoitNative]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null
    }
  }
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
`

const WORKER_SCRIPT = `
${SCREEN_CAPTURE_SCRIPT}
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
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);
  [DllImport("dwmapi.dll")] public static extern int DwmExtendFrameIntoClientArea(IntPtr hwnd, ref DOIT_MARGINS margins);
  public static IntPtr FindWindowByTitleContains(string needle) {
    IntPtr found = IntPtr.Zero;
    if (string.IsNullOrEmpty(needle)) return found;
    string want = needle.ToLowerInvariant();
    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      StringBuilder sb = new StringBuilder(256);
      GetWindowText(hWnd, sb, 256);
      string title = sb.ToString();
      if (!string.IsNullOrEmpty(title) && title.ToLowerInvariant().Contains(want)) {
        found = hWnd;
        return false;
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
$ws = $null
try { $ws = New-Object -ComObject WScript.Shell } catch { $ws = $null }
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

function Resolve-DoitExe([string]$exeName, [string[]]$extraCandidates) {
  $keys = @(
    "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$exeName",
    "HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$exeName",
    "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\$exeName"
  )
  foreach ($key in $keys) {
    try {
      $item = Get-ItemProperty -Path $key -ErrorAction Stop
      $val = [string]$item.'(default)'
      if (-not $val) { $val = [string]$item.PSObject.Properties['(default)'].Value }
      if ($val) {
        $val = $val.Trim().Trim('"')
        if (Test-Path -LiteralPath $val) { return $val }
      }
    } catch {}
  }
  foreach ($c in $extraCandidates) {
    if ($c -and (Test-Path -LiteralPath $c)) { return $c }
  }
  try {
    $cmd = Get-Command $exeName -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd -and $cmd.Source -and (Test-Path -LiteralPath $cmd.Source)) { return [string]$cmd.Source }
  } catch {}
  return $null
}

function Resolve-DoitBrowser([string]$prefer) {
  $pf = [Environment]::GetFolderPath('ProgramFiles')
  $pf86 = [Environment]::GetFolderPath('ProgramFilesX86')
  $localApp = [Environment]::GetFolderPath('LocalApplicationData')
  $chrome = Resolve-DoitExe 'chrome.exe' @(
    (Join-Path $pf 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $pf86 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $localApp 'Google\Chrome\Application\chrome.exe')
  )
  $edge = Resolve-DoitExe 'msedge.exe' @(
    (Join-Path $pf86 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $pf 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $localApp 'Microsoft\Edge\Application\msedge.exe')
  )
  if ($prefer -eq 'msedge' -and $edge) { return @{ path = $edge; proc = 'msedge' } }
  if ($prefer -ne 'msedge' -and $chrome) { return @{ path = $chrome; proc = 'chrome' } }
  if ($edge) { return @{ path = $edge; proc = 'msedge' } }
  if ($chrome) { return @{ path = $chrome; proc = 'chrome' } }
  return $null
}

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
        $out.focused = $false
        if ($ws) { $out.focused = [bool]$ws.AppActivate([string]$req.target) }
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
          $procs = @(Get-Process -Name $pName -ErrorAction SilentlyContinue)
          if ($procs.Count -eq 0) { return $false }
          $hwnd = [IntPtr]::Zero
          foreach ($p in $procs) {
            if ($p.MainWindowHandle -ne [IntPtr]::Zero) { $hwnd = $p.MainWindowHandle; break }
          }
          if ($hwnd -eq [IntPtr]::Zero) {
            $script:doitTargetPids = @($procs | ForEach-Object { $_.Id })
            $script:doitFoundHwnd = [IntPtr]::Zero
            $cb = [DoitNative+EnumWindowsProc]{
              param($hWnd, $lp)
              $pidOut = 0
              [DoitNative]::GetWindowThreadProcessId($hWnd, [ref]$pidOut) | Out-Null
              if ($script:doitTargetPids -contains [int]$pidOut) {
                if ([DoitNative]::IsWindowVisible($hWnd) -or [DoitNative]::IsIconic($hWnd)) {
                  $sb = New-Object System.Text.StringBuilder 256
                  [DoitNative]::GetWindowText($hWnd, $sb, 256) | Out-Null
                  if ($sb.Length -gt 0 -or [DoitNative]::IsIconic($hWnd)) {
                    $script:doitFoundHwnd = $hWnd
                    return $false
                  }
                }
              }
              return $true
            }
            try { [DoitNative]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null } catch {}
            $hwnd = $script:doitFoundHwnd
          }
          if ($hwnd -eq [IntPtr]::Zero) { return $false }
          if ([DoitNative]::IsIconic($hwnd)) { [DoitNative]::ShowWindow($hwnd, 9) | Out-Null }
          else { [DoitNative]::ShowWindow($hwnd, 5) | Out-Null }
          [DoitNative]::BringWindowToTop($hwnd) | Out-Null
          [DoitNative]::SetForegroundWindow($hwnd) | Out-Null
          if ($ws) { $ws.AppActivate($pName) | Out-Null }
          return $true
        }

        # If the app is already running (even minimized), restore and bring it forward instead of launching a second copy.
        $alreadyFocused = $false
        if ($procGuess -and $procGuess -notmatch '^ms-') {
          $alreadyFocused = & $focusByProc $procGuess
        }

        if (-not $alreadyFocused) {
          $resolved = $target
          $pf = [Environment]::GetFolderPath('ProgramFiles')
          $pf86 = [Environment]::GetFolderPath('ProgramFilesX86')
          $localApp = [Environment]::GetFolderPath('LocalApplicationData')
          if ($target -eq 'chrome' -or $target -eq 'msedge') {
            $browser = Resolve-DoitBrowser $target
            if ($browser) {
              $resolved = [string]$browser.path
              $procGuess = [string]$browser.proc
            }
          } elseif ($target -eq 'brave') {
            $found = Resolve-DoitExe 'brave.exe' @(
              (Join-Path $pf 'BraveSoftware\Brave-Browser\Application\brave.exe'),
              (Join-Path $localApp 'BraveSoftware\Brave-Browser\Application\brave.exe')
            )
            if ($found) { $resolved = $found }
          } elseif ($target -eq 'firefox') {
            $found = Resolve-DoitExe 'firefox.exe' @(
              (Join-Path $pf 'Mozilla Firefox\firefox.exe'),
              (Join-Path $pf86 'Mozilla Firefox\firefox.exe')
            )
            if ($found) { $resolved = $found }
          }
          $launched = $false
          try {
            Start-Process -FilePath $resolved
            $launched = $true
          } catch {}
          # Wait for first paint. Slow PCs and first-run browser dialogs need more than 2 seconds.
          for ($w = 0; $w -lt 30; $w++) {
            Start-Sleep -Milliseconds 150
            if (& $focusByProc $procGuess) { $alreadyFocused = $true; break }
          }
          if (-not $alreadyFocused -and $launched) {
            $alive = @(Get-Process -Name $procGuess -ErrorAction SilentlyContinue)
            if ($alive.Count -gt 0) { $alreadyFocused = $true }
          }
        }
        if ($alreadyFocused) {
          $out.summary = "Opened $($req.label)."
        } else {
          $out.ok = $false
          $out.summary = "Could not bring $($req.label) to the front."
        }
      }
      'open_path' {
        $p = [string]$req.path
        if (-not $p) {
          $out.ok = $false
          $out.summary = 'No path given.'
        } elseif ($p -like 'shell:*') {
          Start-Process explorer.exe $p
          $out.summary = "Opened $($req.label)."
        } elseif (-not (Test-Path -LiteralPath $p)) {
          $out.ok = $false
          $out.summary = "Could not find $p."
        } else {
          Start-Process -FilePath $p
          $out.summary = "Opened $($req.label)."
        }
      }
      'open_any_app' {
        $query = [string]$req.query
        $label = [string]$req.label
        if (-not $label) { $label = $query }
        $qNorm = (($query.ToLower() -replace '[^a-z0-9]+', ' ').Trim())

        $focused = $false
        $hwnd = [DoitNative]::FindWindowByTitleContains($query)
        if ($hwnd -ne [IntPtr]::Zero) {
          if ([DoitNative]::IsIconic($hwnd)) { [void][DoitNative]::ShowWindow($hwnd, 9) }
          else { [void][DoitNative]::ShowWindow($hwnd, 5) }
          [void][DoitNative]::BringWindowToTop($hwnd)
          [void][DoitNative]::SetForegroundWindow($hwnd)
          $focused = [DoitNative]::IsWindowVisible($hwnd)
        }

        if ($focused) {
          $out.summary = "Opened $label."
        } else {
          if (-not $script:doitStartApps) {
            try { $script:doitStartApps = @(Get-StartApps) } catch { $script:doitStartApps = @() }
          }
          if (-not $script:doitStartLinks) {
            $roots = @(
              (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'),
              (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs')
            )
            $script:doitStartLinks = @()
            foreach ($root in $roots) {
              if ($root -and (Test-Path $root)) {
                $script:doitStartLinks += @(Get-ChildItem -Path $root -Recurse -Filter *.lnk -ErrorAction SilentlyContinue)
              }
            }
          }

          $bestScore = 0
          $bestKind = ''
          $bestTarget = ''
          $bestName = ''
          foreach ($app in $script:doitStartApps) {
            $cNorm = (([string]$app.Name).ToLower() -replace '[^a-z0-9]+', ' ').Trim()
            $score = 0
            if ($cNorm -and $qNorm) {
              if ($cNorm -eq $qNorm) { $score = 100 }
              elseif ($cNorm.StartsWith($qNorm)) { $score = 92 }
              elseif ($cNorm.Contains($qNorm)) { $score = 74 }
            }
            if ($score -gt $bestScore) {
              $bestScore = $score
              $bestKind = 'startapp'
              $bestTarget = [string]$app.AppID
              $bestName = [string]$app.Name
            }
          }
          foreach ($lnk in $script:doitStartLinks) {
            $lnkName = [IO.Path]::GetFileNameWithoutExtension($lnk.Name)
            $cNorm = (($lnkName.ToLower() -replace '[^a-z0-9]+', ' ').Trim())
            $score = 0
            if ($cNorm -and $qNorm) {
              if ($cNorm -eq $qNorm) { $score = 100 }
              elseif ($cNorm.StartsWith($qNorm)) { $score = 92 }
              elseif ($cNorm.Contains($qNorm)) { $score = 74 }
            }
            if ($score -gt $bestScore) {
              $bestScore = $score
              $bestKind = 'lnk'
              $bestTarget = [string]$lnk.FullName
              $bestName = $lnkName
            }
          }
          try {
            $cmd = Get-Command $query -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($cmd -and $cmd.Source -and 80 -gt $bestScore) {
              $bestScore = 80
              $bestKind = 'exe'
              $bestTarget = [string]$cmd.Source
              $bestName = $query
            }
          } catch {}
          if ($bestScore -lt 74) {
            try {
              $charmap = Join-Path $env:SystemRoot 'System32\charmap.exe'
              if ($qNorm -eq 'character map' -and (Test-Path $charmap)) {
                $bestScore = 100
                $bestKind = 'exe'
                $bestTarget = $charmap
                $bestName = 'Character Map'
              }
            } catch {}
          }

          $launched = $false
          if ($bestScore -ge 74 -and $bestTarget) {
            try {
              if ($bestKind -eq 'startapp') {
                Start-Process "shell:AppsFolder\$bestTarget" -WindowStyle Normal
              } else {
                Start-Process -FilePath $bestTarget -WindowStyle Normal
              }
              $launched = $true
            } catch {
              $launched = $false
            }
          }

          if (-not $launched) {
            # Last resort: Windows Search can open any installed app, setting, or file the user names.
            [System.Windows.Forms.SendKeys]::SendWait('^{ESC}')
            Start-Sleep -Milliseconds 280
            $escaped = ($query -replace '([+\^%~(){}\[\]])', '{$1}')
            [System.Windows.Forms.SendKeys]::SendWait($escaped)
            Start-Sleep -Milliseconds 550
            [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
            $launched = $true
            $bestName = $query
          }

          $focused = $false
          for ($w = 0; $w -lt 20; $w++) {
            Start-Sleep -Milliseconds 150
            $hwnd = [DoitNative]::FindWindowByTitleContains($bestName)
            if ($hwnd -eq [IntPtr]::Zero) { $hwnd = [DoitNative]::FindWindowByTitleContains($query) }
            if ($hwnd -ne [IntPtr]::Zero) {
              if ([DoitNative]::IsIconic($hwnd)) { [void][DoitNative]::ShowWindow($hwnd, 9) }
              else { [void][DoitNative]::ShowWindow($hwnd, 5) }
              [void][DoitNative]::BringWindowToTop($hwnd)
              [void][DoitNative]::SetForegroundWindow($hwnd)
              if ([DoitNative]::IsWindowVisible($hwnd)) { $focused = $true; break }
            }
          }
          if ($focused) {
            $out.summary = "Opened $label."
          } else {
            $out.ok = $false
            $out.summary = "Could not open $label."
          }
        }
      }
      'open_url' {
        $url = [string]$req.url
        $opened = $false
        $browser = Resolve-DoitBrowser 'chrome'
        if ($browser) {
          try {
            Start-Process -FilePath ([string]$browser.path) -ArgumentList $url
            $opened = $true
          } catch {}
        }
        if (-not $opened) {
          try {
            Start-Process $url
            $opened = $true
          } catch {}
        }
        if ($opened) {
          $out.summary = "Opened $url"
        } else {
          $out.ok = $false
          $out.summary = 'Could not open the link.'
          $out.error = 'No browser could open that link.'
        }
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
        }
        # Always clear DWM caption/border. Style can already be WS_POPUP while
        # Windows still paints the inactive min/max/close strip on a light desktop.
        $none = -2
        [DoitNative]::DwmSetWindowAttribute($hwnd, 34, [ref]$none, 4) | Out-Null
        [DoitNative]::DwmSetWindowAttribute($hwnd, 35, [ref]$none, 4) | Out-Null
        $noRound = 1
        [DoitNative]::DwmSetWindowAttribute($hwnd, 33, [ref]$noRound, 4) | Out-Null
        [DoitNative]::SetWindowPos($hwnd, [IntPtr]::Zero, 0, 0, 0, 0, 0x0037) | Out-Null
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
        Invoke-DoitCapture $req $out $false
      }
      'win_window' {
        $h = [DoitNative]::GetForegroundWindow()
        $action = [string]$req.action
        $screen = [System.Windows.Forms.Screen]::FromHandle($h)
        $wa = $screen.WorkingArea
        if ($action -eq 'left') {
          [void][DoitNative]::ShowWindow($h, 9)
          [void][DoitNative]::SetWindowPos($h, [IntPtr]::Zero, $wa.X, $wa.Y, [int]($wa.Width / 2), $wa.Height, 0x0040)
        } elseif ($action -eq 'right') {
          [void][DoitNative]::ShowWindow($h, 9)
          [void][DoitNative]::SetWindowPos($h, [IntPtr]::Zero, $wa.X + [int]($wa.Width / 2), $wa.Y, [int]($wa.Width / 2), $wa.Height, 0x0040)
        } elseif ($action -eq 'max') {
          [void][DoitNative]::ShowWindow($h, 3)
        } elseif ($action -eq 'min') {
          [void][DoitNative]::ShowWindow($h, 6)
        } elseif ($action -eq 'restore') {
          [void][DoitNative]::ShowWindow($h, 9)
        } elseif ($action -eq 'close') {
          [void][DoitNative]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
        } elseif ($action -eq 'minimize_others') {
          $keep = $h
          $cb = [DoitNative+EnumWindowsProc]{
            param($hWnd, $lp)
            if ($hWnd -ne $keep -and [DoitNative]::IsWindowVisible($hWnd) -and -not [DoitNative]::IsIconic($hWnd)) {
              $sb = New-Object System.Text.StringBuilder 256
              [DoitNative]::GetWindowText($hWnd, $sb, 256) | Out-Null
              if ($sb.Length -gt 0) { [void][DoitNative]::ShowWindow($hWnd, 6) }
            }
            return $true
          }
          [void][DoitNative]::EnumWindows($cb, [IntPtr]::Zero)
        } elseif ($action -eq 'rect') {
          $rc = New-Object DOIT_RECT
          if ([DoitNative]::GetWindowRect($h, [ref]$rc)) {
            $out.x = $rc.Left
            $out.y = $rc.Top
            $out.width = [Math]::Max(1, $rc.Right - $rc.Left)
            $out.height = [Math]::Max(1, $rc.Bottom - $rc.Top)
          } else {
            $out.ok = $false
            $out.error = 'Could not read the window bounds.'
          }
        } else {
          $out.ok = $false
          $out.error = "Unknown window action: $action"
        }
        $sbTitle = New-Object System.Text.StringBuilder 256
        [DoitNative]::GetWindowText($h, $sbTitle, 256) | Out-Null
        $out.title = $sbTitle.ToString()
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

const MINIMAL_WORKER_SCRIPT = `
${SCREEN_CAPTURE_SCRIPT}
$ErrorActionPreference = 'Stop'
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
    if ($cmd -eq 'open_app' -or $cmd -eq 'open_any_app') {
      $target = [string]$req.target
      if (-not $target) { $target = [string]$req.query }
      if (-not $target) { $target = [string]$req.label }
      Start-Process $target
      $out.summary = "Opened $($req.label)."
    } elseif ($cmd -eq 'open_url') {
      Start-Process ([string]$req.url)
      $out.summary = "Opened $($req.url)"
    } elseif ($cmd -eq 'open_path') {
      Start-Process ([string]$req.path)
      $out.summary = "Opened $($req.label)."
    } elseif ($cmd -eq 'capture') {
      Invoke-DoitCapture $req $out $true
    } else {
      $out.ok = $false
      $out.error = "Worker is in fallback mode and cannot run $cmd"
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

function resolvePowerShellExe(): string {
  const root = process.env.SystemRoot || 'C:\\Windows'
  const candidates = [
    join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    join(root, 'SysWOW64', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  ]
  return candidates.find((candidate) => existsSync(candidate)) || 'powershell.exe'
}

interface PendingCall {
  resolve: (data: Record<string, unknown>) => void
  reject: (err: Error) => void
  timer: NodeJS.Timeout
}

class WindowsHelperBlockedError extends Error {
  constructor() {
    super('Windows security blocked the desktop helper. Browser searches and email drafts still work. Screen capture and desktop control need the helper.')
  }
}

function workerStartupError(stderr: string, timedOut = false): Error {
  if (/ScriptContainedMaliciousContent|malicious content|blocked by (?:your )?antivirus/i.test(stderr)) {
    return new WindowsHelperBlockedError()
  }
  const detail = stderr.trim().slice(0, 240)
  return new Error('Windows desktop helper failed to start' + (detail ? ': ' + detail : timedOut ? ': timed out' : '.'))
}

class WinAutomationWorker {
  private proc: ChildProcessWithoutNullStreams | null = null
  private readyPromise: Promise<void> | null = null
  private blockedError: WindowsHelperBlockedError | null = null
  private pending = new Map<string, PendingCall>()
  private buffer = ''
  private seq = 0

  private ensureStarted(): Promise<void> {
    if (this.blockedError) return Promise.reject(this.blockedError)
    if (this.readyPromise) return this.readyPromise

    this.readyPromise = this.startWorker(WORKER_SCRIPT, 'doit-win-worker.ps1').catch((error: Error) => {
      if (error instanceof WindowsHelperBlockedError) throw error
      console.warn('[DOIT Windows] Full helper did not start. Using fallback:', error.message)
      return this.startWorker(MINIMAL_WORKER_SCRIPT, 'doit-win-worker-fallback.ps1')
    }).catch((error: Error) => {
      if (error instanceof WindowsHelperBlockedError) this.blockedError = error
      this.readyPromise = null
      throw error
    })
    return this.readyPromise
  }

  private startWorker(script: string, fileName: string): Promise<void> {
    return new Promise<void>((resolveReady, rejectReady) => {
      // Write worker script to a temp .ps1 file instead of -EncodedCommand so Windows NEVER hits ENAMETOOLONG!
      const scriptPath = join(tmpdir(), fileName)
      writeFileSync(scriptPath, `\uFEFF${script}`, 'utf8')
      const proc = spawn(
        resolvePowerShellExe(),
        ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
      )
      this.proc = proc
      this.buffer = ''
      let ready = false
      let stderr = ''
      const readyTimer = setTimeout(() => {
        if (ready) return
        try {
          proc.kill()
        } catch {
          // ignore
        }
        rejectReady(workerStartupError(stderr, true))
      }, 15000)

      const onData = (chunk: Buffer) => {
        if (this.proc !== proc) return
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
              clearTimeout(readyTimer)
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
      proc.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8')
        if (stderr.length > 4000) stderr = stderr.slice(-4000)
      })
      proc.on('close', () => {
        clearTimeout(readyTimer)
        if (this.proc !== proc) return
        this.proc = null
        if (ready) this.readyPromise = null
        for (const p of this.pending.values()) {
          clearTimeout(p.timer)
          p.reject(new Error('WinAutomationWorker exited'))
        }
        this.pending.clear()
        if (!ready) {
          rejectReady(workerStartupError(stderr))
        }
      })
      proc.on('error', (err) => {
        clearTimeout(readyTimer)
        if (!ready) rejectReady(err)
      })
    })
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

export async function controlForegroundWindow(
  action: 'left' | 'right' | 'max' | 'min' | 'restore' | 'close' | 'minimize_others'
): Promise<WinActionResult> {
  try {
    const res = await worker.call('win_window', { action }, 4000)
    return {
      ok: Boolean(res.ok),
      action: `window_${action}`,
      summary: res.ok ? `Updated window "${String(res.title || 'active window')}".` : String(res.error || 'Window action failed.'),
      error: res.ok ? undefined : String(res.error || 'Window action failed.')
    }
  } catch (err) {
    return {
      ok: false,
      action: `window_${action}`,
      summary: 'Window action failed.',
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export async function getForegroundWindowRect(): Promise<{
  ok: boolean
  x: number
  y: number
  width: number
  height: number
  title: string
}> {
  try {
    const res = await worker.call('win_window', { action: 'rect' }, 3000)
    return {
      ok: Boolean(res.ok),
      x: Number(res.x || 0),
      y: Number(res.y || 0),
      width: Number(res.width || 0),
      height: Number(res.height || 0),
      title: String(res.title || '')
    }
  } catch {
    return { ok: false, x: 0, y: 0, width: 0, height: 0, title: '' }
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

export async function openWindowsPath(targetPath: string, label = targetPath): Promise<WinActionResult> {
  try {
    const res = await worker.call('open_path', { path: targetPath, label }, 6000)
    return {
      ok: Boolean(res.ok),
      action: 'open_path',
      summary: String(res.summary || `Opened ${label}.`),
      error: res.ok ? undefined : String(res.summary || 'Path open failed')
    }
  } catch (err) {
    return {
      ok: false,
      action: 'open_path',
      summary: `Could not open ${label}.`,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export function resolveBrowserExecutable(prefer: 'chrome' | 'msedge' = 'chrome'): { path: string; proc: string } | null {
  const local = process.env.LOCALAPPDATA || ''
  const pf = process.env.ProgramFiles || 'C:\\Program Files'
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
  const chrome = [
    join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(local, 'Google', 'Chrome', 'Application', 'chrome.exe')
  ]
  const edge = [
    join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
  ]
  const ordered = prefer === 'msedge' ? [...edge, ...chrome] : [...chrome, ...edge]
  for (const candidate of ordered) {
    if (candidate && existsSync(candidate)) {
      return { path: candidate, proc: /msedge\.exe$/i.test(candidate) ? 'msedge' : 'chrome' }
    }
  }
  return null
}

function launchDetached(file: string, args: string[] = []): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: true })
    child.once('error', () => resolve(false))
    child.once('spawn', () => {
      child.unref()
      resolve(true)
    })
  })
}

export async function openAllowedApp(appName: string): Promise<WinActionResult> {
  const key = appName.trim().toLowerCase()
  const alias = APP_ALLOWLIST[key]
  try {
    if (alias) {
      const aliased = await worker.call('open_app', { target: alias, label: appName }, 12000)
      if (aliased.ok) {
        return {
          ok: true,
          action: 'open_app',
          summary: String(aliased.summary || `Opened ${appName}.`)
        }
      }
    }
    const res = await worker.call('open_any_app', { query: appName, label: appName }, 15000)
    if (res.ok) {
      return {
        ok: true,
        action: 'open_app',
        summary: String(res.summary || `Opened ${appName}.`)
      }
    }
    if (alias === 'chrome' || alias === 'msedge' || key === 'browser' || key === 'chrome' || key === 'edge') {
      const browser = resolveBrowserExecutable(alias === 'msedge' || key === 'edge' ? 'msedge' : 'chrome')
      if (browser && await launchDetached(browser.path)) {
        return { ok: true, action: 'open_app', summary: `Opened ${appName}.` }
      }
    }
    return {
      ok: false,
      action: 'open_app',
      summary: String(res.summary || `Could not open ${appName}.`),
      error: String(res.error || res.summary || `Could not open ${appName}.`)
    }
  } catch (err) {
    if (alias === 'chrome' || alias === 'msedge' || key === 'browser' || key === 'chrome' || key === 'edge') {
      const browser = resolveBrowserExecutable(alias === 'msedge' || key === 'edge' ? 'msedge' : 'chrome')
      if (browser && await launchDetached(browser.path)) {
        return { ok: true, action: 'open_app', summary: `Opened ${appName}.` }
      }
    }
    return {
      ok: false,
      action: 'open_app',
      summary: `Could not open ${appName}.`,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export async function openUrlInBrowser(url: string, options?: { directOnly?: boolean }): Promise<WinActionResult> {
  const clean = url.trim()
  if (!/^https?:\/\//i.test(clean)) {
    return { ok: false, action: 'open_url', summary: 'Only http/https URLs are permitted.' }
  }
  if (options?.directOnly) {
    const browser = resolveBrowserExecutable('chrome')
    if (browser && await launchDetached(browser.path, [clean])) {
      return { ok: true, action: 'open_url', summary: 'Opened ' + clean }
    }
    return { ok: false, action: 'open_url', summary: 'Could not open the link. Check the default browser in Windows Settings.' }
  }
  try {
    const res = await worker.call('open_url', { url: clean }, 8000)
    if (res.ok) {
      return { ok: true, action: 'open_url', summary: String(res.summary || `Opened ${clean}`) }
    }
    const browser = resolveBrowserExecutable('chrome')
    if (browser && await launchDetached(browser.path, [clean])) {
      return { ok: true, action: 'open_url', summary: `Opened ${clean}` }
    }
    return {
      ok: false,
      action: 'open_url',
      summary: String(res.summary || `Failed to open ${clean}`),
      error: String(res.error || res.summary || `Failed to open ${clean}`)
    }
  } catch (err) {
    const browser = resolveBrowserExecutable('chrome')
    if (browser && await launchDetached(browser.path, [clean])) {
      return { ok: true, action: 'open_url', summary: `Opened ${clean}` }
    }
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
