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
          <p>Speak or type follow-up tasks back-to-back without waiting for the first one to finish. DOIT queues them in order, tracks every step cleanly, and keeps your screen uncluttered.</p>
        </div>
      </section>
    </main>
  )
}
