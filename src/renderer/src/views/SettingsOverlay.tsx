import React, { useState } from 'react'
import { X, Trash2, Plus } from 'lucide-react'
import type { CursorSpeed, RuntimeSnapshot } from '../../../../packages/shared/types'

interface SettingsOverlayProps {
  snapshot: RuntimeSnapshot | null
}

const COLORS = ['#38bdf8', '#fb7185', '#34d399', '#fbbf24', '#a78bfa']

export const SettingsOverlay: React.FC<SettingsOverlayProps> = ({ snapshot }) => {
  const connected = snapshot?.sarvamState === 'connected'
  const [noteApp, setNoteApp] = useState('Chrome')
  const [noteText, setNoteText] = useState('')
  const appNotes = snapshot?.appNotes || {}

  const handleAddNote = (e: React.FormEvent) => {
    e.preventDefault()
    if (!noteApp.trim() || !noteText.trim()) return
    window.DOIT?.addAppNote?.(noteApp.trim(), noteText.trim())
    setNoteText('')
  }

  return (
    <div className="w-full h-full p-2.5 bg-transparent select-none">
      <div
        className="w-full h-full rounded-[22px] flex flex-col overflow-hidden"
        style={{
          background: '#000000',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.72)'
        }}
      >
        {/* Minimal header */}
        <div className="px-5 pt-4 pb-3 flex items-center justify-between border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <span className="text-[15px] font-semibold tracking-[-0.02em] text-white">
              Settings
            </span>
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-white/[0.06] text-white/75">
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: connected ? '#34d399' : '#71717a' }}
              />
              {connected ? 'Connected' : 'Offline'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => window.DOIT?.hideSettings()}
            aria-label="Close settings"
            className="app-no-drag w-7 h-7 rounded-full flex items-center justify-center bg-white/[0.06] hover:bg-white/[0.14] text-white/70 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Pure-black minimal body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 text-[12.5px]">
          {/* Models */}
          <section className="space-y-2.5">
            <div className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-white/40">
              Models
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1.5">
                <span className="text-[11px] text-white/55">Reasoning</span>
                <select
                  value={snapshot?.modelConfig?.chatModel || 'sarvam-105b-conversations'}
                  onChange={(e) => window.DOIT?.updateModelConfig({ chatModel: e.target.value })}
                  className="w-full h-[34px] rounded-[10px] bg-[#0d0d10] border border-white/[0.10] hover:border-white/[0.20] px-2.5 text-[11.5px] font-mono text-white outline-none transition-colors cursor-pointer"
                >
                  <option value="sarvam-105b-conversations">105b-conv</option>
                  <option value="sarvam-105b">sarvam-105b</option>
                </select>
              </label>
              <label className="space-y-1.5">
                <span className="text-[11px] text-white/55">Voice Output</span>
                <select
                  value={snapshot?.modelConfig?.ttsModel || 'bulbul:v3'}
                  onChange={(e) => window.DOIT?.updateModelConfig({ ttsModel: e.target.value })}
                  className="w-full h-[34px] rounded-[10px] bg-[#0d0d10] border border-white/[0.10] hover:border-white/[0.20] px-2.5 text-[11.5px] font-mono text-white outline-none transition-colors cursor-pointer"
                >
                  <option value="bulbul:v3">bulbul:v3</option>
                  <option value="bulbul:v4-flash">bulbul:v4-flash</option>
                </select>
              </label>
            </div>
            <div className="flex items-center justify-between gap-3 text-[11px] text-white/55 pt-0.5">
              <span className="shrink-0">Screen Vision</span>
              <span
                title={snapshot?.visionProviderLabel || 'Not configured'}
                className="font-mono text-white/85 truncate text-right"
              >
                {snapshot?.visionProviderLabel || 'Not configured'}
              </span>
            </div>
            <div className="text-[11px] text-white/40 leading-relaxed">
              Developer-managed credentials. Password managers auto-blackout in every frame.
            </div>
          </section>

          <div className="h-px bg-white/[0.07]" />

          {/* Display & Cursor */}
          <section className="space-y-3">
            <div className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-white/40">
              Display &amp; Cursor
            </div>

            <label className="block space-y-1.5">
              <span className="text-[11px] text-white/55">Target display</span>
              <select
                value={snapshot?.selectedDisplayId || ''}
                onChange={(e) => window.DOIT?.selectDisplay(e.target.value)}
                className="w-full h-[34px] rounded-[10px] bg-[#0d0d10] border border-white/[0.10] hover:border-white/[0.20] px-2.5 text-[11.5px] text-white outline-none transition-colors cursor-pointer"
              >
                {(snapshot?.displays || []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label} ({Math.round(d.scaleFactor * 100)}%)
                  </option>
                ))}
              </select>
            </label>

            <div className="flex items-center justify-between pt-0.5">
              <span className="text-white/85">Cursor speed</span>
              <div className="inline-flex p-0.5 rounded-full bg-white/[0.07] border border-white/[0.06]">
                {(['slow', 'normal', 'fast'] as CursorSpeed[]).map((sp) => {
                  const active = snapshot?.cursorSpeed === sp
                  return (
                    <button
                      key={sp}
                      type="button"
                      onClick={() => window.DOIT?.setCursorSpeed(sp)}
                      className="px-3 py-1 rounded-full text-[11px] capitalize transition-all cursor-pointer"
                      style={{
                        backgroundColor: active ? '#ffffff' : 'transparent',
                        color: active ? '#000000' : 'rgba(255,255,255,0.65)',
                        fontWeight: active ? 600 : 400
                      }}
                    >
                      {sp}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="flex items-center justify-between pt-0.5">
              <span className="text-white/85">Halo color</span>
              <div className="flex items-center gap-2">
                {COLORS.map((c) => {
                  const selected = snapshot?.annotationColor === c
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => window.DOIT?.setAnnotationColor(c)}
                      className="w-5 h-5 rounded-full cursor-pointer transition-transform hover:scale-110"
                      style={{
                        backgroundColor: c,
                        boxShadow: selected ? `0 0 0 2px #000, 0 0 0 3.5px ${c}` : 'none'
                      }}
                    />
                  )
                })}
              </div>
            </div>
          </section>

          <div className="h-px bg-white/[0.07]" />

          {/* Privacy & Permissions */}
          <section className="space-y-3">
            <div className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-white/40">
              Privacy
            </div>

            <ToggleRow
              label="Microphone access"
              checked={snapshot?.micConsent ?? false}
              onChange={(val) => window.DOIT?.setConsent('mic', val)}
            />
            <ToggleRow
              label="Screen capture"
              checked={snapshot?.screenConsent ?? false}
              onChange={(val) => window.DOIT?.setConsent('screen', val)}
            />
            <ToggleRow
              label={`Local memory (${snapshot?.memoryCount || 0})`}
              checked={snapshot?.memoryEnabled ?? true}
              onChange={(val) => window.DOIT?.setMemoryEnabled(val)}
            />

            <button
              type="button"
              onClick={() => window.DOIT?.clearMemory()}
              className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.06] hover:bg-[#ef4444]/20 border border-white/[0.08] hover:border-[#ef4444]/40 text-white/75 hover:text-[#fca5a5] text-[11.5px] font-medium transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear stored memory
            </button>
          </section>

          <div className="h-px bg-white/[0.07]" />

          {/* Per-App Notes (Freefall pattern: sent ONLY when that app is active) */}
          <section className="space-y-2.5">
            <div className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-white/40">
              Per-App Instructions
            </div>
            <form onSubmit={handleAddNote} className="flex gap-1.5">
              <input
                value={noteApp}
                onChange={(e) => setNoteApp(e.target.value)}
                placeholder="App"
                className="w-[82px] h-[30px] rounded-[8px] bg-[#0d0d10] border border-white/[0.10] px-2 text-[11.5px] text-white placeholder:text-white/35 outline-none"
              />
              <input
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder="e.g. Sign emails with Best, Garvit"
                className="flex-1 min-w-0 h-[30px] rounded-[8px] bg-[#0d0d10] border border-white/[0.10] px-2.5 text-[11.5px] text-white placeholder:text-white/35 outline-none"
              />
              <button
                type="submit"
                aria-label="Add app note"
                className="w-[30px] h-[30px] rounded-[8px] bg-white text-black hover:bg-white/90 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </form>
            {Object.entries(appNotes).length > 0 && (
              <div className="space-y-1">
                {Object.entries(appNotes).map(([appName, notes]) =>
                  notes.map((n, idx) => (
                    <div
                      key={`${appName}-${idx}`}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[8px] bg-white/[0.05] border border-white/[0.06] text-[11px]"
                    >
                      <span className="truncate text-white/85">
                        <strong className="text-[#38bdf8] font-medium">{appName}:</strong> {n}
                      </span>
                      <button
                        type="button"
                        onClick={() => window.DOIT?.removeAppNote?.(appName, idx)}
                        className="text-white/45 hover:text-[#fca5a5] cursor-pointer shrink-0"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </section>

          <div className="h-px bg-white/[0.07]" />

          {/* Keyboard Shortcuts */}
          <section className="space-y-2 pb-1">
            <div className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-white/40">
              Shortcuts
            </div>
            {[
              ['Voice toggle', 'Copilot / Ctrl+Shift+Space'],
              ['Tasks & modes', 'Ctrl+Shift+D'],
              ['Settings', 'Ctrl+Shift+,'],
              ['Emergency stop', 'Ctrl+Shift+X']
            ].map(([label, keys]) => (
              <div key={keys} className="flex items-center justify-between text-[11.5px]">
                <span className="text-white/70">{label}</span>
                <kbd className="px-2 py-0.5 rounded-[6px] bg-white/[0.07] border border-white/[0.10] font-mono text-[10.5px] text-white/85">
                  {keys}
                </kbd>
              </div>
            ))}
          </section>
        </div>
      </div>
    </div>
  )
}

const ToggleRow: React.FC<{
  label: string
  checked: boolean
  onChange: (next: boolean) => void
}> = ({ label, checked, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className="w-full flex items-center justify-between text-left cursor-pointer group"
  >
    <span className="text-white/85 group-hover:text-white transition-colors">{label}</span>
    <span
      className="relative w-9 h-5 rounded-full transition-colors duration-200 shrink-0"
      style={{ backgroundColor: checked ? '#ffffff' : 'rgba(255,255,255,0.16)' }}
    >
      <span
        className="absolute top-0.5 left-0.5 w-4 h-4 rounded-full transition-transform duration-200"
        style={{
          backgroundColor: checked ? '#000000' : 'rgba(255,255,255,0.85)',
          transform: checked ? 'translateX(16px)' : 'translateX(0)'
        }}
      />
    </span>
  </button>
)
