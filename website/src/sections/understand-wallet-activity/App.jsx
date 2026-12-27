import LoopVideo from '../../LoopVideo.jsx'
import { MEDIA } from '../../media.js'

export default function App() {
  return (
    <main>
      <section id="wallet-activity">
        <div className="copy">
          <p className="eyebrow">Transparent</p>
          <div className="intro">
            <h1>
              Desktop actions you <span>can always see.</span>
            </h1>
            <p className="description">You can see every click, shortcut, scroll, and typed line. A small status label shows what DOIT is doing.</p>
          </div>
          <ul>
            {['Visible Cursor Halo', 'Action Status Labels', 'Verified Evidence'].map((t) => (
              <li key={t}>
                <svg width="18" height="14" viewBox="0 0 18 14">
                  <path d="M1 6.76 6.33 12 17 1" fill="none" stroke="currentColor" strokeWidth="2.25" />
                </svg>
                <span>{t}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="visual">
          <div className="panel">
            <div className="doit-video-card desktop-card">
              <LoopVideo clip={MEDIA.typing} label="Hands typing and using a mouse" />
            </div>
          </div>
        </div>
      </section>
    </main>
  )
}
