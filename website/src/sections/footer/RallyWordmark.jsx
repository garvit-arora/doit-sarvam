import { useEffect, useRef } from 'react'

const STROKE = 32
const BALL_R = 18
const GRAVITY = 1430
const TAP_SPEED = 855
const WALL_E = 0.7
const LETTER_E = 0.68
const FRICTION = 0.18
const MASS = 12
const INERTIA = 6 * 90 * 90
const ANG_K = INERTIA * Math.pow(2 * Math.PI * 1.2, 2)
const ANG_C = 2 * 0.12 * INERTIA * (2 * Math.PI * 1.2)
const LIN_K = MASS * Math.pow(2 * Math.PI * 4, 2)
const LIN_C = 2 * 0.3 * MASS * (2 * Math.PI * 4)
const MAX_TH = 0.55

function arc(cx, cy, r, a0, a1) {
  const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / 3))
  const out = []
  for (let i = 0; i <= n; i++) {
    const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180
    out.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r })
  }
  return out
}

const P = (x, y) => ({ x, y })

function glyph(ch) {
  switch (ch) {
    case 'd':
      return {
        strokes: [
          [P(24, -347), P(24, 0)],
          arc(24, -173.5, 173.5, -90, 90)
        ],
        pivot: P(110, 0),
        width: 214
      }
    case 'o':
      return { strokes: [arc(173.5, -173.5, 173.5, -90, 270)], pivot: P(173.5, -173.5), width: 347 }
    case 'i':
      return {
        strokes: [[P(16, -347), P(16, 0)]],
        pivot: P(16, 0),
        width: 32
      }
    case 't':
      return {
        strokes: [
          [P(104, -347), P(104, 0)],
          [P(0, -347), P(208, -347)]
        ],
        pivot: P(104, 0),
        width: 208
      }
    default:
      return null
  }
}

function layoutWord(word) {
  const bodies = []
  let x = 0
  for (const raw of word.toLowerCase()) {
    const g = glyph(raw)
    if (!g) continue
    if (bodies.length) x += 34
    const strokes = g.strokes.map((s) => s.map((p) => P(p.x + x, p.y)))
    const all = strokes.flat()
    bodies.push({
      ch: raw,
      strokes,
      pivot: P(g.pivot.x + x, g.pivot.y),
      minX: Math.min(...all.map((p) => p.x)),
      maxX: Math.max(...all.map((p) => p.x)),
      minY: Math.min(...all.map((p) => p.y)),
      maxY: Math.max(...all.map((p) => p.y)),
      th: 0,
      w: 0,
      dx: 0,
      dy: 0,
      vx: 0,
      vy: 0
    })
    x += g.width
  }
  const minX = bodies.length ? Math.min(...bodies.map((b) => b.minX)) - STROKE / 2 : 0
  const maxX = bodies.length ? Math.max(...bodies.map((b) => b.maxX)) + STROKE / 2 : 1
  const minY = bodies.length ? Math.min(...bodies.map((b) => b.minY)) - STROKE / 2 : -1
  const maxY = bodies.length ? Math.max(...bodies.map((b) => b.maxY)) + STROKE / 2 : 0
  return { bodies, minX, maxX, minY, maxY }
}

function restSpot(bodies) {
  const first = bodies[0]
  return first ? P((first.minX + first.maxX) / 2, first.minY - STROKE / 2 - BALL_R) : P(0, -BALL_R)
}

function makeWorld(word) {
  const { bodies, minX, maxX, minY } = layoutWord(word)
  const home = restSpot(bodies)
  return {
    bodies,
    bx: home.x,
    by: home.y,
    bvx: 0,
    bvy: 0,
    alive: true,
    fade: 1,
    t: 0,
    respawnAt: 0,
    restTime: 0,
    touching: false,
    cradle: home,
    walls: { l: minX - 40, r: maxX + 40, t: minY - 600, b: 60 },
    wobble: true,
    ghost: { active: false, taps: 0, plan: 6, idle: 0, cycle: 0, aim: 0 }
  }
}

