import { useEffect, useState } from 'react'
import LoopVideo from '../../LoopVideo.jsx'
import { MEDIA } from '../../media.js'

const clips = [
  { clip: MEDIA.speak, label: 'Person talking to a laptop during setup' },
  { clip: MEDIA.form, label: 'Form filling on a laptop screen' },
  { clip: MEDIA.desktop, label: 'Desktop screen with an app open' }
]

export default function App() {
  const [clock, setClock] = useState(0)

  useEffect(() => {
    const start = performance.now()
    const id = setInterval(() => setClock((performance.now() - start) / 1000), 50)
    return () => clearInterval(id)
  }, [])

  const t = clock % 13.15
  const index = t < 3.4 ? 0 : t < 7.216667 ? 1 : 2

  return (
    <main>
      <section id="onboarding">
        <h1>
          <span>Effortless setup.</span>
          Masterful execution.
        </h1>
        <div className="columns">
          {['Consent First', 'Task Routing', 'Live Queue'].map((name, i) => (
            <div
              className={'demo ' + (index === i ? 'active' : '')}
              key={name}
              style={{ '--accent': ['#00c842', '#ffb719', '#ff4c06'][i] }}
            >
              <div className="panel">
                <div className="doit-video-card">
                  <LoopVideo clip={clips[i].clip} label={clips[i].label} />
                </div>
              </div>
              <div className="label">
                <span className="label-icon">{i === 0 ? '★' : i === 1 ? <span className="grid-icon">▪▪<br />▪▪<br />▪</span> : <span className="stack-icon">▱</span>}</span>
                <span>{name}</span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </main>
  )
}
