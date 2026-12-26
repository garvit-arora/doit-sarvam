import React, { useEffect, useRef, useState } from 'react'
import { ArrowUp, X } from 'lucide-react'
import { HoverTip } from './HoverTip'
import type { ApprovalRequest } from '../../../../packages/shared/types'

function isYesNoOption(label: string): boolean {
  return /^(yes|no|yes,\s*continue|no,\s*stop|cancel|stop)$/i.test(label.trim())
}

function askPlaceholder(approval: ApprovalRequest): string {
  const custom = (approval.inputPlaceholder || '').trim()
  if (custom && !/say yes\s*\/\s*no/i.test(custom)) return custom
  return 'Type your answer'
}

export function AskCard({ approval }: { approval: ApprovalRequest }) {
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const danger = approval.severity === 'danger'
  const needsText = Boolean(approval.requiresTextInput)
  const options = (approval.options || []).filter((opt) => !isYesNoOption(opt))
  const reason = (approval.reason || '').trim()
  const showReason =
    Boolean(reason) &&
    !/^doit needs a decision before continuing\.?$/i.test(reason) &&
    reason !== approval.question

  useEffect(() => {
    setDraft('')
    void window.DOIT?.focusOrb?.()
    const id = window.setTimeout(() => inputRef.current?.focus(), 40)
    return () => window.clearTimeout(id)
  }, [approval.id])

  const submit = (approved: boolean, value?: string) => {
    window.DOIT?.replyApproval(approval.id, approved, value)
  }

  return (
    <div
      data-interactive="true"
      className={`doit-ask doit-reply-in ${danger ? 'is-error' : ''}`}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          submit(false)
        }
      }}
    >
      <div className="doit-ask-top">
        <div className="doit-ask-copy">
          <div className="doit-ask-question">{approval.question}</div>
          {showReason && <div className="doit-ask-reason">{reason}</div>}
        </div>
        <HoverTip label="Stop" side="left">
          <button
            type="button"
            onClick={() => submit(false)}
            className="doit-press w-[24px] h-[24px] rounded-full flex items-center justify-center text-white/45 hover:text-white hover:bg-white/[0.08] cursor-pointer shrink-0"
          >
            <X className="w-[13px] h-[13px]" />
          </button>
        </HoverTip>
      </div>

      {options.length > 0 && (
        <div className="doit-ask-options">
          {options.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => submit(true, opt)}
              className="h-[28px] px-2.5 rounded-full text-[12px] font-medium text-white/90 bg-white/[0.08] hover:bg-white/[0.14] cursor-pointer"
            >
              {opt}
            </button>
          ))}
        </div>
      )}

      {needsText ? (
        <form
          className="doit-ask-form"
          onSubmit={(e) => {
            e.preventDefault()
            const value = draft.trim()
            if (!value) return
            submit(true, value)
          }}
        >
          <input
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPointerDown={(e) => {
              e.stopPropagation()
              void window.DOIT?.focusOrb?.()
            }}
            placeholder={askPlaceholder(approval)}
            autoFocus
            className="doit-ask-input"
          />
          <HoverTip label="Send answer">
            <button
              type="submit"
              className="doit-press doit-send w-[30px] h-[30px] rounded-full flex items-center justify-center cursor-pointer shrink-0"
            >
              <ArrowUp className="w-[15px] h-[15px]" />
            </button>
          </HoverTip>
        </form>
      ) : (
        <div className="doit-ask-actions">
          <button
            type="button"
            onClick={() => submit(false)}
            className="h-[32px] px-3.5 rounded-full bg-white/[0.09] hover:bg-white/[0.16] text-[12.5px] font-semibold text-[#f3f4f6] cursor-pointer"
          >
            No
          </button>
          <button
            type="button"
            onClick={() => submit(true, draft.trim() || undefined)}
            className="h-[32px] px-3.5 rounded-full text-[12.5px] font-semibold cursor-pointer"
            style={{
              background: danger ? '#f87171' : '#f2f2f2',
              color: danger ? '#1a0505' : '#111111'
            }}
          >
            Yes
          </button>
        </div>
      )}
    </div>
  )
}
