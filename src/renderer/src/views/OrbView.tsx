import React, { useEffect, useRef, useState } from 'react'
import { Mic, X, ArrowLeft } from 'lucide-react'
import { PokeballMark } from '../components/PokeballMark'
import pikachuGif from '../assets/pokemon/pikachu.gif'
import gengarGif from '../assets/pokemon/gengar.gif'
import eeveeGif from '../assets/pokemon/eevee.gif'
import charizardGif from '../assets/pokemon/charizard.gif'
import bulbasaurGif from '../assets/pokemon/bulbasaur.gif'
import squirtleGif from '../assets/pokemon/squirtle.gif'
import lucarioGif from '../assets/pokemon/lucario.gif'
import snorlaxGif from '../assets/pokemon/snorlax.gif'
import { AdaptiveVad, analyzeFrequencyBins } from '../lib/voiceVad'
import { downsampleFloat32To16k, encodePcm16ToWavBytes, uint8ToBase64 } from '../lib/wavEncoder'
import type { RuntimeSnapshot } from '../../../../packages/shared/types'

const POKEMON_BUDDIES = [
  { name: 'Pikachu', src: pikachuGif },
  { name: 'Eevee', src: eeveeGif },
  { name: 'Gengar', src: gengarGif },
  { name: 'Charizard', src: charizardGif },
  { name: 'Bulbasaur', src: bulbasaurGif },
  { name: 'Squirtle', src: squirtleGif },
  { name: 'Lucario', src: lucarioGif },
  { name: 'Snorlax', src: snorlaxGif }
]

interface OrbViewProps {
  snapshot: RuntimeSnapshot | null
}

function shouldShowResultCard(intent: string, status: string): boolean {
  if (status === 'FAILED') return true
  const lower = intent.toLowerCase().trim()
  // Polite action requests like "can you open my chrome?" are commands, NOT Q&A cards!
  const isPoliteActionCommand =
    /^(?:hey[,\s]+|hi[,\s]+|please[,\s]+)?(?:can|could|would|will)\s+you\s+(?:please\s+)?(open|launch|start|close|play|click|press|scroll|type|write|draft|send|search|switch|go\s+to|focus|minimize|maximize)\b/.test(
      lower
    )
  if (isPoliteActionCommand) return false
  if (lower.endsWith('?')) return true
  return /\b(what|why|how|who|when|where|explain|tell me|analyze|analyse|describe|summarize|read|check|find|compare|research|observe\s+screen|on\s+my\s+screen)\b/.test(
    lower
  )
}

const ONBOARD_KEY = 'doit_onboarded_v2'
const VOICE_TIP_KEY = 'doit_voice_tip_dismissed_v2'
const DEFAULT_BUDDY_KEY = 'doit_default_buddy_v1'

