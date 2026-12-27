import LoopVideo from '../../LoopVideo.jsx'
import { MEDIA } from '../../media.js'

export default function App() {
  return (
    <main className="section-layout">
      <section id="queue" aria-labelledby="wallet-heading">
        <div className="panel" aria-label="Desktop work continuing across queued tasks">
          <LoopVideo clip={MEDIA.desktop} label="Desktop screen with an app open" className="doit-video-fill" />
        </div>
        <div className="copy">
          <h1 id="wallet-heading">Queue Multiple Tasks</h1>
          <p>You can give the next task before the first one finishes. DOIT lines them up, works through them in order, and keeps the screen easy to follow.</p>
        </div>
      </section>
    </main>
  )
}
