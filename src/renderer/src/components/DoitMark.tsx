import React, { useId } from 'react'

export type DoitLogoMode = 'idle' | 'speaking' | 'working' | 'paused' | 'error'

interface DoitMarkProps {
  size?: number
  state?: DoitLogoMode | 'listening' | 'thinking' | 'done'
  speaking?: boolean
  className?: string
}

/**
 * Animated glassmorphic two-color DOIT emblem:
 * - Whitish frosted glass (pearl white + cool silver) with gentle orbit when quiet
 * - Bluish luminous glass (sky cyan + cobalt) with counter-rotating arcs & pulsing core when speaking
 */
export const DoitMark: React.FC<DoitMarkProps> = ({
  size = 28,
  state = 'idle',
  speaking = false,
  className = ''
}) => {
  const uid = useId().replace(/:/g, '')
  const isBluish = speaking || state === 'listening' || state === 'thinking' || state === 'working'
  const isPaused = state === 'paused'
  const isError = state === 'error'

  const c1Top = isError ? '#fca5a5' : isPaused ? '#fde68a' : isBluish ? '#7dd3fc' : '#ffffff'
  const c1Bot = isError ? '#ef4444' : isPaused ? '#f59e0b' : isBluish ? '#0ea5e9' : '#e2e8f0'
  const c2Top = isError ? '#dc2626' : isPaused ? '#d97706' : isBluish ? '#3b82f6' : '#cbd5e1'
  const c2Bot = isError ? '#7f1d1d' : isPaused ? '#78350f' : isBluish ? '#1d4ed8' : '#64748b'
  const rim = isError
    ? 'rgba(254,202,202,0.8)'
    : isPaused
    ? 'rgba(253,230,138,0.8)'
    : isBluish
    ? 'rgba(186,230,253,0.9)'
    : 'rgba(255,255,255,0.75)'
  const glow = isError
    ? 'rgba(239,68,68,0.5)'
    : isPaused
    ? 'rgba(245,158,11,0.45)'
    : isBluish
    ? 'rgba(56,189,248,0.72)'
    : 'rgba(248,250,252,0.34)'

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      className={`transition-all duration-200 ${className}`}
      style={{
        background: 'transparent',
        filter: `drop-shadow(0 0 ${isBluish ? 14 : 6}px ${glow})`
      }}
      aria-label="DOIT"
    >
      <defs>
        <linearGradient id={`g1-${uid}`} x1="20" y1="3" x2="36" y2="37" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={c1Top} stopOpacity="0.98" />
          <stop offset="100%" stopColor={c1Bot} stopOpacity="0.72" />
        </linearGradient>
        <linearGradient id={`g2-${uid}`} x1="4" y1="5" x2="20" y2="37" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={c2Top} stopOpacity="0.86" />
          <stop offset="100%" stopColor={c2Bot} stopOpacity="0.62" />
        </linearGradient>
        <radialGradient id={`sheen-${uid}`} cx="36%" cy="24%" r="58%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.75" />
          <stop offset="60%" stopColor="#ffffff" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Outer rotating two-tone glass ring */}
      <g className={isBluish ? 'doit-arc-active' : 'doit-arc-idle'}>
        <path
          d="M20 4C11.163 4 4 11.163 4 20C4 28.837 11.163 36 20 36V28.2C15.471 28.2 11.8 24.529 11.8 20C11.8 15.471 15.471 11.8 20 11.8V4Z"
          fill={`url(#g2-${uid})`}
          stroke={rim}
          strokeWidth="0.95"
        />
        <path
          d="M20 4C28.837 4 36 11.163 36 20C36 28.837 28.837 36 20 36V28.2C24.529 28.2 28.2 24.529 28.2 20C28.2 15.471 24.529 11.8 20 11.8V4Z"
          fill={`url(#g1-${uid})`}
          stroke={rim}
          strokeWidth="0.95"
        />
      </g>

      {/* Inner counter-rotating accent arc when speaking/working */}
      {isBluish && (
        <g className="doit-arc-rev">
          <circle
            cx="20"
            cy="20"
            r="10.2"
            stroke={rim}
            strokeWidth="1.5"
            strokeDasharray="16 20"
            strokeLinecap="round"
          />
        </g>
      )}

      {/* Specular frosted dome overlay */}
      <circle cx="20" cy="20" r="15.2" fill={`url(#sheen-${uid})`} />

      {/* Center pulsing glass orb core */}
      <circle
        cx="20"
        cy="20"
        r={isBluish ? 5.2 : 4.2}
        fill={`url(#g1-${uid})`}
        stroke={rim}
        strokeWidth="0.9"
        className={isBluish ? 'doit-core-live' : ''}
      />
    </svg>
  )
}
