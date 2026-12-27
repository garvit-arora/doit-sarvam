import LoopVideo from '../../LoopVideo.jsx'
import { MEDIA } from '../../media.js'

export default function App() {
  return (
    <main>
      <section id="watch-wallets">
        <div className="copy">
          <p className="eyebrow">Interruptible</p>
          <div className="intro">
            <h1>
              Move your mouse <span>and DOIT waits.</span>
            </h1>
            <p className="description">If you move the mouse, DOIT stops and waits. When you stop moving, it looks at the screen again and continues from where it left off.</p>
          </div>
          <ul>
            {['Pauses when you move', 'Looks at the screen again', 'Stops right away'].map((t) => (
              <li key={t}>
                <svg width="18" height="14" viewBox="0 0 18 14">
                  <path d="M1 6.76 6.33 12 17 1" stroke="currentColor" strokeWidth="2.25" fill="none" />
                </svg>
                <span>{t}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="panel">
          <div className="doit-video-card desktop-card">
            <LoopVideo clip={MEDIA.scroll} label="Hand moving a computer mouse" />
          </div>
        </div>
      </section>
    </main>
  )
}
