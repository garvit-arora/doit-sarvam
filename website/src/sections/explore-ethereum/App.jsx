import { useEffect, useState } from 'react'
import LoopVideo from '../../LoopVideo.jsx'
import { MEDIA } from '../../media.js'

const emojis = [1, 2, 3, 4, 5, 6, 7, 8, 9]
const colors = ['#9553f9', '#00c94d', '#008dff', '#008dff', '#ff4bb2', '#ffbf20', '#ff7212', '#ff4bb2', '#008dff']

function Caption({ name, children }) {
  return (
    <div className="caption">
      <h5>{name}</h5>
      <p>{children}</p>
    </div>
  )
}

export default function App() {
  const [time, setTime] = useState(0)
  useEffect(() => {
    const start = performance.now()
    const id = setInterval(() => setTime((performance.now() - start) / 1000), 80)
    return () => clearInterval(id)
  }, [])
  const cycle = time % 9
  const backup = cycle < 2.8 ? 0 : cycle < 6.8 ? 1 : 2
  const speed = cycle < 3 ? 0 : cycle < 6 ? 1 : 2
  const seconds = Math.max([54, 36, 15][speed], Math.round([60, 45, 20][speed] - (cycle % 3) * [2, 3, 2][speed]))
  const emoji = Math.floor(time / 1.1) % 9
  const step = cycle < 2.8 ? 0 : cycle < 4 ? 1 : cycle < 5.1 ? 2 : cycle < 7.8 ? 3 : 0
  return (
    <main>
      <section className="explore" id="features">
        <h1>
          Control Windows <span>in a whole new way.</span>
        </h1>
        <div className="grid">
          <article className="panel easy">
            <div className="easy-art">
              <LoopVideo clip={MEDIA.speak} label="Person speaking to a laptop" />
            </div>
            <Caption name="Easy">Speak or type what you need. DOIT opens apps, clicks buttons, and finishes the task.</Caption>
          </article>
          <article className="panel secure">
            <div className="secure-art">
              <div className={'backup state-' + backup}>
                <div>
                  {backup > 0 && <span className={backup === 1 ? 'spinner' : 'check'}>{backup === 2 ? '✓' : ''}</span>}
                  {['Pause On Move', 'Paused', 'Resumed'][backup]}
                </div>
              </div>
            </div>
            <Caption name="Secure">
              Your screen, your control.
              <br />
              Consent and approval at every stage.
            </Caption>
          </article>
          <article className="panel fast">
            <div className="fast-art">
              <div className="transaction">
                {['Listening', 'Acting', 'Verified'].map((label, i) => (
                  <div key={label} className={'transaction-row ' + (step > i ? 'done' : '')}>
                    <span className="node">{step > i ? '✓' : ''}</span>
                    <span>{label}</span>
                    <span className="date">{step > i ? 'Oct 8 2026 · 14:42' : ''}</span>
                  </div>
                ))}
              </div>
            </div>
            <Caption name="Fast">
              Window checks take about 14 ms.
              <br />
              Replies come back in about 165 ms.
            </Caption>
          </article>
          <article className="panel powerful">
            <div className="power-art">
              <div className="speed-card">
                <div className="ghost">
                  ate <span>ℹ</span>
                </div>
                <div className="speed-text" key={speed}>
                  <strong>{['Preview', 'Guide', 'Drive'][speed]}</strong>
                  <span>~ {seconds} Secs</span>
                </div>
                <div className="speed-icons">
                  {['◷', '●', '♨'].map((icon, i) => (
                    <span key={i} className={speed === i ? 'chosen' : ''}>
                      {icon}
                    </span>
                  ))}
                </div>
              </div>
            </div>
            <Caption name="Powerful">
              Switch between preview, guidance,
              <br />
              and full visual computer control.
            </Caption>
          </article>
          <article className="panel fun">
            <div className="fun-art">
              <div className="emoji-track" style={{ transform: `translateX(calc(50% - 36px - ${(emoji + 9) * 92}px))` }}>
                {[...emojis, ...emojis, ...emojis].map((n, i) => (
                  <div className={'emoji ' + (i === emoji + 9 ? 'active' : '')} key={i} style={{ background: colors[n - 1] }}>
                    <img src={'https://assets.21st.dev/42nd/studio/1aaf82099220a7571fc031ea2d9000b528951f6431813028af41bc02efbe7c70/assets/emoji-' + n + '.png'} alt="" />
                    {n === 8 && <img className="hat-bottom" src="https://assets.21st.dev/42nd/studio/1aaf82099220a7571fc031ea2d9000b528951f6431813028af41bc02efbe7c70/assets/emoji-10.png" alt="" />}
                  </div>
                ))}
              </div>
            </div>
            <Caption name="Fun">
              Peeks gently on the right edge.
              <br />
              Glides smoothly wherever you click.
            </Caption>
          </article>
        </div>
      </section>
    </main>
  )
}
