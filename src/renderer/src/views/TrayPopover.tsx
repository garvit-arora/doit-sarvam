import React, { useState } from 'react'
import { ArrowUp, Check, Mic, Settings, Square, X } from 'lucide-react'
import { HoverTip } from '../components/HoverTip'
import type { ExecutionMode, RuntimeSnapshot } from '../../../../packages/shared/types'

interface TrayPopoverProps {
  snapshot: RuntimeSnapshot | null
}

const MODE_DESC: Record<ExecutionMode, string> = {
  'dry-run': 'Plans the steps and does not click or type.',
  guide: 'Shows what to do on screen. Does not control the computer.',
  background: 'Uses app connections only. Does not move the mouse.',
  drive: 'Does the work, and asks before anything important.'
}

const MODES: Array<[ExecutionMode, string]> = [
  ['drive', 'Do it'],
  ['guide', 'Show me'],
  ['dry-run', 'Plan'],
  ['background', 'APIs']
]

export const TrayPopover: React.FC<TrayPopoverProps> = ({ snapshot }) => {
  const [command, setCommand] = useState('')
  const mode: ExecutionMode = snapshot?.mode || 'drive'
  const tasks = snapshot?.tasks || []
  const activeTask = tasks[0]
  const annCount = snapshot?.annotations?.length || 0

  const isWaiting = snapshot?.companionState === 'awaiting'
  const isBusy = snapshot?.companionState === 'executing' || snapshot?.companionState === 'processing'
  const isErr = snapshot?.companionState === 'error'
  const statusDot = isErr ? '#f87171' : isWaiting ? '#fbbf24' : isBusy ? '#f2f2f2' : '#34d399'
  const statusText = isErr
    ? 'Error'
    : isWaiting
      ? 'Waiting'
      : isBusy
        ? 'Working'
        : snapshot?.micActive
          ? 'Listening'
          : 'Ready'

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!command.trim()) return
    window.DOIT?.submitIntent(command.trim())
    setCommand('')
  }

  return (
    <div className="w-full h-full p-2 bg-transparent">
      <div className="doit-panel doit-enter w-full max-h-full rounded-[18px] flex flex-col overflow-hidden">
        <div className="doit-panel-head">
          <div className="doit-panel-title">DOIT</div>
          <div className="flex items-center gap-2">
            <div className="doit-status">
              <span className="doit-status-dot" style={{ backgroundColor: statusDot }} />
              {statusText}
            </div>
            <HoverTip label="Settings" side="left">
              <button
                type="button"
                onClick={() => {
                  window.DOIT?.hideTray()
                  window.DOIT?.openSettings()
                }}
                className="doit-icon-btn"
              >
                <Settings className="w-4 h-4" />
              </button>
            </HoverTip>
          </div>
        </div>

        <div className="px-4 pb-3">
          <form onSubmit={handleSubmit} className="doit-glass-pill doit-search-pill h-[44px] rounded-[12px] flex items-center gap-2 pl-3.5 pr-1.5">
            <input
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="Ask DOIT"
              className="flex-1 min-w-0 bg-transparent text-[13.5px] text-[#f3f3f3] placeholder:text-[#8d8d8d] outline-none"
            />
            {command.trim() ? (
              <HoverTip label="Send">
                <button type="submit" className="doit-press doit-send w-[30px] h-[30px] rounded-full flex items-center justify-center cursor-pointer">
                  <ArrowUp className="w-[15px] h-[15px]" />
                </button>
              </HoverTip>
            ) : snapshot?.micActive ? (
              <HoverTip label="Stop listening">
                <button
                  type="button"
                  onClick={() => window.DOIT?.stopAll()}
                  className="doit-press w-[28px] h-[28px] rounded-full flex items-center justify-center bg-white/[0.10] text-white hover:bg-white/[0.16] cursor-pointer"
                >
                  <Square className="w-[11px] h-[11px] fill-current" />
                </button>
              </HoverTip>
            ) : (
              <HoverTip label="Voice input">
                <button
                  type="button"
                  onClick={() => window.DOIT?.toggleListening()}
                  className="doit-press w-[28px] h-[28px] rounded-full flex items-center justify-center text-[#c8c8c8] hover:text-white hover:bg-white/[0.08] cursor-pointer"
                >
                  <Mic className="w-[16px] h-[16px]" />
                </button>
              </HoverTip>
            )}
          </form>
        </div>

        <div className="px-4 pb-3 space-y-2">
          <div className="doit-seg grid-cols-4">
            {MODES.map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => window.DOIT?.setMode(m)}
                className={`doit-seg-btn ${mode === m ? 'is-active' : ''}`}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="text-[12px] leading-snug text-white/50">{MODE_DESC[mode]}</p>
          {annCount > 0 && (
            <button
              type="button"
              onClick={() => window.DOIT?.clearAnnotations()}
              className="doit-ghost inline-flex items-center gap-1"
            >
              <X className="w-3 h-3" />
              Clear {annCount} marker{annCount === 1 ? '' : 's'}
            </button>
          )}
        </div>

        <div className="overflow-y-auto px-4 pb-4 space-y-2">
          {snapshot?.lastReply?.text && (
            <div className="doit-card p-3.5">
              <div className="text-[13.5px] leading-[20px] text-[#f3f3f3] whitespace-pre-wrap">
                {snapshot.lastReply.text}
              </div>
            </div>
          )}

          {(snapshot?.tasks || []).length > 0 && (
            <div className="doit-card p-3.5 space-y-2">
              <div className="text-[13px] font-medium text-white">Recent tasks</div>
              {(snapshot?.tasks || []).slice(0, 6).map((task) => (
                <div key={task.id} className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="truncate text-white/85">{task.intent}</span>
                  <span className="shrink-0 text-white/45">{task.status.toLowerCase()}</span>
                </div>
              ))}
            </div>
          )}

          {!activeTask ? (
            <div className="doit-card p-3.5">
              <div className="text-[13px] font-medium text-white">Ready</div>
              <div className="mt-1 text-[12px] leading-relaxed text-white/50">
                Ask in the box, or click the character and type what you want done.
              </div>
            </div>
          ) : (
            <div className="doit-card p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-white truncate">{activeTask.intent}</span>
                <button type="button" onClick={() => window.DOIT?.stopAll()} className="doit-ghost h-[28px]">
                  Stop
                </button>
              </div>
              <div className="space-y-1.5">
                {activeTask.steps.map((step) => {
                  const done = step.status === 'COMPLETED' && !step.simulated
                  const fail = step.status === 'FAILED' || step.status === 'BLOCKED'
                  return (
                    <div key={step.id} className="flex items-center justify-between gap-2 text-[12px]">
                      <div className="flex items-center gap-2 min-w-0">
                        {done ? (
                          <Check className="w-3.5 h-3.5 text-white shrink-0" />
                        ) : (
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: fail ? '#f87171' : 'rgba(255,255,255,0.35)' }}
                          />
                        )}
                        <span className="truncate text-white/85">{step.title}</span>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