function closest(px, py, ax, ay, bx, by) {
  const ex = bx - ax
  const ey = by - ay
  const l2 = ex * ex + ey * ey
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * ex + (py - ay) * ey) / l2)) : 0
  return P(ax + ex * t, ay + ey * t)
}

function toWorld(b, p) {
  const c = Math.cos(b.th)
  const s = Math.sin(b.th)
  const x = p.x - b.pivot.x
  const y = p.y - b.pivot.y
  return P(b.pivot.x + b.dx + x * c - y * s, b.pivot.y + b.dy + x * s + y * c)
}

function toLocal(b, p) {
  const c = Math.cos(b.th)
  const s = Math.sin(b.th)
  const x = p.x - b.pivot.x - b.dx
  const y = p.y - b.pivot.y - b.dy
  return P(b.pivot.x + x * c + y * s, b.pivot.y - x * s + y * c)
}

function tap(w, px, py) {
  if (!w.alive) return false
  const up = Math.min(1400, TAP_SPEED + 0.35 * Math.max(0, w.bvy))
  const side = Math.max(-1.6, Math.min(1.6, (w.bx - px) / BALL_R))
  w.bvy = -up
  w.bvx = w.bvx * 0.6 + side * 260
  w.by = Math.min(w.by, py + BALL_R) - 1
  w.restTime = 0
  return true
}

function hitsBall(w, px, py, slop) {
  return w.alive && Math.hypot(px - w.bx, py - w.by) <= BALL_R + slop
}

function collide(w, b) {
  const reach = BALL_R + STROKE / 2
  const lp = toLocal(b, P(w.bx, w.by))
  if (lp.x < b.minX - reach || lp.x > b.maxX + reach || lp.y < b.minY - reach || lp.y > b.maxY + reach) return false
  let best = Infinity
  let bc = lp
  for (const s of b.strokes) {
    for (let i = 0; i < s.length - 1; i++) {
      const c = closest(lp.x, lp.y, s[i].x, s[i].y, s[i + 1].x, s[i + 1].y)
      const d = (lp.x - c.x) * (lp.x - c.x) + (lp.y - c.y) * (lp.y - c.y)
      if (d < best) {
        best = d
        bc = c
      }
    }
  }
  const d = Math.sqrt(best)
  if (d >= reach) return false
  const cs = Math.cos(b.th)
  const sn = Math.sin(b.th)
  const nlx = d > 1e-6 ? (lp.x - bc.x) / d : 0
  const nly = d > 1e-6 ? (lp.y - bc.y) / d : -1
  const nx = nlx * cs - nly * sn
  const ny = nlx * sn + nly * cs
  const pen = reach - d
  w.bx += nx * pen
  w.by += ny * pen
  const cw = toWorld(b, bc)
  const rx = cw.x + nx * (STROKE / 2) - (b.pivot.x + b.dx)
  const ry = cw.y + ny * (STROKE / 2) - (b.pivot.y + b.dy)
  const free = w.wobble ? 1 : 0
  const gvx = (b.vx - b.w * ry) * free
  const gvy = (b.vy + b.w * rx) * free
  const relx = w.bvx - gvx
  const rely = w.bvy - gvy
  const vn = relx * nx + rely * ny
  if (vn < 0) {
    const rn = rx * ny - ry * nx
    const inv = 1 + free * (1 / MASS + (rn * rn) / INERTIA)
    const e = vn < -90 ? LETTER_E : 0
    const j = (-(1 + e) * vn) / inv
    w.bvx += j * nx
    w.bvy += j * ny
    if (free) {
      b.vx -= (j * nx) / MASS
      b.vy -= (j * ny) / MASS
      b.w -= (rn * j) / INERTIA
    }
    const tx = -ny
    const ty = nx
    const vt = relx * tx + rely * ty
    const rt = rx * ty - ry * tx
    const invT = 1 + free * (1 / MASS + (rt * rt) / INERTIA)
    const jt = Math.max(-FRICTION * j, Math.min(FRICTION * j, -vt / invT))
    w.bvx += jt * tx
    w.bvy += jt * ty
    if (free) {
      b.vx -= (jt * tx) / MASS
      b.vy -= (jt * ty) / MASS
      b.w -= (rt * jt) / INERTIA
    }
  }
  return true
}

