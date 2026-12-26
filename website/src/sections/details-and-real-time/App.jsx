import LoopVideo from '../../LoopVideo.jsx'
import { MEDIA } from '../../media.js'

export default function App() {
  return (
    <main>
      <section className="details" id="details">
        <div className="intro">
          <h1>Speed that matters.</h1>
          <p>Every millisecond counts when an agent drives your screen.</p>
        </div>
        <div className="feature">
          <div className="panel">
            <LoopVideo clip={MEDIA.typing} label="Hands typing and using a mouse" className="doit-video-fill" />
          </div>
          <div className="description">
            <h2>Observe In Real-Time</h2>
            <p>Watch live cursor targets, execution modes, verification outcomes, and instant pause-on-interrupt updates directly inside a click-through floating pill — zero bloated dashboards.</p>
          </div>
        </div>
      </section>
    </main>
  )
}
