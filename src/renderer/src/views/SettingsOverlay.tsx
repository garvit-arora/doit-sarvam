import React from 'react'
import { X, Trash2 } from 'lucide-react'
import type { CursorSpeed, RuntimeSnapshot } from '../../../../packages/shared/types'

interface SettingsOverlayProps {
  snapshot: RuntimeSnapshot | null
}

const COLORS = ['#2ea8e6', '#ec643f', '#34d399', '#f5a524', '#e54865']

export const SettingsOverlay: React.FC<SettingsOverlayProps> = ({ snapshot }) => {
  const connText =
    snapshot?.sarvamState === 'connected'
      ? 'Sarvam connected (remote service)'
      : 'Local offline mode (no remote SARVAM_API_KEY configured)'

  return (
    <div className="w-full h-full p-2">
      <div
        className="w-full h-full rounded-[16px] flex flex-col overflow-hidden border border-white/10"
        style={{ background: '#1e2025', boxShadow: '0 22px 48px rgba(0,0,0,0.55)' }}
      >
        <div className="px-4 py-3 border-b border-[#262930] flex items-center justify-between app-drag">
          <span className="text-[14px] font-bold text-[#f3f4f6]">Settings</span>
          <button
            type="button"
            onClick={() => window.DOIT?.hideSettings()}
            className="app-no-drag w-7 h-7 rounded-md flex items-center justify-center hover:bg-white/[0.08] text-[#9aa0ac] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-[12px]">
          {/* Model & Provider */}
          <Section title="Model & Provider">
            <div className="rounded-[12px] border border-[#262930] bg-[#16181c] p-3 space-y-2.5">
              <div className="text-[12px] font-medium text-[#e4e7ec]">{connText}</div>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[10.5px] text-[#8e939e]">Reasoning</span>
                  <select
                    value={snapshot?.modelConfig?.chatModel || 'sarvam-105b'}
                    onChange={(e) => window.DOIT?.updateModelConfig({ chatModel: e.target.value })}
                    className="w-full h-[30px] rounded-[7px] bg-[#1e2025] border border-[#2e3138] px-2 text-[11.5px] font-mono text-white outline-none"
                  >
                    <option value="sarvam-105b">sarvam-105b</option>
                    <option value="sarvam-105b-conversations">sarvam-105b-conversations</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[10.5px] text-[#8e939e]">Voice Output</span>
                  <select
                    value={snapshot?.modelConfig?.ttsModel || 'bulbul:v4-flash'}
                    onChange={(e) => window.DOIT?.updateModelConfig({ ttsModel: e.target.value })}
                    className="w-full h-[30px] rounded-[7px] bg-[#1e2025] border border-[#2e3138] px-2 text-[11.5px] font-mono text-white outline-none"
                  >
                    <option value="bulbul:v4-flash">bulbul:v4-flash</option>
                    <option value="bulbul:v3">bulbul:v3</option>
                  </select>
                </label>
              </div>
              <div className="text-[11px] text-[#8e939e]">
                Developer-managed credentials only. Raw API keys are never displayed here.
              </div>
            </div>
          </Section>

          {/* Display, Cursor Speed & Annotations */}
          <Section title="Display & Guidance">
            <div className="rounded-[12px] border border-[#262930] bg-[#16181c] p-3 space-y-2.5">
              <label className="block space-y-1">
                <span className="text-[10.5px] text-[#8e939e]">Target Display</span>
                <select
                  value={snapshot?.selectedDisplayId || ''}
                  onChange={(e) => window.DOIT?.selectDisplay(e.target.value)}
                  className="w-full h-[30px] rounded-[7px] bg-[#1e2025] border border-[#2e3138] px-2 text-[11.5px] text-white outline-none"
                >
                  {(snapshot?.displays || []).map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label} ({Math.round(d.scaleFactor * 100)}%)
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex items-center justify-between">
                <span className="text-[#e4e7ec]">Cursor speed</span>
                <div className="flex gap-1">
                  {(['slow', 'normal', 'fast'] as CursorSpeed[]).map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      onClick={() => window.DOIT?.setCursorSpeed(sp)}
                      className="px-2.5 py-1 rounded-[6px] text-[11px] capitalize cursor-pointer"
                      style={{
                        backgroundColor: snapshot?.cursorSpeed === sp ? '#2ea8e6' : '#282b32',
                        color: snapshot?.cursorSpeed === sp ? '#08131d' : '#c8ccd4',
                        fontWeight: snapshot?.cursorSpeed === sp ? 600 : 400
                      }}
                    >
                      {sp}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[#e4e7ec]">Annotation color</span>
                <div className="flex gap-1.5">
                  {COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => window.DOIT?.setAnnotationColor(c)}
                      className="w-5 h-5 rounded-full cursor-pointer border-2"
                      style={{
                        backgroundColor: c,
                        borderColor: snapshot?.annotationColor === c ? '#fff' : 'transparent'
                      }}
                    />
                  ))}
                </div>
              </div>
            </div>
          </Section>

          {/* Permissions & Privacy */}
          <Section title="Permissions & Privacy">
            <div className="rounded-[12px] border border-[#262930] bg-[#16181c] p-3 space-y-2.5">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-[#e4e7ec]">Microphone access consent</span>
                <input
                  type="checkbox"
                  checked={snapshot?.micConsent ?? false}
                  onChange={(e) => window.DOIT?.setConsent('mic', e.target.checked)}
                />
              </label>
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-[#e4e7ec]">Screen capture consent</span>
                <input
                  type="checkbox"
                  checked={snapshot?.screenConsent ?? false}
                  onChange={(e) => window.DOIT?.setConsent('screen', e.target.checked)}
                />
              </label>
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-[#e4e7ec]">
                  Local memory ({snapshot?.memoryCount || 0} entries)
                </span>
                <input
                  type="checkbox"
                  checked={snapshot?.memoryEnabled ?? true}
                  onChange={(e) => window.DOIT?.setMemoryEnabled(e.target.checked)}
                />
              </label>
              <button
                type="button"
                onClick={() => window.DOIT?.clearMemory()}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] bg-[#e54865]/15 hover:bg-[#e54865]/25 text-[#f7a6b6] text-[11.5px] font-medium cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete stored memory
              </button>
            </div>
          </Section>
        </div>
      </div>
    </div>
  )
}

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="space-y-1.5">
    <div className="text-[10.5px] font-semibold uppercase tracking-wider px-0.5 text-[#8e939e]">
      {title}
    </div>
    {children}
  </section>
)
