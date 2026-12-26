import React from 'react'

export function HoverTip({
  label,
  children,
  side = 'top'
}: {
  label: string
  children: React.ReactNode
  side?: 'top' | 'bottom' | 'left'
}) {
  return (
    <span className={`doit-tip-wrap doit-tip-${side}`}>
      {children}
      <span className="doit-tip" role="tooltip">
        {label}
      </span>
    </span>
  )
}
