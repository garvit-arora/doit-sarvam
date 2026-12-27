import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Mic, X, ArrowUp, Search, Square } from 'lucide-react'
import { HoverTip } from '../components/HoverTip'
import { AskCard } from '../components/AskCard'
import { OnboardingCard } from '../components/OnboardingCard'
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
import { PcmTtsPlayer, base64ToBytes } from '../lib/ttsPlayer'
import { looksUnfinishedUtterance } from '../../../../packages/shared/voiceTurn'
import {
  downsampleFloat32To16k,
  encodePcm16ToWavBytes,
  normalizePcm16Chunks,
  pcm16Peak,
  pcm16ToBase64,
  takePcm16Frames,
  uint8ToBase64
} from '../lib/wavEncoder'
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

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean)
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={`${keyPrefix}-b-${i}`} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      )
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={`${keyPrefix}-c-${i}`} className="rounded-[5px] bg-white/[0.08] px-1 py-0.5 text-[13px] text-[#f0f0f0]">
          {part.slice(1, -1)}
        </code>
      )
    }
    return <span key={`${keyPrefix}-t-${i}`}>{part}</span>
  })
}

function FormattedReply({ text }: { text: string }) {
  const blocks = text.replace(/\r/g, '').trim().split(/\n{2,}/)
  return (
    <div className="space-y-2.5">
      {blocks.map((block, blockIdx) => {
        const lines = block.split('\n').map((line) => line.trim()).filter(Boolean)
        const bullets = lines.length > 0 && lines.every((line) => /^([-*•]|\d+[.)])\s+/.test(line))
        if (bullets) {
          return (
            <ul key={`list-${blockIdx}`} className="space-y-1.5 pl-4 list-disc">
              {lines.map((line, lineIdx) => (
                <li key={`li-${blockIdx}-${lineIdx}`} className="leading-[1.5]">
                  {renderInline(line.replace(/^([-*•]|\d+[.)])\s+/, ''), `li-${blockIdx}-${lineIdx}`)}
                </li>
              ))}
            </ul>
          )
        }
        return (
          <div key={`p-${blockIdx}`} className="space-y-1.5">
            {lines.map((line, lineIdx) => {
              const heading = line.match(/^#{1,3}\s+(.+)$/)
              if (heading) {
                return (
                  <div key={`h-${blockIdx}-${lineIdx}`} className="text-[15.5px] font-semibold text-white leading-snug">
                    {renderInline(heading[1], `h-${blockIdx}-${lineIdx}`)}
                  </div>
                )
              }
              return (
                <p key={`line-${blockIdx}-${lineIdx}`} className="leading-[1.55]">
                  {renderInline(line, `p-${blockIdx}-${lineIdx}`)}
                </p>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

function ReplyPixels({ leaving }: { leaving: boolean }) {
  const cols = 16
  const rows = 10
  return (
    <div className={`doit-reply-pixels ${leaving ? 'is-out' : 'is-in'}`} aria-hidden="true">
      {Array.from({ length: cols * rows }, (_, i) => {
        const row = Math.floor(i / cols)
        const col = i % cols
        const delay = leaving ? row * 14 + col * 5 : (rows - 1 - row) * 16 + col * 5
        return <span key={i} style={{ animationDelay: `${delay}ms` }} />
      })}
    </div>
  )
}

function replyCanShareLine(text: string): boolean {
  const clean = text.replace(/\r/g, '').trim()
  if (!clean || clean.includes('\n')) return false
  return !/^([-*•]|\d+[.)])\s+/.test(clean)
}

function ReplyPanel({
  tone,
  text,
  leaving,
  onPin,
  onDismiss
}: {
  tone: 'done' | 'error' | 'answer'
  text: string
  leaving: boolean
  onPin: () => void
  onDismiss: () => void
}) {
  const bodyRef = useRef<HTMLDivElement>(null)
  const [singleLine, setSingleLine] = useState(() => replyCanShareLine(text))

  useLayoutEffect(() => {
    setSingleLine(replyCanShareLine(text))
  }, [text])

  useLayoutEffect(() => {
    if (!singleLine || !bodyRef.current) return
    if (bodyRef.current.scrollHeight > 32) setSingleLine(false)
  }, [text, singleLine])

  return (
    <div
      data-interactive="true"
      onClick={onPin}
      className={`doit-reply ${singleLine ? 'is-single' : ''} ${leaving ? 'doit-reply-out is-leaving' : 'doit-reply-in'} ${tone === 'error' ? 'is-error' : ''}`}
    >
      <ReplyPixels leaving={leaving} />
      <div className="doit-reply-head">
        <HoverTip label="Close" side="left">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onDismiss()
            }}
            className="doit-press w-[24px] h-[24px] rounded-full flex items-center justify-center text-white/45 hover:text-white hover:bg-white/[0.08] cursor-pointer"
          >
            <X className="w-[13px] h-[13px]" />
          </button>
        </HoverTip>
      </div>
      <div
        ref={bodyRef}
        className={`doit-reply-body text-[14.5px] font-medium leading-[22px] ${singleLine ? '' : 'px-5 pb-4'} ${tone === 'error' ? 'text-[#fecdd3]' : 'text-[#f3f3f3]'}`}
      >
        <FormattedReply text={text} />
      </div>
    </div>
  )
}

const ONBOARD_KEY = 'doit_onboarded_v4'
const VOICE_TIP_KEY = 'doit_voice_tip_dismissed_v2'
const DEFAULT_BUDDY_KEY = 'doit_default_buddy_v1'
const STACK_POS_KEY = 'doit_stack_pos_v2'
const EDGE_GAP = 16
const STACK_W = 400
const STACK_H = 156
const REPLY_W = 400
const REPLY_LINE_H = 22
const REPLY_MAX_LINES = 13
const REPLY_H = 36 + 16 + REPLY_LINE_H * REPLY_MAX_LINES

type StackEdge = 'top' | 'bottom' | 'left' | 'right'

interface StackPos {
  edge: StackEdge
  top: number
  right: number
}

function clampFreePos(top: number, right: number): { top: number; right: number } {
  const maxTop = Math.max(EDGE_GAP, window.innerHeight - STACK_H - EDGE_GAP)
  const maxRight = Math.max(EDGE_GAP, window.innerWidth - STACK_W - EDGE_GAP)
  return {
    top: Math.min(Math.max(EDGE_GAP, Math.round(top)), maxTop),
    right: Math.min(Math.max(EDGE_GAP, Math.round(right)), maxRight)
  }
}

function snapStackPos(top: number, right: number): StackPos {
  const free = clampFreePos(top, right)
  const left = window.innerWidth - free.right - STACK_W
  const bottom = window.innerHeight - free.top - STACK_H
  const edge = (
    [
      ['right', free.right],
      ['left', left],
      ['top', free.top],
      ['bottom', bottom]
    ] as Array<[StackEdge, number]>
  ).sort((a, b) => a[1] - b[1])[0][0]

  if (edge === 'right') return { edge, top: free.top, right: EDGE_GAP }
  if (edge === 'left') return { edge, top: free.top, right: window.innerWidth - STACK_W - EDGE_GAP }

  const centeredRight = Math.max(EDGE_GAP, Math.round((window.innerWidth - STACK_W) / 2))
  if (edge === 'top') return { edge, top: EDGE_GAP, right: centeredRight }

  const overlapsReply = centeredRight < REPLY_W + EDGE_GAP * 2
  const bottomTop = overlapsReply
    ? window.innerHeight - REPLY_H - STACK_H - EDGE_GAP * 2
    : window.innerHeight - STACK_H - EDGE_GAP
  return { edge, top: Math.max(EDGE_GAP, bottomTop), right: centeredRight }
}

function readStackPos(): StackPos {
  try {
    const saved = JSON.parse(localStorage.getItem(STACK_POS_KEY) || '') as Partial<StackPos>
    if (typeof saved.top === 'number' && typeof saved.right === 'number') {
      return snapStackPos(saved.top, saved.right)
    }
  } catch {
    // use default
  }
  return snapStackPos(Math.round(window.innerHeight * 0.32), EDGE_GAP)
}
export const MIC_DEVICE_KEY = 'doit_mic_device_v1'
export const SPEAK_REPLIES_KEY = 'doit_speak_replies_v1'

const WAVE_BARS = 16
const IDLE_BANDS = Array.from({ length: WAVE_BARS }, () => 0.06)

function speechBands(bins: Uint8Array): number[] {
  const usable = Math.max(WAVE_BARS, Math.floor(bins.length * 0.58))
  const size = Math.max(1, Math.floor(usable / WAVE_BARS))
  return Array.from({ length: WAVE_BARS }, (_, i) => {
    let sum = 0
    for (let j = 0; j < size; j++) sum += bins[i * size + j] || 0
    return Math.min(1, sum / size / 210)
  })
}

function SpeechWave({
  bands,
  amp,
  active,
  listening,
  mirror
}: {
  bands: number[]
  amp: number
  active: boolean
  listening?: boolean
  mirror?: boolean
}) {
  const levels = bands.length === WAVE_BARS ? bands : IDLE_BANDS
  const quiet = Boolean(listening) && amp < 0.1
  return (
    <div
      className={`doit-speech-wave${mirror ? ' is-mirror' : ''}${quiet ? ' is-listening' : ''}`}
      aria-hidden="true"
    >
      {levels.map((band, i) => {
        const towardSprite = mirror ? i / (WAVE_BARS - 1) : 1 - i / (WAVE_BARS - 1)
        const envelope = 0.28 + towardSprite * 0.72
        const live = active ? Math.max(0.08, band * 0.7 + amp * 0.55) : 0.1
        const height = Math.max(4, Math.round((4 + live * envelope * 36) * 10) / 10)
        return (
          <span
            key={i}
            style={quiet ? { animationDelay: `${(mirror ? WAVE_BARS - 1 - i : i) * 42}ms` } : { height }}
          />
        )
      })}
    </div>
  )
}

export const OrbView: React.FC<OrbViewProps> = ({ snapshot }) => {
  const [command, setCommand] = useState('')
  const [showVoiceTip, setShowVoiceTip] = useState(() => !localStorage.getItem(VOICE_TIP_KEY))
  const [showOnboarding, setShowOnboarding] = useState(() => !localStorage.getItem(ONBOARD_KEY))
  const [onboardStep, setOnboardStep] = useState(0)
  const [speakReplies, setSpeakReplies] = useState(() => localStorage.getItem(SPEAK_REPLIES_KEY) !== '0')
  // Continuous speech is always enabled — no manual toggle needed!
  const continuous = true
  const [permStatus, setPermStatus] = useState<{ mic: boolean; screen: boolean }>({
    mic: false,
    screen: false
  })
  const [resultText, setResultText] = useState<string | null>(null)
  const [resultTitle, setResultTitle] = useState('DOIT')
  const [replyPinned, setReplyPinned] = useState(true)
  const [replyLeaving, setReplyLeaving] = useState(false)
  const [replyAnim, setReplyAnim] = useState(0)
  const [pendingWork, setPendingWork] = useState(false)
  const [stackPos, setStackPos] = useState(() => readStackPos())
  const sawWorkRef = useRef(false)
  const replyLeaveTimerRef = useRef<number | null>(null)
  const [liveTranscript, setLiveTranscript] = useState('')
  const [onboardHeard, setOnboardHeard] = useState('')
  const liveTranscriptRef = useRef('')
  const [isSpeaking, setIsSpeaking] = useState(false)
  const [amp, setAmp] = useState(0)
  const [waveBands, setWaveBands] = useState<number[]>(IDLE_BANDS)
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
  const vadTimerRef = useRef<number | null>(null)
  const [micDeviceId, setMicDeviceId] = useState(() => localStorage.getItem(MIC_DEVICE_KEY) || '')
  const vadRef = useRef<AdaptiveVad>(new AdaptiveVad())
  const lastTaskIdRef = useRef<string | null>(null)
  const lastReplyKeyRef = useRef('')
  const resultTextRef = useRef<string | null>(null)
  const pendingReplyRef = useRef<{ title: string; text: string } | null>(null)
  const continuousRef = useRef(continuous)
  continuousRef.current = continuous
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null)
  const ttsPlayingUntilRef = useRef<number>(0)
  const ttsPlayerRef = useRef(new PcmTtsPlayer())
  const ttsPlayIdRef = useRef(0)

  const stopLocalSpeech = () => {
    ttsPlayerRef.current.stop()
    ttsAudioRef.current?.pause()
    ttsAudioRef.current = null
    ttsPlayingUntilRef.current = 0
  }

  // Stream Bulbul PCM as it arrives, and keep the REST WAV path as a fallback.
  useEffect(() => {
    void window.DOIT?.setSpeakReplies?.(localStorage.getItem(SPEAK_REPLIES_KEY) !== '0')
    const player = ttsPlayerRef.current
    const unsubStart = window.DOIT?.onSpeakPcmStart?.(({ id, sampleRate }) => {
      if (localStorage.getItem(SPEAK_REPLIES_KEY) === '0') return
      ttsPlayIdRef.current = id
      ttsAudioRef.current?.pause()
      ttsAudioRef.current = null
      void player.start(sampleRate, id)
      ttsPlayingUntilRef.current = performance.now() + 400
    })
    const unsubChunk = window.DOIT?.onSpeakPcmChunk?.(({ id, pcmBase64 }) => {
      if (id !== ttsPlayIdRef.current) return
      void player.push(base64ToBytes(pcmBase64), id).then(() => {
        ttsPlayingUntilRef.current = Math.max(ttsPlayingUntilRef.current, player.playingUntil)
      })
    })
    const unsubEnd = window.DOIT?.onSpeakPcmEnd?.(({ id }) => {
      if (id !== ttsPlayIdRef.current) return
      player.finish(id)
      ttsPlayingUntilRef.current = Math.max(performance.now() + 340, player.playingUntil)
    })
    const unsubStop = window.DOIT?.onSpeakStop?.(() => {
      stopLocalSpeech()
    })
    const unsubWav = window.DOIT?.onSpeakAudio?.(({ audioBase64, mimeType }) => {
      try {
        if (localStorage.getItem(SPEAK_REPLIES_KEY) === '0') return
        stopLocalSpeech()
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
      unsubStart?.()
      unsubChunk?.()
      unsubEnd?.()
      unsubStop?.()
      unsubWav?.()
      stopLocalSpeech()
    }
  }, [])

  // Custom pointer-drag state (no -webkit-app-region: drag -> zero Windows DWM white strip!)
  const dragRef = useRef<{ active: boolean; moved: boolean; lastX: number; lastY: number }>({
    active: false,
    moved: false,
    lastX: 0,
    lastY: 0
  })
  const stackPosRef = useRef(stackPos)
  stackPosRef.current = stackPos

  useEffect(() => {
    const onResize = () => {
      const snapped = snapStackPos(stackPosRef.current.top, stackPosRef.current.right)
      stackPosRef.current = snapped
      setStackPos(snapped)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const state = snapshot?.companionState || 'idle'
  const isListening = state === 'listening'
  const isWorking = pendingWork || state === 'processing' || state === 'executing'
  const isActive =
    state === 'listening' ||
    isWorking ||
    state === 'awaiting'

  const startPointerDrag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return
    dragRef.current = { active: true, moved: false, lastX: e.screenX, lastY: e.screenY }
    const freeDrag = { top: stackPosRef.current.top, right: stackPosRef.current.right }
    const onMove = (ev: PointerEvent) => {
      if (!dragRef.current.active) return
      const dx = ev.screenX - dragRef.current.lastX
      const dy = ev.screenY - dragRef.current.lastY
      if (Math.abs(dx) + Math.abs(dy) >= 2) {
        dragRef.current.moved = true
        dragRef.current.lastX = ev.screenX
        dragRef.current.lastY = ev.screenY
        freeDrag.top += dy
        freeDrag.right -= dx
        const next = snapStackPos(freeDrag.top, freeDrag.right)
        stackPosRef.current = next
        setStackPos(next)
      }
    }
    const onUp = () => {
      dragRef.current.active = false
      const snapped = snapStackPos(stackPosRef.current.top, stackPosRef.current.right)
      stackPosRef.current = snapped
      setStackPos(snapped)
      localStorage.setItem(STACK_POS_KEY, JSON.stringify(snapped))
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

  useEffect(() => {
    liveTranscriptRef.current = liveTranscript
  }, [liveTranscript])

  // Show a readable answer/ask card whenever DOIT replies, asks, or fails.
  resultTextRef.current = resultText

  const showReply = (title: string, text: string) => {
    if (resultTextRef.current && resultTextRef.current !== text) {
      pendingReplyRef.current = { title, text }
      setReplyLeaving(true)
      if (replyLeaveTimerRef.current) window.clearTimeout(replyLeaveTimerRef.current)
      replyLeaveTimerRef.current = window.setTimeout(() => {
        const next = pendingReplyRef.current
        pendingReplyRef.current = null
        if (next) {
          setResultTitle(next.title)
          setResultText(next.text)
          setReplyAnim((n) => n + 1)
        }
        setReplyLeaving(false)
        replyLeaveTimerRef.current = null
      }, 320)
      setDocked(false)
      return
    }
    setResultTitle(title)
    setResultText(text)
    setReplyLeaving(false)
    setReplyAnim((n) => n + 1)
    setDocked(false)
  }

  useEffect(() => {
    const reply = snapshot?.lastReply
    if (reply?.text) {
      const key = `${reply.kind}:${reply.title}:${reply.text}`
      if (key !== lastReplyKeyRef.current) {
        lastReplyKeyRef.current = key
        showReply(reply.title || 'DOIT', reply.text)
      }
      return
    }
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
        showReply(latest.status === 'FAILED' ? 'Could not finish' : 'DOIT', msg)
      }
    }
  }, [snapshot?.lastReply, snapshot?.tasks])

  const dismissReply = (immediate = false) => {
    if (replyLeaveTimerRef.current) {
      window.clearTimeout(replyLeaveTimerRef.current)
      replyLeaveTimerRef.current = null
    }
    pendingReplyRef.current = null
    if (immediate) {
      setReplyLeaving(false)
      setResultText(null)
      return
    }
    setReplyLeaving(true)
    replyLeaveTimerRef.current = window.setTimeout(() => {
      setResultText(null)
      setReplyLeaving(false)
      replyLeaveTimerRef.current = null
    }, 420)
  }

  useEffect(() => {
    return () => {
      if (replyLeaveTimerRef.current) window.clearTimeout(replyLeaveTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (state === 'processing' || state === 'executing') {
      sawWorkRef.current = true
      setPendingWork(true)
    }
    if (state === 'awaiting' || state === 'listening' || resultText) {
      setPendingWork(false)
    }
    if (state === 'idle' && sawWorkRef.current) {
      sawWorkRef.current = false
      setPendingWork(false)
    }
  }, [state, resultText])

  useEffect(() => {
    if (!pendingWork || sawWorkRef.current || state !== 'idle') return
    const timer = window.setTimeout(() => setPendingWork(false), 8000)
    return () => window.clearTimeout(timer)
  }, [pendingWork, state])

  useEffect(() => {
    const onMic = () => setMicDeviceId(localStorage.getItem(MIC_DEVICE_KEY) || '')
    window.addEventListener('doit-mic-changed', onMic)
    return () => window.removeEventListener('doit-mic-changed', onMic)
  }, [])

  useEffect(() => {
    const unsub = window.DOIT?.onSttEvent?.((ev) => {
      if ((ev.type === 'partial' || ev.type === 'final') && ev.text) {
        setLiveTranscript(ev.text)
        if (ev.type === 'final') {
          setOnboardHeard(ev.text)
          window.setTimeout(() => setLiveTranscript(''), 2800)
        }
      }
    })
    return () => unsub?.()
  }, [])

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
    const captureActive = voiceSessionActive || Boolean(snapshot?.wakeWordEnabled)
    if (!captureActive) {
      setIsSpeaking(false)
      setAmp(0)
      setWaveBands(IDLE_BANDS)
      setLiveTranscript('')
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      if (vadTimerRef.current) window.clearInterval(vadTimerRef.current)
      vadTimerRef.current = null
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
    const POST_ROLL_MS = 280
    const MAX_UTTERANCE_SAMPLES = 16000 * 28 // stay under Saaras 30s REST limit
    const MIN_UTTERANCE_SAMPLES = 16000 * 0.28 // keep short words like "yes" / "haan"

    let preRollChunks: Int16Array[] = []
    let preRollSamples = 0
    let activeChunks: Int16Array[] = []
    let activeSamples = 0
    let capturingSpeech = false
    let speechPeakRms = 0
    let bargeInSince = 0
    let inFlightStt = false
    let postRollUntil = 0
    let streamLive = false
    let streamSettled = false
    let streamRest = new Int16Array(0)
    const pendingStream: Int16Array[] = []
    let pendingStreamSamples = 0
    const pendingWavs: string[] = []
    const pendingFallbackWavs: string[] = []

    const emitStreamFrames = (pcm16: Int16Array) => {
      if (!window.DOIT?.sttChunk) return
      const taken = takePcm16Frames(streamRest, pcm16, 1600)
      streamRest = new Int16Array(taken.rest)
      for (const frame of taken.frames) {
        window.DOIT.sttChunk(pcm16ToBase64(frame))
      }
    }

    const pushStreamPcm = (pcm16: Int16Array) => {
      if (streamLive) {
        emitStreamFrames(pcm16)
        return
      }
      if (streamSettled) return
      pendingStream.push(pcm16)
      pendingStreamSamples += pcm16.length
      while (pendingStreamSamples > 16000 * 1.2 && pendingStream.length > 1) {
        const removed = pendingStream.shift()!
        pendingStreamSamples -= removed.length
      }
    }

    void window.DOIT?.startRealtimeListen?.()
      .then((res) => {
        if (cancelled) return
        streamSettled = true
        streamLive = Boolean(res?.ok)
        if (streamLive) {
          for (const chunk of pendingStream) emitStreamFrames(chunk)
          pendingFallbackWavs.length = 0
        } else {
          while (pendingFallbackWavs.length > 0) {
            const wav = pendingFallbackWavs.shift()
            if (!wav) break
            if (inFlightStt) pendingWavs.push(wav)
            else sendWav(wav)
          }
        }
        pendingStream.length = 0
        pendingStreamSamples = 0
      })
      .catch(() => {
        if (!cancelled) {
          streamSettled = true
          streamLive = false
        }
      })
    const unsubStt = window.DOIT?.onSttEvent?.((ev) => {
      if (ev.type === 'offline') streamLive = false
    })

    const sendWav = (b64: string) => {
      setLiveTranscript('Listening…')
      inFlightStt = true
      void (async () => {
        try {
          const res = await window.DOIT!.submitAudio(b64, 'audio/wav').catch(() => ({ transcript: '', live: false }))
          if (!cancelled && res.transcript) {
            setLiveTranscript(res.transcript)
            setTimeout(() => {
              if (!cancelled) setLiveTranscript('')
            }, 2800)
          } else if (!cancelled) {
            setLiveTranscript('')
          }
        } finally {
          inFlightStt = false
          const next = pendingWavs.shift()
          if (!cancelled && next) sendWav(next)
        }
      })()
    }

    const flushUtterance = () => {
      if (!capturingSpeech) return
      capturingSpeech = false
      postRollUntil = 0
      const chunksToSend = activeChunks
      const totalSamples = activeSamples
      activeChunks = []
      activeSamples = 0
      speechPeakRms = 0
      setIsSpeaking(false)
      window.DOIT?.setSpeakingState?.(false)

      if (streamLive) return

      const peak = pcm16Peak(chunksToSend)
      // Drop faint room noise or tiny clicks locally — keep quiet laptop speech.
      if (cancelled || totalSamples < MIN_UTTERANCE_SAMPLES || peak < 0.008 || !window.DOIT) {
        return
      }

      const wavBytes = encodePcm16ToWavBytes(normalizePcm16Chunks(chunksToSend), 16000)
      const b64 = uint8ToBase64(wavBytes)
      if (!streamSettled) {
        pendingFallbackWavs.push(b64)
        return
      }
      if (inFlightStt) pendingWavs.push(b64)
      else sendWav(b64)
    }

    const audioConstraint: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
      sampleRate: 48000
    }
    if (micDeviceId) audioConstraint.deviceId = { exact: micDeviceId }

    const startMic = (constraints: MediaTrackConstraints) =>
      navigator.mediaDevices.getUserMedia({ audio: constraints })

    startMic(audioConstraint)
      .catch(() => startMic({
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1
      }))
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

          const ttsActiveNow =
            performance.now() < Math.max(ttsPlayingUntilRef.current, ttsPlayerRef.current.playingUntil)
          const sendSilence = ttsActiveNow && !capturingSpeech
          pushStreamPcm(sendSilence ? new Int16Array(pcm16.length) : pcm16)

          if (capturingSpeech) {
            activeChunks.push(pcm16)
            activeSamples += pcm16.length
            if (postRollUntil > 0 && performance.now() >= postRollUntil) {
              flushUtterance()
            } else if (activeSamples >= MAX_UTTERANCE_SAMPLES) {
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
          if (ctx.state !== 'running') void ctx.resume()
          const now = performance.now()
          analyser.getByteFrequencyData(bins)
          const { rms, speechBandRatio } = analyzeFrequencyBins(bins, ctx.sampleRate, analyser.fftSize)

          // While DOIT itself is speaking (Bulbul v3), guard against self-echo triggering false interrupts!
          const ttsActive = now < Math.max(ttsPlayingUntilRef.current, ttsPlayerRef.current.playingUntil)
          if (ttsActive && !capturingSpeech) {
            setAmp(Math.min(1, rms * 4))
            setWaveBands(speechBands(bins))
            // Allow deliberate user barge-in ONLY on sustained loud close-mic speech
            const bargeThreshold = Math.max(0.12, vad.getNoiseFloor() * 4.5)
            if (rms >= bargeThreshold && speechBandRatio >= 0.45) {
              if (bargeInSince === 0) bargeInSince = now
              if (now - bargeInSince >= 160) {
                bargeInSince = 0
                ttsPlayerRef.current.stop()
                ttsAudioRef.current?.pause()
                ttsAudioRef.current = null
                ttsPlayingUntilRef.current = 0
                void window.DOIT?.stopSpeak?.()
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
            return
          }

          bargeInSince = 0
          vad.setThinkingHold(looksUnfinishedUtterance(liveTranscriptRef.current))
          const out = vad.processFrame(rms, speechBandRatio, now)
          setAmp(Math.min(1, out.rms * 9))
          setWaveBands(speechBands(bins))

          if (capturingSpeech && out.rms > speechPeakRms) {
            speechPeakRms = out.rms
          }

          if (out.startedNow) {
            if (capturingSpeech && postRollUntil > 0) {
              // Speech resumed during the hang — keep the same utterance.
              postRollUntil = 0
            } else {
              capturingSpeech = true
              postRollUntil = 0
              activeChunks = [...preRollChunks]
              activeSamples = preRollSamples
              speechPeakRms = out.rms
            }
            setIsSpeaking(true)
            window.DOIT?.setSpeakingState?.(true)
          } else if (out.endedNow && capturingSpeech && postRollUntil === 0) {
            postRollUntil = now + POST_ROLL_MS
          }
          if (postRollUntil > 0 && now >= postRollUntil) {
            flushUtterance()
          }
        }
        const onVis = () => {
          if (ctx.state === 'suspended') ctx.resume().catch(() => {})
        }
        document.addEventListener('visibilitychange', onVis)
        vadTimerRef.current = window.setInterval(tick, 20)
        tick()
        const prevCleanup = () => document.removeEventListener('visibilitychange', onVis)
        ;(ctx as AudioContext & { __doitVisCleanup?: () => void }).__doitVisCleanup = prevCleanup
      })
      .catch(() => {
        setAmp(0)
        setIsSpeaking(false)
      })

    return () => {
      cancelled = true
      streamLive = false
      unsubStt?.()
      void window.DOIT?.stopRealtimeListen?.()
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      if (vadTimerRef.current) window.clearInterval(vadTimerRef.current)
      vadTimerRef.current = null
      const ctx = audioCtxRef.current as (AudioContext & { __doitVisCleanup?: () => void }) | null
      ctx?.__doitVisCleanup?.()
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
  }, [voiceSessionActive, micDeviceId, snapshot?.wakeWordEnabled])

  const dismissVoiceTip = () => {
    setShowVoiceTip(false)
    localStorage.setItem(VOICE_TIP_KEY, '1')
  }

  useEffect(() => {
    void window.DOIT?.setOnboardingDemo?.(showOnboarding)
    if (!showOnboarding) setOnboardHeard('')
  }, [showOnboarding])

  useEffect(() => {
    if (!showOnboarding || onboardStep !== 2) return
    setVoiceSessionActive(true)
    if (!isListening) window.DOIT?.toggleListening()
    return () => {
      setVoiceSessionActive(false)
      void window.DOIT?.getSnapshot?.().then((snap) => {
        if (snap?.companionState === 'listening' || snap?.micActive) window.DOIT?.toggleListening()
        else void window.DOIT?.stopRealtimeListen?.()
      })
    }
  }, [showOnboarding, onboardStep])

  const finishOnboarding = () => {
    setShowOnboarding(false)
    setDocked(false)
    localStorage.setItem(ONBOARD_KEY, '1')
    void window.DOIT?.setOnboardingDemo?.(false)
    setVoiceSessionActive(false)
    if (isListening) window.DOIT?.toggleListening()
    else void window.DOIT?.stopRealtimeListen?.()
  }

  const runIntent = async (text: string) => {
    const clean = text.trim()
    if (!clean) return
    setCommand('')
    setPendingWork(true)
    sawWorkRef.current = false
    dismissVoiceTip()
    try {
      await window.DOIT?.submitIntent(clean)
    } catch {
      setPendingWork(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isWorking) return
    await runIntent(command)
  }

  const handleMicClick = () => {
    if (dragRef.current.moved) return
    dismissVoiceTip()
    setVoiceSessionActive(true)
    if (!isListening) window.DOIT?.toggleListening()
  }

  const handleStop = () => {
    if (dragRef.current.moved) return
    setVoiceSessionActive(false)
    setPendingWork(false)
    sawWorkRef.current = false
    stopLocalSpeech()
    setIsSpeaking(false)
    setLiveTranscript('')
    window.DOIT?.stopAll()
  }

  const dockToBall = () => {
    setShowVoiceTip(false)
    if (voiceSessionActive || isListening || isSpeaking) {
      setVoiceSessionActive(false)
      setPendingWork(false)
      sawWorkRef.current = false
      stopLocalSpeech()
      setIsSpeaking(false)
      setLiveTranscript('')
      window.DOIT?.stopAll()
    }
    setDocked(true)
  }

  const handlePeekClick = () => {
    if (dragRef.current.moved || ballOpening) return
    setBallOpening(true)
    setTimeout(() => {
      setBallOpening(false)
      setDocked(false)
    }, 320)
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
      if (!target?.closest('[data-context-menu="true"]') && !target?.closest('[data-buddy-menu="true"]')) {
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
      ? 'Need a quick detail'
      : snapshot?.companionLabel && !/^(ready|idle|listening|stopped)$/i.test(snapshot.companionLabel)
        ? snapshot.companionLabel
        : 'Thinking…'

  const logoIsBlue = isSpeaking || isWorking
  const showDockedPeek = docked && !voiceSessionActive && !showOnboarding
  const stackEdge: StackEdge = showDockedPeek ? 'right' : stackPos.edge
  const stackAlign =
    stackEdge === 'left' ? 'items-start' : stackEdge === 'right' ? 'items-end' : 'items-center'
  const replyTone: 'done' | 'error' | 'answer' =
    resultTitle === 'Could not finish' || resultTitle === 'Stopped' || snapshot?.lastReply?.kind === 'error'
      ? 'error'
      : resultTitle === 'Done'
        ? 'done'
        : 'answer'
  return (
    <div
      className="relative w-full h-full bg-transparent overflow-hidden"
    >
      <div
        className={`absolute flex flex-col gap-2.5 ${stackAlign} ${showDockedPeek ? 'pr-0' : ''}`}
        style={
          showDockedPeek
            ? { top: Math.max(12, stackPos.top - 8), right: 0 }
            : stackPos.edge === 'left'
              ? { top: stackPos.top, left: EDGE_GAP }
              : stackPos.edge === 'right'
                ? { top: stackPos.top, right: EDGE_GAP }
                : { top: stackPos.top, left: `calc(50% - ${STACK_W / 2}px)` }
        }
      >
      {showDockedPeek ? (
        /* DOCKED RIGHT-EDGE POKEBALL: Hover shows "Got any questions?" popup; click summons buddy; right-click opens menu */
        <div
          className="relative flex items-center gap-2"
          onMouseEnter={() => { if (!contextMenuOpen) setBallHovered(true) }}
          onMouseLeave={() => setBallHovered(false)}
          onContextMenu={openContextMenu}
        >
          {ballHovered && !ballOpening && !contextMenuOpen && (
            <div
              className="doit-glass relative px-3.5 py-2 rounded-[14px] text-[12.5px] font-medium text-white whitespace-nowrap pointer-events-none pokemon-pop"
            >
              Got any questions?
              <span className="doit-glass w-2.5 h-2.5 rotate-45 absolute top-1/2 -right-[5px] -translate-y-1/2" />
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
      ) : showOnboarding ? null : (
        /* OPENED STATE: Pokemon pops out asking what work it can help with + Control computer pill right below */
        <div className={`relative flex flex-col ${stackAlign} gap-2 doit-stack`}>
          <div
            data-interactive="true"
            className={`flex items-end gap-2 pokemon-pop ${stackEdge === 'left' ? 'flex-row-reverse pl-1' : 'pr-1'}`}
          >
            <div
              className="doit-glass rounded-[14px] px-3 py-2 text-[12.5px] font-medium text-white"
            >
              {state === 'awaiting'
                ? 'Need a quick detail'
                : voiceSessionActive || isListening
                  ? 'Listening…'
                  : 'What work can I help with?'}
            </div>
            {(voiceSessionActive || isListening || isSpeaking) && (
              <SpeechWave
                bands={waveBands}
                amp={amp}
                active={isSpeaking || voiceSessionActive || isListening}
                listening={voiceSessionActive || isListening}
              />
            )}
            <HoverTip label="Change buddy and settings" side={stackEdge === 'left' ? 'top' : 'left'}>
            <button
              type="button"
              data-interactive="true"
              data-buddy-menu="true"
              onPointerDown={startPointerDrag}
              onClick={() => {
                if (dragRef.current.moved) return
                setContextMenuOpen((open) => !open)
              }}
              className="cursor-pointer bg-transparent border-0 p-0 hover:scale-110 transition-transform"
            >
              <img
                src={buddy.src}
                alt={buddy.name}
                draggable={false}
                className={`${voiceSessionActive || isListening ? 'w-[62px] h-[62px]' : 'w-[54px] h-[54px]'} object-contain ${isWorking ? 'pokemon-work' : 'pokemon-float'}`}
                style={{
                  imageRendering: 'pixelated',
                  filter: logoIsBlue ? 'drop-shadow(0 0 10px rgba(255,255,255,0.28))' : 'none'
                }}
              />
            </button>
            </HoverTip>
            {(voiceSessionActive || isListening || isSpeaking) && (
              <SpeechWave
                bands={waveBands}
                amp={amp}
                active={isSpeaking || voiceSessionActive || isListening}
                listening={voiceSessionActive || isListening}
                mirror
              />
            )}
          </div>

          {liveTranscript && !isWorking && (voiceSessionActive || isListening) && (
            <div className="doit-glass doit-listen-chip px-3.5 py-2 rounded-[14px] text-[12.5px] font-medium text-white max-w-[400px] leading-snug">
              {liveTranscript}
            </div>
          )}

          <div className="relative" data-interactive="true">
            <form
              onSubmit={handleSubmit}
              onPointerDown={startPointerDrag}
              className={`doit-glass-pill doit-search-pill h-[46px] w-[400px] rounded-[12px] flex items-center pl-3.5 pr-1.5 gap-2 cursor-grab active:cursor-grabbing ${isWorking ? 'is-busy' : ''}`}
            >
              <Search className="w-[16px] h-[16px] text-[#8d8d8d] shrink-0" />
              {isWorking ? (
                <div className="flex-1 min-w-0 flex items-center gap-2 text-[14px] text-[#cfcfcf]">
                  <span className="truncate">{statusText}</span>
                  <span className="flex items-center gap-1">
                    <span className="doit-dot" />
                    <span className="doit-dot" />
                    <span className="doit-dot" />
                  </span>
                </div>
              ) : (
                <input
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  onPointerDown={(e) => {
                    e.stopPropagation()
                    void window.DOIT?.focusOrb?.()
                  }}
                  placeholder={state === 'awaiting' ? 'Type your answer' : 'Ask DOIT'}
                  className="flex-1 min-w-0 bg-transparent text-[14px] text-[#f3f3f3] placeholder:text-[#8d8d8d] outline-none cursor-text"
                />
              )}
              {isWorking ? (
                <HoverTip label="Stop">
                  <button
                    type="button"
                    onClick={handleStop}
                    className="doit-press h-[28px] px-2.5 rounded-[10px] bg-white/[0.08] hover:bg-white/[0.14] text-[11px] font-medium text-white/85 cursor-pointer shrink-0"
                  >
                    Stop
                  </button>
                </HoverTip>
              ) : command.trim() ? (
                <HoverTip label="Send">
                  <button
                    type="submit"
                    className="doit-press doit-send w-[30px] h-[30px] rounded-full flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <ArrowUp className="w-[15px] h-[15px]" />
                  </button>
                </HoverTip>
              ) : voiceSessionActive || isListening ? (
                <HoverTip label="Stop listening">
                  <button
                    type="button"
                    onClick={handleStop}
                    className="doit-press w-[28px] h-[28px] rounded-full flex items-center justify-center bg-white/[0.10] text-white hover:bg-white/[0.16] cursor-pointer shrink-0"
                  >
                    <Square className="w-[11px] h-[11px] fill-current" />
                  </button>
                </HoverTip>
              ) : (
                <HoverTip label="Voice input">
                  <button
                    type="button"
                    onClick={handleMicClick}
                    className="doit-press w-[28px] h-[28px] rounded-full flex items-center justify-center text-[#c8c8c8] hover:text-white hover:bg-white/[0.08] cursor-pointer shrink-0"
                  >
                    <Mic className="w-[16px] h-[16px]" />
                  </button>
                </HoverTip>
              )}
              <HoverTip label="Dock to ball">
                <button
                  type="button"
                  onClick={dockToBall}
                  className="doit-press w-[26px] h-[26px] rounded-full flex items-center justify-center text-white/40 hover:text-white hover:bg-white/[0.08] cursor-pointer shrink-0"
                >
                  <X className="w-[12px] h-[12px]" />
                </button>
              </HoverTip>
            </form>
          </div>

          {showVoiceTip && !showOnboarding && !isWorking && !resultText && (
            <div
              data-interactive="true"
              className={`relative mt-2.5 ${
                stackEdge === 'left' ? 'self-start -ml-1' : stackEdge === 'right' ? 'self-end -mr-1' : 'self-center'
              }`}
            >
              <div
                className="w-3 h-3 rotate-45 absolute -top-1.5 right-6"
                style={{
                  background: 'rgba(38, 38, 42, 0.96)',
                  borderLeft: '1px solid rgba(255,255,255,0.14)',
                  borderTop: '1px solid rgba(255,255,255,0.14)'
                }}
              />
              <div className="doit-glass relative rounded-[12px] px-4 py-3 w-[260px]">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[13.5px] font-semibold text-white">
                      DOIT is better with voice
                    </div>
                    <div className="text-[12.5px] text-[#c4c6cc] mt-0.5 leading-snug">
                      Use your computer entirely hands-free.
                    </div>
                  </div>
                  <HoverTip label="Dismiss">
                    <button
                      type="button"
                      onClick={dismissVoiceTip}
                      className="text-[#8e9098] hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </HoverTip>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      </div>

      {showOnboarding && (
        <div className="fixed inset-0 z-50 flex items-center justify-center pointer-events-none">
          <div className="pointer-events-auto flex items-center justify-center">
            <OnboardingCard
              step={onboardStep}
              micAllowed={permStatus.mic}
              screenAllowed={permStatus.screen}
              launchAtStartup={snapshot?.launchAtStartup ?? false}
              speakReplies={speakReplies}
              heard={onboardHeard || liveTranscript}
              listening={voiceSessionActive || isListening}
              onClose={finishOnboarding}
              onSkip={finishOnboarding}
              onBack={() => setOnboardStep((s) => Math.max(0, s - 1))}
              onToggleStartup={() => window.DOIT?.setStartup(!(snapshot?.launchAtStartup ?? false))}
              onToggleSpeak={() => {
                const next = !speakReplies
                setSpeakReplies(next)
                localStorage.setItem(SPEAK_REPLIES_KEY, next ? '1' : '0')
                void window.DOIT?.setSpeakReplies?.(next)
                if (!next) stopLocalSpeech()
              }}
              onSpeak={() => {
                setVoiceSessionActive(true)
                if (!isListening) window.DOIT?.toggleListening()
              }}
              onDemoFilled={() => {
                setVoiceSessionActive(false)
                if (isListening) window.DOIT?.toggleListening()
                else void window.DOIT?.stopRealtimeListen?.()
              }}
              onContinue={() => {
                if (onboardStep === 0) setOnboardStep(1)
                else if (onboardStep === 1) {
                  void (async () => {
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
                    setOnboardStep(2)
                  })()
                } else if (onboardStep === 2) {
                  setOnboardStep(3)
                } else {
                  finishOnboarding()
                }
              }}
            />
          </div>
        </div>
      )}

      {(snapshot?.checklist?.length || 0) > 0 && isWorking && !showOnboarding && (
        <div
          data-interactive="true"
          className={`fixed right-4 z-30 doit-glass rounded-[14px] px-3.5 py-3 w-[260px] ${resultText || snapshot?.activeApproval ? 'bottom-36' : 'bottom-4'}`}
        >
          <div className="text-[12px] font-medium text-white/70 mb-1.5">Working through</div>
          {(snapshot?.checklist || []).map((step, idx) => (
            <div key={`${step}-${idx}`} className="text-[12.5px] text-white/90 leading-snug">
              {idx + 1}. {step}
            </div>
          ))}
        </div>
      )}

      {(resultText || snapshot?.activeApproval) && !showOnboarding && (
        <div data-interactive="true" className="fixed right-4 bottom-4 z-40 flex flex-col items-end gap-2">
          {snapshot?.activeApproval && <AskCard approval={snapshot.activeApproval} />}
          {resultText && (
            <ReplyPanel
              key={replyAnim}
              tone={replyTone}
              text={resultText}
              leaving={replyLeaving}
              onPin={() => setReplyPinned(true)}
              onDismiss={() => dismissReply()}
            />
          )}
        </div>
      )}

      {contextMenuOpen && !showOnboarding && (
        <div
          data-interactive="true"
          data-context-menu="true"
          className="doit-glass-strong doit-enter fixed z-50 w-[196px] rounded-[16px] p-1.5"
          style={{
            top: Math.min(stackPos.top + 68, Math.max(12, window.innerHeight - 360)),
            right: stackPos.edge === 'left' ? 'auto' : stackPos.edge === 'right' ? EDGE_GAP : 'auto',
            left:
              stackPos.edge === 'left'
                ? EDGE_GAP
                : stackPos.edge === 'right'
                  ? 'auto'
                  : 'calc(50% - 98px)'
          }}
        >
          <button
            type="button"
            onClick={() => {
              setContextMenuOpen(false)
              if (docked) setDocked(false)
              else dockToBall()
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
                  color: active ? '#ffffff' : 'rgba(255,255,255,0.78)',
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
                {active && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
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
