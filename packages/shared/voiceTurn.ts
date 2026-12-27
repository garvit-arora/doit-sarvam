const STRONG_CUES = [
  ['no', 'no', 'no', 'wait'],
  ['no', 'no', 'wait'],
  ['no', 'wait'],
  ['wait', 'no'],
  ['nahi', 'nahi', 'wait'],
  ['nahi', 'wait'],
  ['nahi', 'nahi'],
  ['scratch', 'that'],
  ['never', 'mind'],
  ['forget', 'that'],
  ['cancel', 'that'],
  ['strike', 'that'],
  ['i', 'mean'],
  ['or', 'rather'],
  ['make', 'that']
]

const WEAK_CUES = [['actually'], ['sorry'], ['matlab']]

const FILLERS = new Set(['um', 'uh', 'er', 'ah', 'hmm', 'mm'])

const CONTINUE_AFTER_ACTUALLY =
  /^(enjoyed|want|wanted|need|needed|think|thought|like|liked|love|loved|hate|feel|felt|am|was|is|are|do|did|have|had|can|could|will|would|it)$/i

const RESTATEMENT_START =
  /^(open|close|fill|send|go|click|type|search|play|start|stop|write|make|call|email|launch|show|hide|switch|kholo|bhejo|bhar|karo|please|can|could)\b/i

const SLOT_WORD =
  /^(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|tonight|am|pm|this|that)$/i

function wordsOf(text: string): string[] {
  return text
    .replace(/[“”]/g, '"')
    .split(/\s+/)
    .map((word) => word.replace(/^[,.;:!?]+|[,.;:!?]+$/g, ''))
    .filter(Boolean)
}

function normalizeSpeech(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function collapseRepeats(words: string[]): string[] {
  const out: string[] = []
  for (const word of words) {
    const prev = out[out.length - 1]
    const key = word.toLowerCase()
    if (prev && prev.toLowerCase() === key && !/^\d+$/.test(word) && key !== 'no' && key !== 'nahi' && key !== 'wait') continue
    out.push(word)
  }
  return out
}

function stripFillers(words: string[]): string[] {
  return words.filter((word) => !FILLERS.has(word.toLowerCase()))
}

function cueAt(words: string[], index: number, cues: string[][]): string[] | null {
  for (const cue of cues) {
    if (index + cue.length > words.length) continue
    if (cue.every((part, offset) => words[index + offset].toLowerCase() === part)) return cue
  }
  return null
}

function findLastCue(words: string[]): { index: number; length: number; strong: boolean } | null {
  for (let i = words.length - 1; i >= 0; i--) {
    const strong = cueAt(words, i, STRONG_CUES)
    if (strong) return { index: i, length: strong.length, strong: true }
    const weak = cueAt(words, i, WEAK_CUES)
    if (!weak) continue
    const before = words.slice(0, i)
    const after = words.slice(i + weak.length)
    if (before.length === 0 || after.length === 0) continue
    if (CONTINUE_AFTER_ACTUALLY.test(after[0])) continue
    return { index: i, length: weak.length, strong: false }
  }
  return null
}

function isRestatement(text: string): boolean {
  const words = wordsOf(text)
  return words.length >= 3 || RESTATEMENT_START.test(text)
}

function replaceTail(left: string, right: string): string {
  const leftWords = wordsOf(left)
  const rightWords = wordsOf(right)
  if (leftWords.length === 0) return isRestatement(right) ? right : left
  if (rightWords.length === 0) return left
  if (isRestatement(right)) return right

  const take = Math.min(rightWords.length, leftWords.length)
  const slotLike = rightWords.every((word) => SLOT_WORD.test(word) || word.length <= 12)
  if (slotLike || take === rightWords.length) {
    return [...leftWords.slice(0, -take), ...rightWords].join(' ')
  }
  return [...leftWords.slice(0, -1), ...rightWords].join(' ')
}

export function endsWithCorrectionCue(text: string): boolean {
  const words = stripFillers(wordsOf(text))
  if (words.length === 0) return false
  for (const cue of STRONG_CUES) {
    if (words.length < cue.length) continue
    const tail = words.slice(-cue.length).map((word) => word.toLowerCase())
    if (cue.every((part, index) => tail[index] === part)) return true
  }
  return false
}

export function applySpokenCorrection(text: string): string {
  const clean = normalizeSpeech(text)
  if (!clean) return ''
  if (/^(yes|yeah|yep|no|nope|haan|han|nahi|nahin|ok|okay)$/i.test(clean)) return clean

  const originalWords = wordsOf(clean)
  let words = collapseRepeats(stripFillers(originalWords))
  let changed = words.length !== originalWords.length
  for (let guard = 0; guard < 4; guard++) {
    const cue = findLastCue(words)
    if (!cue) break
    const left = words.slice(0, cue.index).join(' ')
    const right = words.slice(cue.index + cue.length).join(' ')
    if (!left && !right) break
    if (!left && !isRestatement(right) && !/^(this|that|ye|yeh)$/i.test(right)) break
    changed = true
    if (!right) {
      words = wordsOf(left)
      break
    }
    const pointer = /^(this|that|ye|yeh)$/i.test(right)
    const next = pointer ? right : cue.strong || !isRestatement(right) ? replaceTail(left, right) : right
    words = collapseRepeats(wordsOf(next))
  }
  if (!changed) return clean
  return words.join(' ')
}

export function looksUnfinishedUtterance(text: string): boolean {
  if (endsWithCorrectionCue(text)) return true
  const clean = applySpokenCorrection(text)
  if (!clean) return true
  if (/^(yes|yeah|yep|no|nope|haan|han|nahi|nahin|stop|cancel|ok|okay|thanks|thank you)$/i.test(clean)) {
    return false
  }
  if (/[?!.]$/.test(clean) && !/\b(and|or|but|um+|uh+)$/i.test(clean.replace(/[?!.]+$/, ''))) {
    return false
  }
  if (/[,:;]$/.test(clean)) return true
  if (/\b(and|or|but|the|a|an|to|of|for|with|my|um+|uh+|er+|like|so|then|because|if|that|please|can you|could you)$/i.test(clean)) {
    return true
  }
  return clean.split(/\s+/).length >= 3
}

export function voiceHoldMs(text: string): number {
  const clean = applySpokenCorrection(text)
  if (endsWithCorrectionCue(text)) return 1800
  if (/^(yes|yeah|yep|no|nope|haan|han|nahi|nahin|stop|cancel|ok|okay)$/i.test(clean)) return 280
  if (looksUnfinishedUtterance(text)) return 1600
  if (/[?!.]$/.test(clean)) return 480
  return 640
}

export function mergeVoicePieces(prev: string, next: string): string {
  const left = prev.trim()
  const right = next.trim()
  if (!left) return applySpokenCorrection(right)
  if (!right) return applySpokenCorrection(left)
  const a = left.toLowerCase()
  const b = right.toLowerCase()
  const merged = b.startsWith(a) ? right : a.includes(b) ? left : `${left} ${right}`
  return applySpokenCorrection(merged)
}

export function foldSpokenCommand(text: string): string {
  return applySpokenCorrection(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function isDuplicateSpokenCommand(
  previous: string,
  next: string,
  elapsedMs: number,
  windowMs = 1800
): boolean {
  const left = foldSpokenCommand(previous)
  const right = foldSpokenCommand(next)
  return Boolean(left && right && left === right && elapsedMs >= 0 && elapsedMs < windowMs)
}

export function isShortVoiceReply(text: string): boolean {
  return /^(yes|yeah|yep|no|nope|haan|han|nahi|nahin|ok|okay)$/i.test(text.trim())
}