export const OrbView: React.FC<OrbViewProps> = ({ snapshot }) => {
  const [command, setCommand] = useState('')
  const [showVoiceTip, setShowVoiceTip] = useState(() => !localStorage.getItem(VOICE_TIP_KEY))
  const [showOnboarding, setShowOnboarding] = useState(() => !localStorage.getItem(ONBOARD_KEY))
  // Continuous speech is always enabled — no manual toggle needed!
  const continuous = true
  const [permStatus, setPermStatus] = useState<{ mic: boolean; screen: boolean }>({
    mic: false,
    screen: false
  })
  const [resultText, setResultText] = useState<string | null>(null)
  const [liveTranscript, setLiveTranscript] = useState('')
  const [isSpeaking, setIsSpeaking] = useState(false)
  const [amp, setAmp] = useState(0)
  const [docked, setDocked] = useState(true)
  const [ballOpening, setBallOpening] = useState(false)
  const [ballHovered, setBallHovered] = useState(false)
  const [contextMenuOpen, setContextMenuOpen] = useState(false)
  const [voiceSessionActive, setVoiceSessionActive] = useState(false)
  const [buddyIdx, setBuddyIdx] = useState(() => {
    const saved = Number(localStorage.getItem(DEFAULT_BUDDY_KEY) || '0')
    return Number.isFinite(saved) && saved >= 0 && saved < POKEMON_BUDDIES.length ? saved : 0
  })

  const streamRef = useRef<MediaStream | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const processorRef = useRef<ScriptProcessorNode | null>(null)
  const rafRef = useRef<number | null>(null)
  const vadRef = useRef<AdaptiveVad>(new AdaptiveVad())
  const lastTaskIdRef = useRef<string | null>(null)
  const continuousRef = useRef(continuous)
  continuousRef.current = continuous
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null)
  const ttsPlayingUntilRef = useRef<number>(0)

  // Play live Bulbul v3 spoken replies whenever DOIT responds — with echo-guard timestamp so DOIT never interrupts itself!
  useEffect(() => {
    const unsub = window.DOIT?.onSpeakAudio?.(({ audioBase64, mimeType }) => {
      try {
        if (ttsAudioRef.current) {
          ttsAudioRef.current.pause()
          ttsAudioRef.current = null
        }
        const audio = new Audio(`data:${mimeType || 'audio/wav'};base64,${audioBase64}`)
        ttsAudioRef.current = audio
        ttsPlayingUntilRef.current = performance.now() + 15000
        audio.onended = () => {
          ttsPlayingUntilRef.current = performance.now() + 340
          if (ttsAudioRef.current === audio) ttsAudioRef.current = null
        }
        audio.onerror = () => {
          ttsPlayingUntilRef.current = performance.now() + 100
          if (ttsAudioRef.current === audio) ttsAudioRef.current = null
        }
        audio.play().catch(() => {
          ttsPlayingUntilRef.current = 0
        })
      } catch {
        ttsPlayingUntilRef.current = 0
      }
    })
    return () => {
      unsub?.()
      ttsAudioRef.current?.pause()
      ttsPlayingUntilRef.current = 0
    }
  }, [])

  // Custom pointer-drag state (no -webkit-app-region: drag -> zero Windows DWM white strip!)
  const dragRef = useRef<{ active: boolean; moved: boolean; lastX: number; lastY: number }>({
    active: false,
    moved: false,
    lastX: 0,
    lastY: 0
  })

  const state = snapshot?.companionState || 'idle'
  const isListening = state === 'listening'
  const isActive =
    state === 'listening' ||
    state === 'processing' ||
    state === 'executing' ||
    state === 'awaiting'

  const startPointerDrag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return
    dragRef.current = { active: true, moved: false, lastX: e.screenX, lastY: e.screenY }
    const onMove = (ev: PointerEvent) => {
      if (!dragRef.current.active) return
      const dx = ev.screenX - dragRef.current.lastX
      const dy = ev.screenY - dragRef.current.lastY
      if (Math.abs(dx) + Math.abs(dy) >= 2) {
        dragRef.current.moved = true
        dragRef.current.lastX = ev.screenX
        dragRef.current.lastY = ev.screenY
        window.DOIT?.moveOrbBy?.(dx, dy)
      }
    }
    const onUp = () => {
      dragRef.current.active = false
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  // Automatically request mic + screen permissions on startup so Windows/DOIT are ready immediately
  useEffect(() => {
    let active = true
    const autoRequestPermissions = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        stream.getTracks().forEach((t) => t.stop())
        if (!active) return
        setPermStatus((p) => ({ ...p, mic: true }))
        await window.DOIT?.setConsent('mic', true)
      } catch {
        if (active) await window.DOIT?.setConsent('mic', false)
      }

      // Enable screen capture consent in runtime once onboarding prompt is shown/accepted
      if (localStorage.getItem(ONBOARD_KEY)) {
        setPermStatus((p) => ({ ...p, screen: true }))
        await window.DOIT?.setConsent('screen', true)
      }
    }
    autoRequestPermissions()
    return () => {
      active = false
    }
  }, [])

  // Smart click-through: transparent space under/around the pill passes ALL clicks to apps behind it!
  useEffect(() => {
    let lastIgnore = false
    window.DOIT?.setOrbClickThrough?.(true)
    lastIgnore = true

    const onMove = (e: MouseEvent) => {
      if (dragRef.current.active) {
        if (lastIgnore) {
          lastIgnore = false
          window.DOIT?.setOrbClickThrough?.(false)
        }
        return
      }
      const el = document.elementFromPoint(e.clientX, e.clientY)
      const hitInteractive = Boolean(el && el.closest('[data-interactive="true"]'))
      const shouldIgnore = !hitInteractive
      if (shouldIgnore !== lastIgnore) {
        lastIgnore = shouldIgnore
        window.DOIT?.setOrbClickThrough?.(shouldIgnore)
      }
    }

    const onLeave = () => {
      if (!dragRef.current.active && !lastIgnore) {
        lastIgnore = true
        window.DOIT?.setOrbClickThrough?.(true)
      }
    }

    window.addEventListener('mousemove', onMove)
    document.addEventListener('mouseleave', onLeave)
    return () => {
      window.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseleave', onLeave)
      window.DOIT?.setOrbClickThrough?.(false)
    }
  }, [])

  // Show pure-black result card ONLY when task failed or user asked something to tell
  useEffect(() => {
    const latest = snapshot?.tasks?.[0]
    if (!latest) return
    if (
      latest.id !== lastTaskIdRef.current &&
      (latest.status === 'COMPLETED' || latest.status === 'FAILED')
    ) {
      lastTaskIdRef.current = latest.id
      if (shouldShowResultCard(latest.intent, latest.status)) {
        const ev = latest.evidence[latest.evidence.length - 1]?.value
        const msg = ev || latest.spokenSummary || `${latest.intent} — ${latest.status.toLowerCase()}.`
        setResultText(msg)
      }
    }
  }, [snapshot?.tasks])

  // Sync voiceSessionActive with global hotkeys (Copilot / Ctrl+Shift+Space -> ON; Emergency Stop -> OFF)
  useEffect(() => {
    if (state === 'listening') {
      setDocked(false)
      setVoiceSessionActive(true)
    } else if (state === 'idle' && snapshot?.companionLabel === 'Stopped') {
      setVoiceSessionActive(false)
    }
  }, [state, snapshot?.companionLabel])

  // ONE uninterrupted, zero-clip 16 kHz mono WAV voice engine while voiceSessionActive is true:
  // - Keeps a rolling 450ms PCM pre-roll buffer (zero leading silence, never clips first syllables!)
  // - Only encodes & sends genuine voice utterances (drops room noise/clicks locally in 0ms)
  // - Guards against self-interruption while Bulbul v3 is speaking, while allowing loud user barge-in!
  useEffect(() => {
    if (!voiceSessionActive) {
      setIsSpeaking(false)
      setAmp(0)
      setLiveTranscript('')
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      try {
        processorRef.current?.disconnect()
      } catch {
        // ignore
      }
      processorRef.current = null
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
      audioCtxRef.current?.close().catch(() => {})
      audioCtxRef.current = null
      vadRef.current.reset()
      window.DOIT?.setSpeakingState?.(false)
      return
    }

    let cancelled = false
    const vad = vadRef.current
    vad.reset()

    const PRE_ROLL_SAMPLES = 16000 * 0.45 // 450ms pre-roll at 16 kHz
    const MAX_UTTERANCE_SAMPLES = 16000 * 20 // 20s safety cap
    const MIN_UTTERANCE_SAMPLES = 16000 * 0.35 // ignore tiny <350ms clicks/coughs

    let preRollChunks: Int16Array[] = []
    let preRollSamples = 0
    let activeChunks: Int16Array[] = []
    let activeSamples = 0
    let capturingSpeech = false
    let speechPeakRms = 0
    let bargeInSince = 0
    let inFlightStt = false

    const flushUtterance = () => {
      if (!capturingSpeech) return
      capturingSpeech = false
      const chunksToSend = activeChunks
      const totalSamples = activeSamples
      const peak = speechPeakRms
      activeChunks = []
      activeSamples = 0
      speechPeakRms = 0
      setIsSpeaking(false)
      window.DOIT?.setSpeakingState?.(false)

      // Drop faint room noise or tiny <350ms thumps locally — ZERO wasted Saaras v4 calls!
      if (cancelled || totalSamples < MIN_UTTERANCE_SAMPLES || peak < 0.016 || !window.DOIT) {
        return
      }

      const wavBytes = encodePcm16ToWavBytes(chunksToSend, 16000)
      const b64 = uint8ToBase64(wavBytes)
      setLiveTranscript('Listening…')
      inFlightStt = true
      void (async () => {
        try {
          const res = await window.DOIT!.submitAudio(b64, 'audio/wav').catch(() => ({ transcript: '', live: false }))
          if (!cancelled && res.transcript) {
            setLiveTranscript(res.transcript)
            setTimeout(() => {
              if (!cancelled) setLiveTranscript('')
            }, 2200)
          } else if (!cancelled) {
            setLiveTranscript('')
          }
        } finally {
          inFlightStt = false
        }
      })()
    }

    navigator.mediaDevices
      ?.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1
        }
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        setPermStatus((p) => ({ ...p, mic: true }))
        streamRef.current = stream

        const ctx = new AudioContext()
        audioCtxRef.current = ctx
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {})
        }
        const src = ctx.createMediaStreamSource(stream)

        // Band-pass filter (85Hz - 3800Hz) for clean speech-only VAD energy analysis
        const highPass = ctx.createBiquadFilter()
        highPass.type = 'highpass'
        highPass.frequency.value = 85
        const lowPass = ctx.createBiquadFilter()
        lowPass.type = 'lowpass'
        lowPass.frequency.value = 3800

        const analyser = ctx.createAnalyser()
        analyser.fftSize = 256
        analyser.smoothingTimeConstant = 0.65

        src.connect(highPass)
        highPass.connect(lowPass)
        lowPass.connect(analyser)

        // Capture clean 16 kHz mono PCM from raw mic into pre-roll ring buffer / active utterance
        const processor = ctx.createScriptProcessor(2048, 1, 1)
        const silentGain = ctx.createGain()
        silentGain.gain.value = 0
        src.connect(processor)
        processor.connect(silentGain)
        silentGain.connect(ctx.destination)
        processorRef.current = processor

        processor.onaudioprocess = (ev) => {
          if (cancelled) return
          const pcm16 = downsampleFloat32To16k(ev.inputBuffer.getChannelData(0), ctx.sampleRate)
          if (pcm16.length === 0) return

          if (capturingSpeech) {
            activeChunks.push(pcm16)
            activeSamples += pcm16.length
            if (activeSamples >= MAX_UTTERANCE_SAMPLES) {
              vad.reset()
              flushUtterance()
            }
          } else {
            preRollChunks.push(pcm16)
            preRollSamples += pcm16.length
            while (preRollSamples > PRE_ROLL_SAMPLES && preRollChunks.length > 1) {
              const removed = preRollChunks.shift()!
              preRollSamples -= removed.length
            }
          }
        }

        const bins = new Uint8Array(analyser.frequencyBinCount)

        const tick = () => {
          if (cancelled) return
          const now = performance.now()
          analyser.getByteFrequencyData(bins)
          const { rms, speechBandRatio } = analyzeFrequencyBins(bins, ctx.sampleRate, analyser.fftSize)

          // While DOIT itself is speaking (Bulbul v3), guard against self-echo triggering false interrupts!
          const ttsActive = now < ttsPlayingUntilRef.current
          if (ttsActive && !capturingSpeech) {
            setAmp(Math.min(1, rms * 4))
            // Allow deliberate user barge-in ONLY on sustained loud close-mic speech
            const bargeThreshold = Math.max(0.12, vad.getNoiseFloor() * 4.5)
            if (rms >= bargeThreshold && speechBandRatio >= 0.45) {
              if (bargeInSince === 0) bargeInSince = now
              if (now - bargeInSince >= 260) {
                bargeInSince = 0
                ttsAudioRef.current?.pause()
                ttsAudioRef.current = null
                ttsPlayingUntilRef.current = 0
                // Immediately begin capturing the user's interruption with pre-roll intact!
                capturingSpeech = true
                activeChunks = [...preRollChunks]
                activeSamples = preRollSamples
                speechPeakRms = rms
                setIsSpeaking(true)
                window.DOIT?.setSpeakingState?.(true)
              }
            } else {
              bargeInSince = 0
            }
            rafRef.current = requestAnimationFrame(tick)
            return
          }

          bargeInSince = 0
          const out = vad.processFrame(rms, speechBandRatio, now)
          setAmp(Math.min(1, out.rms * 9))

          if (capturingSpeech && out.rms > speechPeakRms) {
            speechPeakRms = out.rms
          }

          if (out.startedNow && !inFlightStt) {
            capturingSpeech = true
            activeChunks = [...preRollChunks]
            activeSamples = preRollSamples
            speechPeakRms = out.rms
            setIsSpeaking(true)
            window.DOIT?.setSpeakingState?.(true)
          } else if (out.endedNow && capturingSpeech) {
            flushUtterance()
          }

          rafRef.current = requestAnimationFrame(tick)
        }
        tick()
      })
      .catch(() => {
        setAmp(0)
        setIsSpeaking(false)
      })

    return () => {
      cancelled = true
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      try {
        processorRef.current?.disconnect()
      } catch {
        // ignore
      }
      processorRef.current = null
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
      audioCtxRef.current?.close().catch(() => {})
      audioCtxRef.current = null
      window.DOIT?.setSpeakingState?.(false)
    }
  }, [voiceSessionActive])

  const dismissVoiceTip = () => {
    setShowVoiceTip(false)
    localStorage.setItem(VOICE_TIP_KEY, '1')
  }

  const finishOnboarding = () => {
    setShowOnboarding(false)
    localStorage.setItem(ONBOARD_KEY, '1')
  }

  const requestPermissionsAndContinue = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      stream.getTracks().forEach((t) => t.stop())
      setPermStatus((p) => ({ ...p, mic: true }))
      await window.DOIT?.setConsent('mic', true)
    } catch {
      await window.DOIT?.setConsent('mic', false)
    }
    try {
      await window.DOIT?.setConsent('screen', true)
      setPermStatus((p) => ({ ...p, screen: true }))
    } catch {
      await window.DOIT?.setConsent('screen', false)
    }
    finishOnboarding()
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const text = command.trim()
    if (!text) return
    setCommand('')
    setResultText(null)
    dismissVoiceTip()
    await window.DOIT?.submitIntent(text)
  }

  const handleMicClick = () => {
    if (dragRef.current.moved) return
    dismissVoiceTip()
    setResultText(null)
    setVoiceSessionActive(true)
    if (!isListening) window.DOIT?.toggleListening()
  }

  const handleStop = () => {
    if (dragRef.current.moved) return
    setVoiceSessionActive(false)
    ttsAudioRef.current?.pause()
    ttsAudioRef.current = null
    setIsSpeaking(false)
    setLiveTranscript('')
    window.DOIT?.stopAll()
  }

  const handlePeekClick = () => {
    if (dragRef.current.moved || ballOpening) return
    setBallOpening(true)
    setTimeout(() => {
      setBallOpening(false)
      setDocked(false)
    }, 320)
  }

  const cycleBuddy = () => {
    setBuddyIdx((i) => {
      const next = (i + 1) % POKEMON_BUDDIES.length
      localStorage.setItem(DEFAULT_BUDDY_KEY, String(next))
      return next
    })
  }

  const selectBuddy = (idx: number) => {
    setBuddyIdx(idx)
    localStorage.setItem(DEFAULT_BUDDY_KEY, String(idx))
    setContextMenuOpen(false)
  }

  const openContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setBallHovered(false)
    setContextMenuOpen(true)
  }

  // Close custom right-click menu on Escape or click outside
  useEffect(() => {
    if (!contextMenuOpen) return
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setContextMenuOpen(false)
    }
    const onDown = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null
      if (!target?.closest('[data-context-menu="true"]')) {
        setContextMenuOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onDown)
    }
  }, [contextMenuOpen])

  const buddy = POKEMON_BUDDIES[buddyIdx]

  const statusText =
    state === 'awaiting'
      ? 'Confirm action…'
      : snapshot?.companionLabel || 'Working…'

  const logoIsBlue = isSpeaking || state === 'processing' || state === 'executing'
  const showDockedPeek = docked && !voiceSessionActive && !isActive && !showOnboarding && !resultText

  return (
    <div
      className={`w-full h-full flex flex-col pt-3 gap-2.5 bg-transparent ${
        showDockedPeek ? 'items-end justify-start pr-0 overflow-hidden' : 'items-end pr-3'
      }`}
    >
      {showDockedPeek ? (
        /* DOCKED RIGHT-EDGE POKEBALL: Hover shows "Got any questions?" popup; click summons buddy; right-click opens menu */
        <div
          className="relative mt-10 flex items-center gap-2"
          onMouseEnter={() => { if (!contextMenuOpen) setBallHovered(true) }}
          onMouseLeave={() => setBallHovered(false)}
          onContextMenu={openContextMenu}
        >
          {ballHovered && !ballOpening && !contextMenuOpen && (
            <div
              className="relative px-3.5 py-2 rounded-[14px] text-[12.5px] font-medium text-white whitespace-nowrap shadow-2xl pointer-events-none pokemon-pop"
              style={{
                background: '#000000',
                border: '1px solid rgba(255,255,255,0.14)'
              }}
            >
              Got any questions?
              <span
                className="w-2.5 h-2.5 rotate-45 absolute top-1/2 -right-[5px] -translate-y-1/2"
                style={{
                  background: '#000000',
                  borderRight: '1px solid rgba(255,255,255,0.14)',
                  borderTop: '1px solid rgba(255,255,255,0.14)'
                }}
              />
            </div>
          )}
          <button
            type="button"
            data-interactive="true"
            onPointerDown={startPointerDrag}
            onClick={handlePeekClick}
            aria-label="Got any questions? Click to open DOIT"
            className="group relative flex items-center justify-center cursor-pointer border-0 bg-transparent outline-none select-none shrink-0"
            style={{
              width: '68px',
              height: '68px',
              transform: ballOpening
                ? 'translateX(-6px) scale(1.1)'
                : ballHovered
                ? 'translateX(0px) rotate(0deg) scale(1.06)'
                : 'translateX(12px) rotate(-10deg)',
              transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)'
            }}
          >
            <PokeballMark size={50} opening={ballOpening} speaking={false} />
          </button>
        </div>
      ) : voiceSessionActive || isListening ? (
        /* CONTINUOUS VOICE SESSION: ONLY the animated Pokemon stays on screen continuously (never flashes prompt bar!) */
        <div
          data-interactive="true"
          onPointerDown={startPointerDrag}
          className="flex flex-col items-end justify-center pt-2 gap-1.5 cursor-grab active:cursor-grabbing"
        >
          <div className="relative w-[88px] h-[88px] flex items-center justify-center">
            {isSpeaking && (
              <>
                <span
                  className="absolute rounded-full border-2 pointer-events-none transition-all duration-75"
                  style={{
                    width: `${56 + Math.round(amp * 28)}px`,
                    height: `${56 + Math.round(amp * 28)}px`,
                    borderColor: `rgba(56, 189, 248, ${0.4 + amp * 0.4})`
                  }}
                />
                <span
                  className="absolute rounded-full border pointer-events-none transition-all duration-75"
                  style={{
                    width: `${74 + Math.round(amp * 34)}px`,
                    height: `${74 + Math.round(amp * 34)}px`,
                    borderColor: `rgba(37, 99, 235, ${0.28 + amp * 0.28})`
                  }}
                />
              </>
            )}
            <button
              type="button"
              onClick={handleStop}
              title={`Listening (${buddy.name}) — click to stop · hold & drag to move`}
              className="relative cursor-pointer bg-transparent border-0 p-0 transition-transform hover:scale-110"
            >
              <img
                src={buddy.src}
                alt={buddy.name}
                draggable={false}
                className={`w-[68px] h-[68px] object-contain pointer-events-none ${
                  state === 'processing' || state === 'executing' ? 'pokemon-work' : 'pokemon-float'
                }`}
                style={{
                  imageRendering: 'pixelated',
                  filter: logoIsBlue ? 'drop-shadow(0 0 12px rgba(56,189,248,0.85))' : 'none',
                  transition: 'filter 240ms ease'
                }}
              />
            </button>
          </div>

          {(liveTranscript || state === 'processing' || state === 'executing' || state === 'awaiting') && (
            <div
              className="px-3 py-1 rounded-full text-[11.5px] font-medium text-white max-w-[290px] truncate shadow-xl"
              style={{
                backgroundColor: '#000000',
                border: '1px solid rgba(255, 255, 255, 0.14)'
              }}
            >
              {liveTranscript || statusText}
            </div>
          )}
        </div>
      ) : isActive ? (
        <div
          data-interactive="true"
          onPointerDown={startPointerDrag}
          className="flex flex-col items-end gap-1.5 pt-1 cursor-grab active:cursor-grabbing"
        >
          <div className="relative flex items-end pr-2">
            <img
              src={buddy.src}
              alt={buddy.name}
              draggable={false}
              className="w-[62px] h-[62px] object-contain pointer-events-none pokemon-work"
              style={{
                imageRendering: 'pixelated',
                filter: logoIsBlue ? 'drop-shadow(0 0 10px rgba(56,189,248,0.75))' : 'none'
              }}
            />
          </div>

          <div
            className="h-[36px] pl-3.5 pr-1.5 rounded-full flex items-center gap-2.5 shadow-xl"
            style={{
              backgroundColor: '#000000',
              border: '1px solid rgba(255, 255, 255, 0.14)'
            }}
          >
            <span
              className="w-[7px] h-[7px] rounded-full transition-colors duration-150 shrink-0"
              style={{ backgroundColor: logoIsBlue ? '#38bdf8' : '#e2e8f0' }}
            />
            <span className="text-[12.5px] font-medium text-[#f4f5f7] whitespace-nowrap">
              {statusText}
            </span>
            <button
              type="button"
              onClick={handleStop}
              title="Stop (Ctrl+Shift+X)"
              className="w-[24px] h-[24px] rounded-full bg-[#f4f5f7] hover:bg-white flex items-center justify-center cursor-pointer shrink-0"
            >
              <span className="w-[8px] h-[8px] rounded-[2px] bg-[#1d1e22]" />
            </button>
          </div>
        </div>
      ) : (
        /* OPENED STATE: Pokemon pops out asking what work it can help with + Control computer pill right below */
        <div className="relative flex flex-col items-end gap-2">
          <div data-interactive="true" onContextMenu={openContextMenu} className="flex items-end gap-2 pr-1 pokemon-pop">
            <div
              className="rounded-[14px] px-3 py-2 text-[12.5px] font-medium text-white shadow-xl"
              style={{
                background: '#000000',
                border: '1px solid rgba(255,255,255,0.14)'
              }}
            >
              What work can I help with?
            </div>
            <button
              type="button"
              onClick={cycleBuddy}
              title={`${buddy.name} — click to switch buddy`}
              className="cursor-pointer bg-transparent border-0 p-0 hover:scale-110 transition-transform"
            >
              <img
                src={buddy.src}
                alt={buddy.name}
                draggable={false}
                className="w-[54px] h-[54px] object-contain"
                style={{ imageRendering: 'pixelated' }}
              />
            </button>
          </div>

          <div className="relative" data-interactive="true">
            <form
              onSubmit={handleSubmit}
              onPointerDown={startPointerDrag}
              className="skydive-pill h-[44px] w-[278px] rounded-full flex items-center pl-2.5 pr-2 gap-2 cursor-grab active:cursor-grabbing"
            >
              <button
                type="button"
                onClick={handleMicClick}
                title="Click to speak · Hold & drag to move anywhere"
                className="w-[28px] h-[28px] rounded-full flex items-center justify-center shrink-0 cursor-pointer hover:bg-white/[0.08]"
              >
                <PokeballMark size={22} speaking={false} />
              </button>
              <input
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="Control computer"
                className="flex-1 min-w-0 bg-transparent text-[14px] text-[#f4f5f7] placeholder:text-[#b4b7be] outline-none cursor-text"
              />
              <button
                type="button"
                onClick={handleMicClick}
                title="Voice input (Ctrl+Shift+Space)"
                className="w-[28px] h-[28px] rounded-full flex items-center justify-center text-[#d4d6dc] hover:text-white hover:bg-white/[0.1] transition-colors cursor-pointer shrink-0"
              >
                <Mic className="w-[16px] h-[16px]" />
              </button>
            </form>

            <button
              type="button"
              onClick={() => {
                setShowVoiceTip(false)
                setDocked(true)
              }}
              title="Dock back to right edge (Quit from system tray)"
              className="absolute -top-2 -right-2 w-[20px] h-[20px] rounded-full bg-[#3a3b40] hover:bg-[#4c4d54] border border-white/15 flex items-center justify-center text-[#d8d9de] cursor-pointer"
            >
              <X className="w-[11px] h-[11px]" />
            </button>
          </div>

          {showVoiceTip && !showOnboarding && (
            <div data-interactive="true" className="relative mt-2.5 self-end -mr-1">
              <div
                className="w-3 h-3 rotate-45 absolute -top-1.5 right-6"
                style={{
                  background: 'rgba(38, 38, 42, 0.96)',
                  borderLeft: '1px solid rgba(255,255,255,0.14)',
                  borderTop: '1px solid rgba(255,255,255,0.14)'
                }}
              />
              <div className="skydive-bubble relative rounded-[12px] px-4 py-3 w-[238px]">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[13.5px] font-semibold text-white">
                      DOIT is better with voice
                    </div>
                    <div className="text-[12.5px] text-[#c4c6cc] mt-0.5 leading-snug">
                      Use your computer entirely hands-free.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={dismissVoiceTip}
                    className="text-[#8e9098] hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {showOnboarding && !isActive && (
        <div data-interactive="true" className="w-[316px] rounded-[16px] overflow-hidden border border-white/14 shadow-2xl bg-[#1d2028]/95 backdrop-blur-xl">
          <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between">
            <div className="text-[13px] font-semibold text-white">Allow Mic &amp; Screen Access</div>
            <button type="button" onClick={finishOnboarding} className="text-[#9e9fa6] hover:text-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="px-4 py-3 text-center space-y-1.5">
            <div className="text-[15px] font-semibold text-white">Say “Open the Start menu”</div>
            <div className="text-[12px] text-[#b4b6bc] leading-relaxed">
              Hold &amp; drag the pill anywhere. Adaptive noise filtering ignores background hum.
            </div>
            <div className="flex items-center justify-center gap-3 pt-1 text-[11px] text-[#9ea0a8]">
              <span>Mic: {permStatus.mic ? 'Allowed' : 'Ready'}</span>
              <span>·</span>
              <span>Screen: {permStatus.screen ? 'Allowed' : 'Ready'}</span>
            </div>
          </div>
          <div className="px-3.5 py-2.5 border-t border-white/[0.08] flex items-center justify-between">
            <button type="button" onClick={finishOnboarding} className="w-7 h-7 rounded-[7px] bg-white/[0.07] hover:bg-white/[0.12] flex items-center justify-center text-[#c8c9ce] cursor-pointer">
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <div className="flex items-center gap-2">
              <button type="button" onClick={finishOnboarding} className="h-[30px] px-3 rounded-[7px] bg-white/[0.08] hover:bg-white/[0.14] text-[12px] font-medium text-[#e4e5ea] cursor-pointer">
                Skip
              </button>
              <button type="button" onClick={requestPermissionsAndContinue} className="h-[30px] px-3.5 rounded-[7px] bg-[#38bdf8] hover:bg-[#5ccbfa] text-[12px] font-semibold text-[#08131d] cursor-pointer">
                Allow &amp; Start
              </button>
            </div>
          </div>
        </div>
      )}

      {resultText && !isActive && !showOnboarding && (
        <div data-interactive="true" className="relative w-[300px] mt-1">
          <button
            type="button"
            onClick={() => setResultText(null)}
            className="absolute -top-2.5 -right-2.5 w-[20px] h-[20px] rounded-full bg-[#3a3b40] hover:bg-[#4e4f56] border border-white/15 flex items-center justify-center text-[#d8d9de] cursor-pointer z-10"
          >
            <X className="w-[11px] h-[11px]" />
          </button>
          <div className="skydive-result-card rounded-[16px] px-4 py-3.5 text-[14px] font-semibold leading-snug text-white whitespace-pre-wrap">
            {resultText}
          </div>
        </div>
      )}

      {contextMenuOpen && (
        <div
          data-interactive="true"
          data-context-menu="true"
          className="fixed top-4 right-4 z-50 w-[196px] rounded-[16px] p-1.5 shadow-2xl"
          style={{
            background: '#000000',
            border: '1px solid rgba(255,255,255,0.14)'
          }}
        >
          <button
            type="button"
            onClick={() => {
              setContextMenuOpen(false)
              setDocked(!docked)
            }}
            className="w-full px-3 py-1.5 rounded-[10px] text-left text-[12.5px] font-medium text-white hover:bg-white/[0.10] transition-colors cursor-pointer"
          >
            {docked ? 'Open DOIT' : 'Hide to right edge'}
          </button>

          <button
            type="button"
            onClick={() => {
              setContextMenuOpen(false)
              window.DOIT?.openSettings()
            }}
            className="w-full px-3 py-1.5 rounded-[10px] text-left text-[12.5px] text-white/85 hover:bg-white/[0.10] hover:text-white transition-colors cursor-pointer"
          >
            Settings
          </button>

          <div className="my-1.5 h-px bg-white/[0.10]" />
          <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-white/40">
            Default buddy
          </div>

          <div className="max-h-[196px] overflow-y-auto pr-0.5 space-y-0.5">
          {POKEMON_BUDDIES.map((b, i) => {
            const active = i === buddyIdx
            return (
              <button
                key={b.name}
                type="button"
                onClick={() => selectBuddy(i)}
                className="w-full px-2.5 py-1.5 rounded-[10px] flex items-center justify-between text-[12.5px] transition-colors cursor-pointer hover:bg-white/[0.10]"
                style={{
                  color: active ? '#38bdf8' : 'rgba(255,255,255,0.85)',
                  fontWeight: active ? 600 : 400
                }}
              >
                <span className="flex items-center gap-2">
                  <img
                    src={b.src}
                    alt={b.name}
                    className="w-5 h-5 object-contain"
                    style={{ imageRendering: 'pixelated' }}
                  />
                  {b.name}
                </span>
                {active && <span className="w-1.5 h-1.5 rounded-full bg-[#38bdf8]" />}
              </button>
            )
          })}
          </div>

          <div className="my-1.5 h-px bg-white/[0.10]" />
          <button
            type="button"
            onClick={() => {
              setContextMenuOpen(false)
              window.DOIT?.quit()
            }}
            className="w-full px-3 py-1.5 rounded-[10px] text-left text-[12.5px] text-[#fca5a5] hover:bg-[#ef4444]/20 transition-colors cursor-pointer"
          >
            Quit DOIT
          </button>
        </div>
      )}
    </div>
  )
}
