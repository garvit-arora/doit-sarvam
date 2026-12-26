import React from 'react'
import type { RuntimeSnapshot } from '../../../../packages/shared/types'

interface CursorOverlayProps {
  snapshot: RuntimeSnapshot | null
}

/**
 * Full-screen click-through Skydive-style companion cursor overlay.
 * Smoothly glides across the desktop to real target coordinates with a soft blue
 * halo, expanding click ripple, and concise action pill — never blocks real clicks.
 */
export const CursorOverlay: React.FC<CursorOverlayProps> = ({ snapshot }) => {
  const target = snapshot?.cursorTarget
  const annotations = snapshot?.annotations || []

  if ((!target || !target.active) && annotations.length === 0) return null

  return (
    <div className="fixed inset-0 pointer-events-none overflow-hidden bg-transparent">
      {/* Persistent / auto-expiring visual guidance annotations */}
      {annotations.map((ann) => {
        const left = `${ann.x * 100}%`
        const top = `${ann.y * 100}%`

        if (ann.kind === 'circle') {
          return (
            <div
              key={ann.id}
              className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-1.5"
              style={{ left, top }}
            >
              <div
                className="w-[54px] h-[54px] rounded-full border-[3px]"
                style={{
                  borderColor: ann.color,
                  boxShadow: `0 0 18px ${ann.color}66`
                }}
              />
              {ann.label && (
                <div
                  className="px-2.5 py-1 rounded-full text-[11.5px] font-semibold text-white whitespace-nowrap shadow-lg"
                  style={{
                    backgroundColor: 'rgba(20, 22, 26, 0.92)',
                    border: `1px solid ${ann.color}`
                  }}
                >
                  {ann.label}
                </div>
              )}
            </div>
          )
        }

        if (ann.kind === 'arrow') {
          const x1 = ann.x * 100
          const y1 = ann.y * 100
          const x2 = (ann.x2 ?? Math.min(0.95, ann.x + 0.08)) * 100
          const y2 = (ann.y2 ?? Math.max(0.05, ann.y - 0.06)) * 100
          return (
            <div key={ann.id} className="fixed inset-0 pointer-events-none">
              <svg className="w-full h-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">
                <defs>
                  <marker
                    id={`arrow-${ann.id}`}
                    viewBox="0 0 10 10"
                    refX="7"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 10 5 L 0 9 z" fill={ann.color} />
                  </marker>
                </defs>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={ann.color}
                  strokeWidth="0.45"
                  strokeLinecap="round"
                  markerEnd={`url(#arrow-${ann.id})`}
                  style={{ filter: `drop-shadow(0 0 6px ${ann.color})` }}
                />
              </svg>
              {ann.label && (
                <div
                  className="absolute -translate-x-1/2 -translate-y-full px-2.5 py-1 rounded-full text-[11.5px] font-semibold text-white whitespace-nowrap shadow-xl"
                  style={{
                    left: `${x1}%`,
                    top: `${y1}%`,
                    backgroundColor: '#000000',
                    border: `1.5px solid ${ann.color}`
                  }}
                >
                  {ann.label}
                </div>
              )}
            </div>
          )
        }

        if (ann.kind === 'rect') {
          return (
            <div
              key={ann.id}
              className="absolute rounded-[10px] border-[2.5px]"
              style={{
                left,
                top,
                width: `${(ann.width || 0.14) * 100}%`,
                height: `${(ann.height || 0.08) * 100}%`,
                borderColor: ann.color,
                boxShadow: `0 0 14px ${ann.color}44`
              }}
            >
              {ann.label && (
                <span
                  className="absolute -top-6 left-0 px-2 py-0.5 rounded text-[11px] font-semibold text-white whitespace-nowrap"
                  style={{ backgroundColor: ann.color }}
                >
                  {ann.label}
                </span>
              )}
            </div>
          )
        }

        return (
          <div
            key={ann.id}
            className="absolute -translate-x-1/2 -translate-y-1/2 px-2.5 py-1 rounded-full text-[12px] font-semibold text-white whitespace-nowrap shadow-lg"
            style={{
              left,
              top,
              backgroundColor: 'rgba(20, 22, 26, 0.92)',
              border: `1.5px solid ${ann.color}`
            }}
          >
            {ann.label}
          </div>
        )
      })}

      {/* Skydive-style gliding on-screen agent cursor */}
      {target && target.active && (
        <div
          className="absolute flex items-start gap-1.5"
          style={{
            left: `${target.x * 100}%`,
            top: `${target.y * 100}%`,
            willChange: 'left, top',
            transition: 'left 260ms cubic-bezier(0.16, 1, 0.3, 1), top 260ms cubic-bezier(0.16, 1, 0.3, 1)'
          }}
        >
          {/* Smooth breathing blue halo + crisp dark arrow cursor */}
          <div className="relative -translate-x-[6px] -translate-y-[4px]">
            <span
              className="absolute -inset-3 rounded-full cursor-breathe pointer-events-none"
              style={{ backgroundColor: 'rgba(56, 189, 248, 0.28)' }}
            />
            <span
              className="absolute -inset-2 rounded-full pointer-events-none"
              style={{
                background: 'radial-gradient(circle, rgba(125,211,252,0.75) 0%, rgba(37,99,235,0.28) 65%, transparent 100%)'
              }}
            />
            <svg width="26" height="26" viewBox="0 0 32 32" className="relative z-10 drop-shadow-lg">
              <path
                d="M5 3L25 13.5C26.7 14.4 26.5 16.8 24.7 17.4L17.4 19.7L14.9 27.1C14.3 28.9 11.8 28.8 11.2 27L4.4 5.5C3.9 3.9 3.5 2.2 5 3Z"
                fill="#0f172a"
                stroke="#e0f2fe"
                strokeWidth="2"
                strokeLinejoin="round"
              />
            </svg>
          </div>

          <div
            className="px-2.5 py-1 rounded-full text-[11.5px] font-medium text-white whitespace-nowrap mt-1 shadow-xl"
            style={{
              backgroundColor: '#000000',
              border: '1px solid rgba(255, 255, 255, 0.14)'
            }}
          >
            {target.label}
          </div>
        </div>
      )}
    </div>
  )
}