function step(w, dt) {
  w.t += dt
  for (const b of w.bodies) {
    if (!w.wobble) {
      b.th = b.w = b.dx = b.dy = b.vx = b.vy = 0
      continue
    }
    b.w += ((-ANG_K * b.th - ANG_C * b.w) / INERTIA) * dt
    b.th = Math.max(-MAX_TH, Math.min(MAX_TH, b.th + b.w * dt))
    b.vx += ((-LIN_K * b.dx - LIN_C * b.vx) / MASS) * dt
    b.vy += ((-LIN_K * b.dy - LIN_C * b.vy) / MASS) * dt
    b.dx += b.vx * dt
    b.dy += b.vy * dt
  }
  if (!w.alive) {
    if (w.t >= w.respawnAt) {
      w.alive = true
      w.fade = 0
      w.restTime = 0
      if (w.wobble) {
        w.bx = w.cradle.x + 50
        w.by = w.cradle.y - 360
        w.bvx = -40
      } else {
        w.bx = w.cradle.x
        w.by = w.cradle.y
        w.bvx = 0
      }
      w.bvy = 0
    }
    return
  }
  w.fade = Math.min(1, w.fade + dt / 0.12)
  w.bvy += GRAVITY * dt
  w.bx += w.bvx * dt
  w.by += w.bvy * dt
  const { l, r, t, b } = w.walls
  if (w.bx < l + BALL_R) {
    w.bx = l + BALL_R
    w.bvx = Math.abs(w.bvx) * WALL_E
  } else if (w.bx > r - BALL_R) {
    w.bx = r - BALL_R
    w.bvx = -Math.abs(w.bvx) * WALL_E
  }
  if (w.by < t + BALL_R) {
    w.by = t + BALL_R
    w.bvy = Math.abs(w.bvy) * WALL_E
  }
  if (w.by - BALL_R > b) {
    w.alive = false
    w.respawnAt = w.t + 0.9
    w.ghost.active = false
    return
  }
  let touching = false
  for (const body of w.bodies) if (collide(w, body)) touching = true
  w.touching = touching
  const speed = Math.hypot(w.bvx, w.bvy)
  if (touching && speed < 40) w.restTime += dt
  else if (speed > 80) w.restTime = 0
}

function ghost(w, dt, wait) {
  const g = w.ghost
  g.idle += dt
  if (!g.active) {
    if (g.idle > wait && w.alive && w.restTime > 0.3) {
      g.active = true
      g.taps = 0
      g.plan = 5 + (g.cycle % 3)
      g.cycle++
    } else return false
  }
  if (!w.alive) {
    g.active = false
    return false
  }
  const first = g.taps === 0
  const falling = w.bvy > 0 && w.by > -300
  if (!first && !falling) return false
  const bodies = w.bodies
  const target = bodies.length ? bodies[(g.aim++ * 3 + 1) % bodies.length] : null
  const tx = target ? (target.minX + target.maxX) / 2 : w.bx
  tap(w, w.bx, w.by + BALL_R)
  w.bvx = Math.max(-480, Math.min(480, (tx - w.bx) / 1.3))
  g.taps++
  if (g.taps >= g.plan) {
    g.active = false
    g.idle = 0
  }
  return true
}

