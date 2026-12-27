import React, { useEffect, useMemo, useState } from 'react'
import { Mic, Monitor, Square, X } from 'lucide-react'
import { DoitMark } from './DoitMark'
import { HoverTip } from './HoverTip'

const SAMPLE_FORMS = [
  { name: 'Meera Shah', email: 'meera.shah@example.com', city: 'Pune' },
  { name: 'Rohan Iyer', email: 'rohan.iyer@example.com', city: 'Kochi' },
  { name: 'Ananya Das', email: 'ananya.das@example.com', city: 'Jaipur' },
  { name: 'Kabir Khan', email: 'kabir.khan@example.com', city: 'Indore' }
]

export function looksLikeFillForm(text: string): boolean {
  return /\b(fill|bhar|bharo|bhar do)\b.{0,24}\b(form|details|fields)\b|\bform\b.{0,16}\b(fill|bhar)/i.test(
    text.trim()
  )
}

function SharpToggle({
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
      className={`doit-onboard-toggle ${checked ? 'is-on' : ''}`}
    >
      <span />
    </button>
  )
}

export function OnboardingCard({
  step,
  micAllowed,
  screenAllowed,
  launchAtStartup,
  speakReplies,
  heard,
  listening,
  onClose,
  onBack,
  onSkip,
  onContinue,
  onMicAccess,
  onScreenAccess,
  onWindowsMicSettings,
  onToggleStartup,
  onToggleSpeak,
  onSpeak,
  onDemoFilled
}: {
  step: number
  micAllowed: boolean
  screenAllowed: boolean
  launchAtStartup: boolean
  speakReplies: boolean
  heard: string
  listening: boolean
  onClose: () => void
  onBack: () => void
  onSkip: () => void
  onContinue: () => void
  onMicAccess: (granted: boolean) => void
  onScreenAccess: (granted: boolean) => void
  onWindowsMicSettings: () => void
  onToggleStartup: () => void
  onToggleSpeak: () => void
  onSpeak: () => void
  onDemoFilled: () => void
}) {
  const [typed, setTyped] = useState('')
  const [form, setForm] = useState({ name: '', email: '', city: '' })
  const [filling, setFilling] = useState(false)
  const [filled, setFilled] = useState(false)
  const sample = useMemo(() => SAMPLE_FORMS[Math.floor(Math.random() * SAMPLE_FORMS.length)], [])

  const fillForm = () => {
    if (filling || filled) return
    setFilling(true)
    window.setTimeout(() => setForm((prev) => ({ ...prev, name: sample.name })), 180)
    window.setTimeout(() => setForm((prev) => ({ ...prev, email: sample.email })), 520)
    window.setTimeout(() => {
      setForm((prev) => ({ ...prev, city: sample.city }))
      setFilling(false)
      setFilled(true)
      onDemoFilled()
    }, 860)
  }

  useEffect(() => {
    if (step !== 2 || !heard) return
    if (looksLikeFillForm(heard)) fillForm()
  }, [heard, step])

  const title =
    step === 0 ? 'Welcome to DOIT' : step === 1 ? 'Allow access' : step === 2 ? 'Try a task' : 'Ready to start'
  const action = step === 3 ? 'Start' : step === 2 && !filled ? 'Fill form' : 'Continue'
  const canContinue = step !== 2 || filled

  return (
    <div key={step} role="dialog" aria-modal="true" aria-labelledby="doit-onboarding-title" data-interactive="true" className={`doit-onboard ${step === 0 ? 'doit-onboard-welcome' : ''}`}>
      {step === 0 && (
        <div className="doit-onboard-preview" aria-hidden="true">
          <div className="doit-onboard-preview-pill">
            <span>Ask DOIT</span>
            <Mic size={18} />
            <span className="doit-onboard-preview-stop"><Square size={12} fill="currentColor" /></span>
          </div>
          <DoitMark size={64} />
        </div>
      )}
      <div className="doit-onboard-head doit-onboard-fade">
        <div>
          <h1 id="doit-onboarding-title" className="doit-onboard-title">{title}</h1>
          {step !== 0 && <div className="doit-onboard-steps" aria-label={`Step ${step + 1} of 4`}>
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className={i === step ? 'is-active' : ''} />
            ))}
          </div>}
        </div>
        <HoverTip label="Close" side="left">
          <button type="button" aria-label="Close setup" onClick={onClose} className="doit-onboard-close">
            <X className="w-4 h-4" />
          </button>
        </HoverTip>
      </div>

      {step === 0 && (
        <div className="doit-onboard-body doit-onboard-fade">
          <div className="doit-onboard-copy">
            Speak or type to open apps, get answers, and work on your Windows PC.
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="doit-onboard-body doit-onboard-fade">
          <div className="doit-onboard-line doit-onboard-split">
            <div className="flex items-start gap-3 min-w-0">
              <Mic className="w-4 h-4 mt-1 text-white/70 shrink-0" />
              <div>
                <div className="doit-onboard-label">Microphone</div>
                <div className="doit-onboard-hint">Used when you talk to DOIT.</div>
              </div>
            </div>
            <SharpToggle checked={micAllowed} onChange={onMicAccess} label="Allow microphone access" />
          </div>
          <button type="button" className="doit-onboard-btn self-start" onClick={onWindowsMicSettings}>
            Open Windows microphone settings
          </button>
          <div className="doit-onboard-line doit-onboard-split">
            <div className="flex items-start gap-3 min-w-0">
              <Monitor className="w-4 h-4 mt-1 text-white/70 shrink-0" />
              <div>
                <div className="doit-onboard-label">Screen</div>
                <div className="doit-onboard-hint">Lets DOIT see the window it is working on.</div>
              </div>
            </div>
            <SharpToggle checked={screenAllowed} onChange={onScreenAccess} label="Allow screen capture" />
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="doit-onboard-body doit-onboard-fade">
          <div className="doit-onboard-copy">
            Say <span className="text-white">fill the form</span>. DOIT will fill it with sample details.
          </div>
          <label className="doit-onboard-field">
            <span>Name</span>
            <input value={form.name} readOnly placeholder="Waiting" />
          </label>
          <label className="doit-onboard-field">
            <span>Email</span>
            <input value={form.email} readOnly placeholder="Waiting" />
          </label>
          <label className="doit-onboard-field">
            <span>City</span>
            <input value={form.city} readOnly placeholder="Waiting" />
          </label>
          <div className="doit-onboard-speak">
            <button type="button" onClick={onSpeak} className="doit-onboard-btn">
              <Mic className="w-3.5 h-3.5" />
              {listening ? 'Listening' : 'Speak'}
            </button>
            <form
              className="flex-1"
              onSubmit={(e) => {
                e.preventDefault()
                if (looksLikeFillForm(typed)) fillForm()
                setTyped('')
              }}
            >
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return
                  e.preventDefault()
                  if (looksLikeFillForm(typed)) fillForm()
                  setTyped('')
                }}
                placeholder="Or type fill the form"
                className="doit-onboard-input"
              />
            </form>
          </div>
          {heard && !filled && <div className="doit-onboard-hint">Heard: {heard}</div>}
          {filled && <div className="doit-onboard-copy">Form filled. You can start using DOIT.</div>}
        </div>
      )}

      {step === 3 && (
        <div className="doit-onboard-body doit-onboard-fade">
          <div className="doit-onboard-line doit-onboard-split">
            <div>
              <div className="doit-onboard-label">Start with Windows</div>
              <div className="doit-onboard-hint">Open DOIT after you sign in.</div>
            </div>
            <SharpToggle checked={launchAtStartup} onChange={onToggleStartup} label="Start with Windows" />
          </div>
          <div className="doit-onboard-line doit-onboard-split">
            <div>
              <div className="doit-onboard-label">Speak answers</div>
              <div className="doit-onboard-hint">You can change this later in Settings.</div>
            </div>
            <SharpToggle checked={speakReplies} onChange={onToggleSpeak} label="Speak answers" />
          </div>
        </div>
      )}

      <div className="doit-onboard-foot doit-onboard-fade">
        <button type="button" onClick={step === 0 ? onSkip : onBack} className="doit-onboard-btn">
          {step === 0 ? 'Skip' : 'Back'}
        </button>
        <button
          type="button"
          onClick={() => {
            if (step === 2 && !filled) {
              fillForm()
              return
            }
            if (canContinue) onContinue()
          }}
          className="doit-onboard-btn is-primary"
        >
          {action}
        </button>
      </div>
    </div>
  )
}
