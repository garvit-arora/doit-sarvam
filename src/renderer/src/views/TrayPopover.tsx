import React, { useState } from 'react'
import { Mic, Settings, Check, AlertTriangle, X } from 'lucide-react'
import { DoitMark } from '../components/DoitMark'
import type { ExecutionMode, RuntimeSnapshot } from '../../../../packages/shared/types'

interface TrayPopoverProps {
  snapshot: RuntimeSnapshot | null
}

const MODE_DESC: Record<ExecutionMode, string> = {
  'dry-run': 'Plans and previews steps only. Never clicks, types, or opens apps.',
  guide: 'Draws on-screen markers to show what to do. Does not control input.',
  background: 'Uses structured APIs only. Refuses raw mouse/keyboard hijack.',
  drive: 'Performs real desktop actions with approval gates and focus checks.'
}

export const TrayPopover: React.FC<TrayPopoverProps> = ({ snapshot }) => {
  const [command, setCommand] = useState('')
  const mode: ExecutionMode = snapshot?.mode || 'drive'

  const tasks = snapshot?.tasks || []
  const activeTask = tasks[0]
  const annCount = snapshot?.annotations?.length || 0

  const isWaiting = snapshot?.companionState === 'awaiting'
  const isBusy = snapshot?.companionState === 'executing' || snapshot?.companionState === 'processing'
  const isErr = snapshot?.companionState === 'error'
  const statusDot = isErr
    ? '#e54865'
    : isWaiting
    ? '#f5a524'
    : isBusy
    ? '#2ea8e6'
    : snapshot?.sarvamState === 'connected'
    ? '#34d399'
    : '#f5a524'
  const statusText = isErr
    ? 'Error'
    : isWaiting
    ? 'Waiting for you'
    : isBusy
    ? 'Working'
    : snapshot?.micActive
    ? 'Listening'
    : 'Ready'

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!command.trim()) {
      window.DOIT?.runDemoTask()
      return
    }
    window.DOIT?.submitIntent(command.trim())
    setCommand('')
  }

  return (
    <div className="w-full h-full p-2">
      <div
        className="w-full h-full rounded-[16px] flex flex-col overflow-hidden border border-white/10"
        style={{ background: '#1e2025', boxShadow: '0 20px 48px rgba(0,0,0,0.5)' }}
      >
        {/* Top Bar */}
        <div className="px-4 pt-3.5 pb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <DoitMark size={18} state={isErr ? 'error' : isWaiting ? 'paused' : 'idle'} />
            <span className="text-[15px] font-bold tracking-[-0.02em] text-[#f3f4f6]">DOIT</span>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[#9aa0ac]">
              <span className="w-[7px] h-[7px] rounded-full" style={{ backgroundColor: statusDot }} />
              <span>{statusText}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                window.DOIT?.hideTray()
                window.DOIT?.openSettings()
              }}
              className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-white/[0.08] text-[#9aa0ac] cursor-pointer"
              title="Settings"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Command Input Pill */}
        <div className="px-4 pb-3">
          <form
            onSubmit={handleSubmit}
            className="h-[44px] rounded-full border border-[#2ea8e6]/80 bg-[#16181c] flex items-center gap-2 pl-3.5 pr-2"
          >
            <input
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="Control computer"
              className="flex-1 min-w-0 bg-transparent text-[13px] text-[#f3f4f6] placeholder:text-[#8e939e] outline-none"
            />
            <button
              type="button"
              onClick={() => window.DOIT?.toggleListening()}
              title="Voice input (Ctrl+Shift+Space)"
              className="w-[28px] h-[28px] rounded-full flex items-center justify-center cursor-pointer"
              style={{
                backgroundColor: snapshot?.micActive ? '#2ea8e6' : 'transparent',
                color: snapshot?.micActive ? '#08131d' : '#c8ccd4'
              }}
            >
              <Mic className="w-[15px] h-[15px]" />
            </button>
          </form>
        </div>

        {/* 4-Mode Switcher: Dry-run | Guide | Background | Drive */}
        <div className="px-4 pb-3 border-b border-[#262930]">
          <div className="p-[3px] rounded-[10px] grid grid-cols-4 gap-0.5 bg-[#16181c]">
            {(['dry-run', 'guide', 'background', 'drive'] as ExecutionMode[]).map((m) => {
              const active = mode === m
              const label =
                m === 'dry-run' ? 'Dry-run' : m === 'guide' ? 'Guide' : m === 'background' ? 'API' : 'Drive'
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => window.DOIT?.setMode(m)}
                  className="h-[28px] rounded-[7px] text-[11.5px] font-semibold transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? '#282b32' : 'transparent',
                    color: active ? '#f3f4f6' : '#8e939e'
                  }}
                >
                  {label}
                </button>
              )
            })}
          </div>
          <p className="text-[11px] mt-2 leading-snug text-[#8e939e]">{MODE_DESC[mode]}</p>
          {annCount > 0 && (
            <button
              type="button"
              onClick={() => window.DOIT?.clearAnnotations()}
              className="mt-2 h-[24px] px-2.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-[10.5px] text-[#d4d8e0] flex items-center gap-1 cursor-pointer"
            >
              <X className="w-3 h-3" /> Clear {annCount} screen marker(s)
            </button>
          )}
        </div>

        {/* Now / Active Task */}
        <div className="flex-1 overflow-y-auto px-4 pt-3 pb-3 space-y-2">
          <div className="flex items-center justify-between text-[11px] font-medium text-[#8e939e]">
            <span>Now</span>
            {snapshot?.sarvamState !== 'connected' && (
              <span className="text-amber-300 font-mono text-[10px]">Local planner</span>
            )}
          </div>

          {!activeTask ? (
            <div className="rounded-[12px] border border-[#262930] bg-[#16181c] p-3.5 space-y-2">
              <div className="text-[12.5px] font-semibold text-[#f3f4f6]">Ready</div>
              <div className="text-[11.5px] leading-relaxed text-[#8e939e]">
                Try: “open start menu”, “open notepad and type hello”, or “observe screen”.
              </div>
              <button
                type="button"
                onClick={() => window.DOIT?.runDemoTask()}
                className="h-[28px] px-3 rounded-[7px] text-[11.5px] font-semibold text-[#08131d] bg-[#2ea8e6] hover:bg-[#3cb7f5] cursor-pointer"
              >
                Run assignment demo
              </button>
            </div>
          ) : (
            <div className="rounded-[12px] border border-[#262930] bg-[#16181c] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12.5px] font-semibold text-[#f3f4f6] truncate">
                  {activeTask.intent}
                </span>
                <button
                  type="button"
                  onClick={() => window.DOIT?.stopAll()}
                  className="h-[24px] px-2.5 rounded-full border border-[#2e3138] bg-[#282b32] flex items-center gap-1.5 text-[11px] font-semibold text-[#f3f4f6] cursor-pointer shrink-0"
                >
                  <span className="w-[6px] h-[6px] rounded-[1.5px] bg-[#e54865]" />
                  <span>Stop</span>
                </button>
              </div>

              <div className="space-y-1.5">
                {activeTask.steps.map((step) => {
                  const done = step.status === 'COMPLETED' && !step.simulated
                  const sim = step.simulated
                  const fail = step.status === 'FAILED' || step.status === 'BLOCKED'
                  return (
                    <div key={step.id} className="flex items-center justify-between gap-2 text-[12px]">
                      <div className="flex items-center gap-2 min-w-0">
                        {done ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        ) : fail ? (
                          <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                        ) : (
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0 border"
                            style={{ borderColor: sim ? '#2ea8e6' : '#f5a524' }}
                          />
                        )}
                        <span className="truncate text-[#e4e7ec]">{step.title}</span>
                      </div>
                      <span className="font-mono text-[10.5px] text-[#8e939e] shrink-0">
                        {sim ? 'sim' : fail ? 'blocked' : step.durationMs ? `${(step.durationMs / 1000).toFixed(1)}s` : ''}
                      </span>
                    </div>
                  )
                })}
              </div>

              {activeTask.spokenSummary && (
                <div className="text-[11px] pt-2 border-t border-[#262930] text-[#9aa0ac]">
                  {activeTask.spokenSummary}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
