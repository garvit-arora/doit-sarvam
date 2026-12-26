import { useEffect, useRef, useState } from 'react'
import icons from './icons.json'
import LoopVideo from '../../LoopVideo.jsx'
import { MEDIA } from '../../media.js'

const labels = ['Chrome', 'Gmail', 'Notepad', 'Explorer', 'VS Code', 'Terminal']

function Play({ large = false }) {
  return (
    <svg width={large ? 63 : 26} height={large ? 70 : 28} viewBox="0 0 26 28" fill="none" aria-hidden="true">
      <path d="M4 5.3V18.7C4 21.03 6.54 22.47 8.54 21.27L19.71 14.57C21.65 13.41 21.65 10.59 19.71 9.43L8.54 2.73C6.54 1.53 4 2.97 4 5.3Z" fill="white" />
    </svg>
  )
}

function Demo({ onClose }) {
  const video = useRef(null)
  const [playing, setPlaying] = useState(false)
  const toggle = () => {
    if (video.current.paused) video.current.play().then(() => setPlaying(true)).catch(() => {})
    else {
      video.current.pause()
      setPlaying(false)
    }
  }
  useEffect(() => {
    const key = (e) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', key)
    const old = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', key)
      document.body.style.overflow = old
    }
  }, [onClose])
  return (
    <div className="overlay" onClick={onClose}>
      <div className="demo-card" role="dialog" aria-label="See visual execution" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <button className="close" aria-label="Close video" onClick={onClose}>
          <svg width="14" height="14" viewBox="0 0 14 14">
            <path d="M1 1L13 13M13 1L1 13" stroke="white" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
        <div className="player" onClick={toggle}>
          <video ref={video} src={MEDIA.desktop.src} poster={MEDIA.desktop.poster} preload="auto" playsInline onEnded={() => setPlaying(false)} />
          <div className={'play-state ' + (playing ? 'playing' : '')} aria-hidden="true">
            {playing ? (
              <svg width="48" height="60" viewBox="0 0 48 60">
                <rect x="8" y="10" width="10" height="40" rx="3" fill="white" />
                <rect x="30" y="10" width="10" height="40" rx="3" fill="white" />
              </svg>
            ) : (
              <Play large />
            )}
          </div>
        </div>
        <div className="video-meta">
          <span>See visual execution</span>
          <code>00:08s</code>
        </div>
      </div>
    </div>
  )
}

export default function App() {
  const [open, setOpen] = useState(false)
  const trigger = useRef(null)
  const close = () => {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }
  return (
    <main>
      <section className="nft-section" id="desktop-control" aria-label="Desktop control">
        <div className="copy">
          <p className="eyebrow">Native</p>
          <div className="intro">
            <h1>The best way to control every app.</h1>
            <p>Operate real desktop software like a fast human. DOIT sees what is on screen, moves the visible cursor, clicks real buttons, and types cleanly.</p>
          </div>
          <ul className="formats">
            {labels.map((label, i) => (
              <li key={label}>
                <span className="format-icon" dangerouslySetInnerHTML={{ __html: icons[i] }} />
                <span>{label}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="panel">
          <div className="doit-video-card desktop-card">
            <LoopVideo clip={MEDIA.desktop} label="Person browsing on a desktop computer" />
          </div>
        </div>
      </section>
      {open && <Demo onClose={close} />}
    </main>
  )
}
