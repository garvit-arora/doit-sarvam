import React, { useEffect, useState } from 'react'
import type { RuntimeSnapshot } from '../../../../packages/shared/types'

interface ApprovalOverlayProps {
  snapshot: RuntimeSnapshot | null
}

/**
 * Compact horizontal countdown confirmation pill matching Freefall's confirm overlay.
 */
export const ApprovalOverlay: React.FC<ApprovalOverlayProps> = ({ snapshot }) => {
  const approval = snapshot?.activeApproval
  const [secondsLeft, setSecondsLeft] = useState(30)

  useEffect(() => {
    setSecondsLeft(30)
    if (!approval) return
    const timer = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0))
    }, 1000)
    return () => clearInterval(timer)
  }, [approval?.id])

  if (!approval) return null

  const pct = (secondsLeft / 30) * 100
  const r = 11
  const circ = 2 * Math.PI * r

  return (
    <div className="w-full h-full flex items-center justify-center p-2">
      <div className="ff-pill h-[50px] px-2.5 rounded-full flex items-center gap-3 app-drag max-w-full">
        {/* Amber Circular Countdown Ring */}
        <div className="relative w-[28px] h-[28px] flex items-center justify-center shrink-0">
          <svg width="28" height="28" className="-rotate-90">
            <circle cx="14" cy="14" r={r} fill="none" stroke="rgba(245,165,36,0.22)" strokeWidth="2.5" />
            <circle
              cx="14"
              cy="14"
              r={r}
              fill="none"
              stroke="#f5a524"
              strokeWidth="2.5"
              strokeDasharray={circ}
              strokeDashoffset={circ * (1 - pct / 100)}
              strokeLinecap="round"
            />
          </svg>
          <span className="absolute text-[10.5px] font-bold text-[#f3f4f6] font-mono">
            {secondsLeft}
          </span>
        </div>

        {/* Concise action label */}
        <div className="flex items-center gap-1.5 text-[13px] min-w-0">
          <span className="font-semibold text-[#f3f4f6] truncate max-w-[165px]">
            {approval.question.replace(/^Allow:\s*/i, '').replace(/\?$/, '')}
          </span>
          <span className="text-[#8e939e] text-[12px] whitespace-nowrap">
            in {secondsLeft} s
          </span>
        </div>

        <span className="w-[1px] h-[20px] bg-white/[0.12] shrink-0" />

        <button
          type="button"
          onClick={() => window.DOIT?.replyApproval(approval.id, false)}
          className="app-no-drag h-[30px] px-3 rounded-full bg-white/[0.09] hover:bg-white/[0.16] text-[12.5px] font-semibold text-[#f3f4f6] cursor-pointer shrink-0"
        >
          Cancel
        </button>

        <button
          type="button"
          onClick={() => window.DOIT?.replyApproval(approval.id, true)}
          className="app-no-drag h-[30px] px-2.5 text-[12.5px] font-bold text-[#ec643f] hover:text-[#f47a57] cursor-pointer shrink-0"
        >
          Now
        </button>
      </div>
    </div>
  )
}
