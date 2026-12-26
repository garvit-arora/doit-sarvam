import React from 'react'

export function Toggle({
  checked,
  onChange,
  label
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`doit-toggle ${checked ? 'is-on' : ''}`}
    >
      <span className="doit-toggle-knob" />
    </button>
  )
}

export function ToggleRow({
  label,
  hint,
  checked,
  onChange
}: {
  label: string
  hint?: string
  checked: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <div className="doit-setting-row">
      <div className="min-w-0">
        <div className="doit-setting-label">{label}</div>
        {hint && <div className="doit-setting-hint">{hint}</div>}
      </div>
      <Toggle checked={checked} onChange={onChange} label={label} />
    </div>
  )
}
