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
          <p>Users never need to create an AI account or paste an API key. DOIT connects through Genome Labs’ developer-managed gateway with rate limits and quotas — keeping master secrets safely off users’ machines.</p>
        </div>
      </section>
    </main>
  )
}