export default function RallyWordmark({ word = 'doit', ballColor = '#171717' }) {
  const rootRef = useRef(null)
  const canvasRef = useRef(null)

  useEffect(() => {
    const root = rootRef.current
    const canvas = canvasRef.current
    if (!root || !canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const world = makeWorld(word)
    const extent = layoutWord(word)
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')
    world.wobble = !reduce.matches

    let W = 0
    let H = 0
    let dpr = 1
    const view = { s: 1, ox: 0, oy: 0 }
    const layout = () => {
      const r = root.getBoundingClientRect()
      W = r.width
      H = r.height
      dpr = Math.min(2, window.devicePixelRatio || 1)
      canvas.width = Math.max(1, Math.round(W * dpr))
      canvas.height = Math.max(1, Math.round(H * dpr))
      const inkW = extent.maxX - extent.minX
      const inkH = extent.maxY - extent.minY
      const bottom = Math.max(18, W * 0.022)
      const room = H - bottom - Math.max(24, W * 0.03)
      const s = Math.max(0.05, Math.min((W * 0.9) / inkW, room / inkH))
      view.s = s
      view.ox = (W - inkW * s) / 2 - extent.minX * s
      view.oy = H - bottom - extent.maxY * s
      world.walls = { l: -view.ox / s, r: (W - view.ox) / s, t: -view.oy / s, b: (H - view.oy) / s }
    }
    layout()
    const ro = new ResizeObserver(layout)
    ro.observe(root)

    let ink = '#121212'
    const readInk = () => {
      ink = getComputedStyle(root).color || ink
    }
    readInk()

    const draw = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.setTransform(dpr * view.s, 0, 0, dpr * view.s, dpr * view.ox, dpr * view.oy)
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.lineWidth = STROKE
      ctx.strokeStyle = ink
      for (const b of world.bodies) {
        ctx.save()
        ctx.translate(b.pivot.x + b.dx, b.pivot.y + b.dy)
        ctx.rotate(b.th)
        ctx.translate(-b.pivot.x, -b.pivot.y)
        ctx.beginPath()
        for (const st of b.strokes) {
          ctx.moveTo(st[0].x, st[0].y)
          for (let i = 1; i < st.length; i++) ctx.lineTo(st[i].x, st[i].y)
        }
        ctx.stroke()
        ctx.restore()
      }
      if (world.alive) {
        ctx.globalAlpha = world.fade
        ctx.fillStyle = ballColor
        ctx.beginPath()
        ctx.arc(world.bx, world.by, BALL_R, 0, Math.PI * 2)
        ctx.fill()
        ctx.globalAlpha = 1
      }
    }

    let visible = true
    const io = new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting)
    })
    io.observe(root)

    let last = performance.now()
    let acc = 0
    let frames = 0
    let raf = 0
    const H_STEP = 1 / 240
    const loop = (now) => {
      raf = requestAnimationFrame(loop)
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      if (!visible || document.hidden) return
      world.wobble = !reduce.matches
      acc += dt
      while (acc >= H_STEP) {
        if (!reduce.matches) ghost(world, H_STEP, 2.4)
        step(world, H_STEP)
        acc -= H_STEP
      }
      if (++frames % 30 === 0) readInk()
      draw()
    }
    raf = requestAnimationFrame(loop)

    const toWorldPt = (e) => {
      const r = root.getBoundingClientRect()
      return { x: (e.clientX - r.left - view.ox) / view.s, y: (e.clientY - r.top - view.oy) / view.s }
    }
    const slop = () => Math.max(BALL_R * 1.2, 22 / view.s)
    const onDown = (e) => {
      world.ghost.idle = 0
      const p = toWorldPt(e)
      if (hitsBall(world, p.x, p.y, slop())) {
        e.preventDefault()
        world.ghost.active = false
        tap(world, p.x, p.y)
      }
    }
    const onMove = (e) => {
      const p = toWorldPt(e)
      const over = hitsBall(world, p.x, p.y, slop())
      if (over) {
        world.ghost.idle = 0
        world.ghost.active = false
      }
      root.style.cursor = over ? 'pointer' : ''
    }
    root.addEventListener('pointerdown', onDown)
    root.addEventListener('pointermove', onMove)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      root.removeEventListener('pointerdown', onDown)
      root.removeEventListener('pointermove', onMove)
    }
  }, [word, ballColor])

  return (
    <div ref={rootRef} className="doit-rally" aria-hidden="true">
      <canvas ref={canvasRef} />
    </div>
  )
}
