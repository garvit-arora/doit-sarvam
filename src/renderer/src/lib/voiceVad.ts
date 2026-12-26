// Noise-robust Voice Activity Detection (VAD) engine using pure Web Audio DSP.
// Filters out fans, AC hum, keyboard clatter, and background chatter with an
// adaptive noise floor, SNR threshold hysteresis, and hang-time endpointing.

export interface VadConfig {
  /** Minimum multiplier above adaptive noise floor to START speaking */
  startSnrRatio: number
  /** Lower multiplier to KEEP speaking (hysteresis prevents choppy cutoffs) */
  stopSnrRatio: number
  /** Absolute minimum RMS floor so dead-quiet rooms never false-trigger */
  minEnergyFloor: number
  /** Minimum consecutive speech duration (ms) before emitting speech start */
  minSpeechMs: number
  /** Silence duration (ms) after speech before ending the utterance */
  endSilenceMs: number
  /** After this much speech, wait longer so mid-sentence pauses are not chopped */
  longUtteranceMs: number
  /** Hang time used once the utterance is already a full sentence */
  longEndSilenceMs: number
  /** Extra wait when the live transcript still sounds unfinished */
  thinkingEndSilenceMs: number
}

export const DEFAULT_VAD_CONFIG: VadConfig = {
  startSnrRatio: 1.9,
  stopSnrRatio: 1.35,
  minEnergyFloor: 0.009,
  minSpeechMs: 120,
  endSilenceMs: 1500,
  longUtteranceMs: 1400,
  longEndSilenceMs: 2100,
  thinkingEndSilenceMs: 2700
}

export interface VadStepOutput {
  isSpeaking: boolean
  noiseFloor: number
  rms: number
  speechRatio: number
  startedNow: boolean
  endedNow: boolean
}

/**
 * Pure stateful VAD core (unit-testable in Node without browser AudioContext).
 */
export class AdaptiveVad {
  private noiseFloor = 0.012
  private speaking = false
  private speechStartAt = 0
  private lastSpeechAt = 0
  private candidateStartAt = 0
  private thinkingHold = false
  public readonly config: VadConfig

  constructor(partial?: Partial<VadConfig>) {
    this.config = { ...DEFAULT_VAD_CONFIG, ...(partial || {}) }
  }

  reset(): void {
    this.speaking = false
    this.speechStartAt = 0
    this.lastSpeechAt = 0
    this.candidateStartAt = 0
    this.thinkingHold = false
  }

  setThinkingHold(active: boolean): void {
    this.thinkingHold = active
  }

  getNoiseFloor(): number {
    return this.noiseFloor
  }

  isSpeaking(): boolean {
    return this.speaking
  }

  /**
   * Process one audio frame.
   * @param rms Frame RMS amplitude (0..1)
   * @param speechBandRatio Fraction of energy inside human voice band (300Hz-3400Hz)
   * @param nowMs Current monotonic timestamp in milliseconds
   */
  processFrame(rms: number, speechBandRatio: number, nowMs: number): VadStepOutput {
    const floor = Math.max(this.config.minEnergyFloor, this.noiseFloor)
    const startThreshold = floor * this.config.startSnrRatio
    const stopThreshold = floor * this.config.stopSnrRatio

    // Require modest vocal-band concentration (300Hz-3400Hz) so fans/hum don't trigger while catching soft laptop mics
    const isVoiceShaped = speechBandRatio >= 0.28
    const aboveStart = rms >= startThreshold && isVoiceShaped
    const aboveStop = rms >= stopThreshold && (isVoiceShaped || rms >= startThreshold)

    let startedNow = false
    let endedNow = false

    if (!this.speaking) {
      // Adapt noise floor quickly when dropping, slowly when rising (tracks steady fan/AC hum)
      const alpha = rms < this.noiseFloor ? 0.12 : 0.025
      this.noiseFloor = Math.max(0.005, Math.min(0.18, this.noiseFloor * (1 - alpha) + rms * alpha))

      if (aboveStart) {
        if (this.candidateStartAt === 0) this.candidateStartAt = nowMs
        if (nowMs - this.candidateStartAt >= this.config.minSpeechMs) {
          this.speaking = true
          this.speechStartAt = this.candidateStartAt
          this.lastSpeechAt = nowMs
          startedNow = true
        }
      } else {
        this.candidateStartAt = 0
      }
    } else {
      if (aboveStop) {
        this.lastSpeechAt = nowMs
      } else {
        const spokenFor = Math.max(0, nowMs - this.speechStartAt)
        const hangMs = this.thinkingHold
          ? this.config.thinkingEndSilenceMs
          : spokenFor >= this.config.longUtteranceMs
            ? this.config.longEndSilenceMs
            : this.config.endSilenceMs
        if (nowMs - this.lastSpeechAt >= hangMs) {
          this.speaking = false
          this.candidateStartAt = 0
          endedNow = true
        }
      }
    }

    return {
      isSpeaking: this.speaking,
      noiseFloor: this.noiseFloor,
      rms,
      speechRatio: speechBandRatio,
      startedNow,
      endedNow
    }
  }

  getUtteranceDurationMs(nowMs: number): number {
    if (this.speechStartAt === 0) return 0
    return Math.max(0, nowMs - this.speechStartAt)
  }
}

/**
 * Helper to compute RMS and speech-band concentration (300Hz-3400Hz) from FFT byte bins.
 */
export function analyzeFrequencyBins(
  bins: Uint8Array,
  sampleRate: number,
  fftSize: number
): { rms: number; speechBandRatio: number } {
  const hzPerBin = sampleRate / fftSize
  let totalEnergy = 0
  let speechEnergy = 0
  for (let i = 0; i < bins.length; i++) {
    const v = bins[i] / 255
    const e = v * v
    totalEnergy += e
    const hz = i * hzPerBin
    if (hz >= 260 && hz <= 3500) {
      speechEnergy += e
    }
  }
  const rms = Math.sqrt(totalEnergy / Math.max(1, bins.length))
  const speechBandRatio = totalEnergy > 1e-6 ? speechEnergy / totalEnergy : 0
  return { rms, speechBandRatio }
}
