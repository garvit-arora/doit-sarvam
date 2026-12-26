import { useEffect, useRef } from 'react'

export default function LoopVideo({ clip, label, className = '' }) {
  const ref = useRef(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) el.play().catch(() => {})
        else el.pause()
      },
      { threshold: 0.2 }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return (
    <video
      ref={ref}
      className={`doit-loop ${className}`.trim()}
      src={clip.src}
      poster={clip.poster}
      muted
      autoPlay
      loop
      playsInline
      preload="metadata"
      aria-label={label}
    />
  )
}
