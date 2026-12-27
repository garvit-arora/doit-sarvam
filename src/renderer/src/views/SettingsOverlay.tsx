import React, { useEffect, useState } from 'react'
import { Plus, Trash2, X } from 'lucide-react'
import { HoverTip } from '../components/HoverTip'
import { ToggleRow } from '../components/Toggle'
import type { CursorSpeed, ExecutionMode, RuntimeSnapshot } from '../../../../packages/shared/types'

interface SettingsOverlayProps {
  snapshot: RuntimeSnapshot | null
}

const COLORS = ['#f2f2f2', '#fb7185', '#34d399', '#fbbf24', '#a78bfa']
const MIC_DEVICE_KEY = 'doit_mic_device_v1'
const SPEAK_REPLIES_KEY = 'doit_speak_replies_v1'
const MODES: Array<[ExecutionMode, string]> = [
  ['drive', 'Do the work'],
  ['guide', 'Show me'],
  ['dry-run', 'Plan only'],
  ['background', 'APIs only']
]

export const SettingsOverlay: React.FC<SettingsOverlayProps> = ({ snapshot }) => {
  const connected = snapshot?.sarvamState === 'connected'
  const [noteApp, setNoteApp] = useState('Chrome')
  const [noteText, setNoteText] = useState('')
  const [micDevices, setMicDevices] = useState<Array<{ id: string; label: string }>>([])
  const [micDeviceId, setMicDeviceId] = useState(() => localStorage.getItem(MIC_DEVICE_KEY) || '')
  const [speakReplies, setSpeakReplies] = useState(() => localStorage.getItem(SPEAK_REPLIES_KEY) !== '0')
  const appNotes = snapshot?.appNotes || {}

  useEffect(() => {
    let active = true
    const loadMics = async () => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices()
        if (!active) return
        setMicDevices(
          devices
            .filter((d) => d.kind === 'audioinput')
            .map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` }))
        )
      } catch {
        if (active) setMicDevices([])
      }
    }
    void loadMics()
    navigator.mediaDevices?.addEventListener?.('devicechange', loadMics)
    return () => {
      active = false
      navigator.mediaDevices?.removeEventListener?.('devicechange', loadMics)
    }
  }, [])

  const handleAddNote = (e: React.FormEvent) => {
    e.preventDefault()
    if (!noteApp.trim() || !noteText.trim()) return
    window.DOIT?.addAppNote?.(noteApp.trim(), noteText.trim())
    setNoteText('')
  }

  return (
    <div className="w-full h-full p-2.5 bg-transparent select-none">
      <div className="doit-panel doit-enter w-full h-full rounded-[18px] flex flex-col overflow-hidden">
        <div className="doit-panel-head">
          <div>
            <div className="doit-panel-title">Settings</div>
            <div className="doit-status mt-1">
              <span className="doit-status-dot" style={{ backgroundColor: connected ? '#34d399' : '#71717a' }} />
              {connected ? 'Ready' : 'Offline'}
            </div>
          </div>
          <HoverTip label="Close" side="left">
            <button
              type="button"
              onClick={() => window.DOIT?.hideSettings()}
              className="doit-icon-btn app-no-drag"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </HoverTip>
        </div>

        <div className="flex-1 overflow-y-auto px-4 pb-4 space-y-4">
          <section className="doit-section">
            <div className="doit-section-label">General</div>
            <div className="doit-card">
              <ToggleRow
                label="Start with Windows"
                hint="Open DOIT after you sign in."
                checked={snapshot?.launchAtStartup ?? false}
                onChange={(val) => window.DOIT?.setStartup(val)}
              />
              <ToggleRow
                label="Speak answers"
                hint="Read replies out loud."
                checked={speakReplies && !snapshot?.quietMode}
                onChange={(val) => {
                  setSpeakReplies(val)
                  localStorage.setItem(SPEAK_REPLIES_KEY, val ? '1' : '0')
                  void window.DOIT?.setSpeakReplies?.(val)
                }}
              />
              <ToggleRow
                label="Quiet mode"
                hint="Listen and work, but do not speak replies."
                checked={snapshot?.quietMode ?? false}
                onChange={(val) => {
                  setSpeakReplies(!val)
                  localStorage.setItem(SPEAK_REPLIES_KEY, val ? '0' : '1')
                  void window.DOIT?.setCompanionPrefs?.({ quietMode: val })
                }}
              />
              <ToggleRow
                label="Listen for Hey DOIT"
                hint="Start a voice session by saying Hey DOIT. Ctrl+Shift+Space still works."
                checked={snapshot?.wakeWordEnabled ?? false}
                onChange={(val) => window.DOIT?.setCompanionPrefs?.({ wakeWordEnabled: val })}
              />
              <div className="doit-setting-block">
                <div className="doit-setting-label mb-2">Reply language</div>
                <div className="doit-seg grid-cols-3">
                  {([
                    ['auto', 'Auto'],
                    ['en-IN', 'English'],
                    ['hi-IN', 'Hindi']
                  ] as const).map(([lock, label]) => (
                    <button
                      key={lock}
                      type="button"
                      onClick={() => window.DOIT?.setCompanionPrefs?.({ replyLanguage: lock })}
                      className={`doit-seg-btn ${(snapshot?.replyLanguage || 'auto') === lock ? 'is-active' : ''}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="doit-setting-block">
                <div className="doit-setting-label mb-2">How DOIT acts</div>
                <div className="doit-seg grid-cols-2">
                  {MODES.map(([mode, label]) => {
                    const active = (snapshot?.mode || 'drive') === mode
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => window.DOIT?.setMode(mode)}
                        className={`doit-seg-btn ${active ? 'is-active' : ''}`}
                      >
                        {label}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </section>

          <section className="doit-section">
            <div className="doit-section-label">Voice and screen</div>
            <div className="doit-card">
              <ToggleRow
                label="Microphone"
                checked={snapshot?.micConsent ?? false}
                onChange={(val) => window.DOIT?.setConsent('mic', val)}
              />
              <div className="doit-setting-block">
                <div className="doit-setting-label mb-2">Listening microphone</div>
                <select
                  value={micDeviceId}
                  onChange={(e) => {
                    const next = e.target.value
                    setMicDeviceId(next)
                    if (next) localStorage.setItem(MIC_DEVICE_KEY, next)
                    else localStorage.removeItem(MIC_DEVICE_KEY)
                    window.dispatchEvent(new Event('doit-mic-changed'))
                  }}
                  className="doit-field w-full"
                >
                  <option value="">System default</option>
                  {micDevices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>
              <ToggleRow
                label="Screen capture"
                hint="Lets DOIT see the window it is working on."
                checked={snapshot?.screenConsent ?? false}
                onChange={(val) => window.DOIT?.setConsent('screen', val)}
              />
              <div className="doit-setting-block">
                <div className="doit-setting-label mb-2">Target display</div>
                <select
                  value={snapshot?.selectedDisplayId || ''}
                  onChange={(e) => window.DOIT?.selectDisplay(e.target.value)}
                  className="doit-field w-full"
                >
                  {(snapshot?.displays || []).map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label} ({Math.round(d.scaleFactor * 100)}%)
                    </option>
                  ))}
                </select>
              </div>
              <div className="doit-setting-block">
                <div className="doit-setting-label mb-2">Cursor speed</div>
                <div className="doit-seg grid-cols-3">
                  {(['slow', 'normal', 'fast'] as CursorSpeed[]).map((sp) => {
                    const active = (snapshot?.cursorSpeed || 'normal') === sp
                    return (
                      <button
                        key={sp}
                        type="button"
                        onClick={() => window.DOIT?.setCursorSpeed(sp)}
                        className={`doit-seg-btn capitalize ${active ? 'is-active' : ''}`}
                      >
                        {sp}
                      </button>
                    )
                  })}
                </div>
              </div>
              <div className="doit-setting-row">
                <div className="doit-setting-label">Halo color</div>
                <div className="flex items-center gap-2">
                  {COLORS.map((c) => {
                    const selected = (snapshot?.annotationColor || '#f2f2f2') === c
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => window.DOIT?.setAnnotationColor(c)}
                        className="w-5 h-5 rounded-full cursor-pointer"
                        style={{
                          backgroundColor: c,
                          boxShadow: selected ? `0 0 0 2px #0a0a0a, 0 0 0 3.5px ${c}` : 'none'
                        }}
                      />
                    )
                  })}
                </div>
              </div>
            </div>
          </section>

          <section className="doit-section">
            <div className="doit-section-label">Models</div>
            <div className="doit-card">
              <div className="doit-setting-block">
                <div className="doit-setting-label mb-2">Reasoning</div>
                <select
                  value={snapshot?.modelConfig?.chatModel || 'sarvam-105b-conversations'}
                  onChange={(e) => window.DOIT?.updateModelConfig({ chatModel: e.target.value })}
                  className="doit-field w-full"
                >
                  <option value="sarvam-105b-conversations">Conversations</option>
                  <option value="sarvam-105b">Standard</option>
                </select>
              </div>
              <div className="doit-setting-block">
                <div className="doit-setting-label mb-2">Voice</div>
                <select
                  value={snapshot?.modelConfig?.ttsModel || 'bulbul:v4-flash'}
                  onChange={(e) => window.DOIT?.updateModelConfig({ ttsModel: e.target.value })}
                  className="doit-field w-full"
                >
                  <option value="bulbul:v4-flash">Fast</option>
                  <option value="bulbul:v3">Clear</option>
                </select>
              </div>
              <div className="doit-setting-row">
                <div className="doit-setting-label">Screen vision</div>
                <span className="text-[12px] text-white/55 truncate max-w-[180px]">
                  {snapshot?.visionProviderLabel || 'Not configured'}
                </span>
              </div>
            </div>
          </section>

          <section className="doit-section">
            <div className="doit-section-label">Profile</div>
            <div className="doit-card">
              {(
                [
                  ['name', 'Name'],
                  ['email', 'Email'],
                  ['phone', 'Phone'],
                  ['city', 'City'],
                  ['college', 'College'],
                  ['resumePath', 'Resume path']
                ] as const
              ).map(([key, label]) => (
                <div key={key} className="doit-setting-block">
                  <div className="doit-setting-label mb-2">{label}</div>
                  <input
                    key={`${key}-${snapshot?.profile?.[key] || ''}`}
                    defaultValue={snapshot?.profile?.[key] || ''}
                    onBlur={(e) => window.DOIT?.setProfile?.({ [key]: e.target.value })}
                    className="doit-field w-full"
                  />
                </div>
              ))}
              <div className="doit-setting-block">
                <div className="doit-onboard-hint">Used when you say fill this form with my details. Password fields are skipped.</div>
              </div>
            </div>
          </section>

          <section className="doit-section">
            <div className="doit-section-label">Memory</div>
            <div className="doit-card">
              <ToggleRow
                label="Local memory"
                hint={`${snapshot?.memoryCount || 0} saved items`}
                checked={snapshot?.memoryEnabled ?? true}
                onChange={(val) => window.DOIT?.setMemoryEnabled(val)}
              />
              <div className="doit-setting-block">
                <button
                  type="button"
                  onClick={() => window.DOIT?.clearMemory()}
                  className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-white/70 hover:text-[#fca5a5] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear stored memory
                </button>
              </div>
            </div>
          </section>

          <section className="doit-section">
            <div className="doit-section-label">App notes</div>
            <div className="doit-card">
              <form onSubmit={handleAddNote} className="doit-setting-block flex gap-1.5">
                <input
                  value={noteApp}
                  onChange={(e) => setNoteApp(e.target.value)}
                  placeholder="App"
                  className="doit-field w-[88px] shrink-0"
                />
                <input
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder="e.g. Sign emails with Best"
                  className="doit-field flex-1 min-w-0"
                />
                <button type="submit" className="doit-primary w-[36px] h-[36px] px-0 rounded-[6px] flex items-center justify-center shrink-0">
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </form>
              {Object.entries(appNotes).map(([appName, notes]) =>
                notes.map((n, idx) => (
                  <div key={`${appName}-${idx}`} className="doit-setting-row">
                    <span className="truncate text-[12.5px] text-white/85">
                      <strong className="text-white font-medium">{appName}:</strong> {n}
                    </span>
                    <button
                      type="button"
                      onClick={() => window.DOIT?.removeAppNote?.(appName, idx)}
                      className="doit-icon-btn"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>

          <section className="doit-section">
            <div className="doit-section-label">Shortcuts</div>
            <div className="doit-card">
              {[
                ['Voice', 'Ctrl+Shift+Space'],
                ['Tasks', 'Ctrl+Shift+D'],
                ['Settings', 'Ctrl+Shift+,'],
                ['Stop', 'Ctrl+Shift+X']
              ].map(([label, keys]) => (
                <div key={keys} className="doit-setting-row">
                  <span className="doit-setting-label">{label}</span>
                  <kbd className="px-2 py-0.5 rounded-[7px] bg-white/[0.07] text-[11px] text-white/80">{keys}</kbd>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
