import LoopVideo from '../../LoopVideo.jsx'
import { MEDIA } from '../../media.js'

export default function App() {
  return (
    <main>
      <section className="details" id="details">
        <div className="intro">
          <h1>Speed that matters.</h1>
          <p>DOIT is built to keep up while it works on your screen.</p>
        </div>
        <div className="feature">
          <div className="panel">
            <LoopVideo clip={MEDIA.typing} label="Hands typing and using a mouse" className="doit-video-fill" />
          </div>
          <div className="description">
            <h2>See what it is doing</h2>
            <p>A small floating label shows where DOIT is clicking, whether it is waiting, and when it pauses because you moved the mouse. You can click through it, so it stays out of the way.</p>
          </div>
        </div>
      </section>
    </main>
  )
}
