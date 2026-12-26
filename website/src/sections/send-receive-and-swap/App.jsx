import { useEffect, useRef, useState } from 'react'
import LoopVideo from '../../LoopVideo.jsx'
import { MEDIA } from '../../media.js'

const clips = [
  { clip: MEDIA.speak, label: 'Person speaking to a laptop' },
  { clip: MEDIA.form, label: 'Laptop screen showing a form being filled' },
  { clip: MEDIA.email, label: 'Laptop screen showing an email being written' }
]

export default function App() {
  const root = useRef(null)
  const [clock, setClock] = useState(0)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.2 })
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!visible) return
    const start = performance.now() - clock
    const timer = setInterval(() => setClock(performance.now() - start), 80)
    return () => clearInterval(timer)
  }, [visible])

  const active = Math.floor((clock % 14066) / 4688.666)

  return (
    <main>
      <section ref={root} id="send-receive-swap">
        <h1>
          <span>Speak, capture, execute.</span>
          All in one place.
        </h1>
        <div className="columns">
          {['Speak', 'Listen', 'Execute'].map((name, i) => (
            <div className={'column col-' + i + (active === i ? ' active' : '')} key={name}>
              <div className="panel">
                <div className="doit-video-card">
                  <LoopVideo clip={clips[i].clip} label={clips[i].label} />
                </div>
              </div>
              <div className="label">
                <span className="badge">{['➤', '↓', '⟳'][i]}</span>
                {name}
              </div>
            </div>
          ))}
        </div>
      </section>
    </main>
  )
}
