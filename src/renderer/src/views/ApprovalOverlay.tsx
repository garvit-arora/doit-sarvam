import React from 'react'
import { AskCard } from '../components/AskCard'
import type { RuntimeSnapshot } from '../../../../packages/shared/types'

interface ApprovalOverlayProps {
  snapshot: RuntimeSnapshot | null
}

export const ApprovalOverlay: React.FC<ApprovalOverlayProps> = ({ snapshot }) => {
  const approval = snapshot?.activeApproval
  if (!approval) return null

  return (
    <div className="w-full h-full flex items-end justify-end p-4">
      <AskCard approval={approval} />
    </div>
  )
}
