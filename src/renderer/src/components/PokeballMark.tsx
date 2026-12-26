import React from 'react'

interface PokeballMarkProps {
  size?: number
  opening?: boolean
  speaking?: boolean
}

export const PokeballMark: React.FC<PokeballMarkProps> = ({
  size = 46,
  opening = false,
  speaking = false
}) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      className={opening ? 'pokeball-wobble' : undefined}
      style={{
        filter: speaking
          ? 'drop-shadow(0 0 10px rgba(255,255,255,0.45))'
          : 'drop-shadow(0 6px 14px rgba(0,0,0,0.45))',
        transition: 'filter 180ms ease'
      }}
      aria-hidden="true"
    >
      {/* Outer ring */}
      <circle cx="50" cy="50" r="46" fill="#111827" />
      {/* Top red hemisphere */}
      <path d="M8 46 A42 42 0 0 1 92 46 Z" fill="#ef4444" />
      {/* Subtle glossy highlight */}
      <path
        d="M20 38 A31 31 0 0 1 48 14"
        fill="none"
        stroke="rgba(255,255,255,0.45)"
        strokeWidth="6"
        strokeLinecap="round"
      />
      {/* Bottom white hemisphere */}
      <path d="M8 54 A42 42 0 0 0 92 54 Z" fill="#f8fafc" />
      {/* Center band */}
      <rect x="6" y="45" width="88" height="10" fill="#111827" />
      {/* Center button */}
      <circle cx="50" cy="50" r="15" fill="#111827" />
      <circle
        cx="50"
        cy="50"
        r="10"
        fill={speaking ? '#e8e8e8' : '#f8fafc'}
        style={{ transition: 'fill 160ms ease' }}
      />
      <circle
        cx="50"
        cy="50"
        r="5.5"
        fill={speaking ? '#e0f2fe' : '#e2e8f0'}
      />
    </svg>
  )
}
