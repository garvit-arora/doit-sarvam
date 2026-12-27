import LoopVideo from '../../LoopVideo.jsx'
import { MEDIA } from '../../media.js'

export default function App() {
  return (
    <main id="api-keys">
      <section className="detail" aria-labelledby="section-title">
        <div className="panel">
          <LoopVideo clip={MEDIA.code} label="Developer working on a desktop computer" className="doit-video-fill" />
        </div>
        <div className="copy">
          <h1 id="section-title">Zero API Key Setup</h1>
          <p>You do not need an AI account or an API key. Download DOIT and start using it. The private keys stay on Bugg Off’s server, not on your computer.</p>
        </div>
      </section>
    </main>
  )
}
