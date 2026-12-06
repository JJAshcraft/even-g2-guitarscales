// Live chord + key detection from mono PCM.
//
// Pipeline per analysis frame (every ~100 ms):
//   ring buffer (8192 samples ≈ 0.5 s @ 16 kHz) → Hann window → FFT
//   → spectral peaks between 70 Hz and 2.2 kHz → 12-bin chroma
//   → smoothed chroma → template match against every chord
//   → a chord only "sticks" after winning a few frames in a row.
// A slow-decaying chroma also feeds a Krumhansl-Schmuckler key estimate.

import { FFT } from './fft'
import { CHORD_INTERVALS, type Chord, type ChordQuality } from './theory'

export const SAMPLE_RATE = 16000
const FFT_SIZE = 8192
const MIN_HZ = 70
const MAX_HZ = 2200
const BASS_MAX_HZ = 260
const HARM_3 = 0.35
const HARM_5 = 0.15

export interface Key {
  root: number
  minor: boolean
}

export interface DetectorState {
  /** Stable chord (what the UI should show), or null while silent/unsure. */
  chord: Chord | null
  /** 0..1 match score of the stable chord in the latest frame. */
  confidence: number
  /** Best guess for the song's key, from the last ~20 s. */
  key: Key | null
  /** Smoothed chroma, 12 values normalised to max 1 (for UI meters). */
  chroma: Float32Array
  /** True when the input has been too quiet to analyse for a little while. */
  silent: boolean
  /** True when this frame itself was too quiet (chroma is left from earlier frames). */
  quiet: boolean
}

interface Template {
  chord: Chord
  weights: Float32Array
  norm: number
  bias: number
}

// Small preference for plain triads so that a stray overtone doesn't turn
// every major chord into a 7th.
const QUALITY_BIAS: Record<ChordQuality, number> = {
  maj: 1,
  min: 1,
  '7': 0.993,
  maj7: 0.99,
  m7: 0.99,
  dim: 0.97,
  sus4: 0.96,
}

function buildTemplates(): Template[] {
  const out: Template[] = []
  for (const quality of Object.keys(CHORD_INTERVALS) as ChordQuality[]) {
    for (let root = 0; root < 12; root++) {
      // Each chord note also "lights up" its own overtones: the 3rd harmonic
      // sits a fifth up, the 5th harmonic a major third up. Modelling that
      // stops e.g. Bdim (whose F is weak) being read as Bm because B's
      // overtone F# shows up in the spectrum.
      const w = new Float32Array(12)
      for (const iv of CHORD_INTERVALS[quality]) {
        const pc = (root + iv) % 12
        const gain = iv === 0 ? 1.25 : 1 // the root is usually loudest
        w[pc] += gain
        w[(pc + 7) % 12] += gain * HARM_3
        w[(pc + 4) % 12] += gain * HARM_5
      }
      let n = 0
      for (let i = 0; i < 12; i++) n += w[i] * w[i]
      out.push({ chord: { root, quality }, weights: w, norm: Math.sqrt(n), bias: QUALITY_BIAS[quality] })
    }
  }
  return out
}

// Krumhansl-Kessler key profiles.
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]

function correlate(a: ArrayLike<number>, profile: number[], shift: number): number {
  let ma = 0, mb = 0
  for (let i = 0; i < 12; i++) { ma += a[i]; mb += profile[i] }
  ma /= 12; mb /= 12
  let num = 0, da = 0, db = 0
  for (let i = 0; i < 12; i++) {
    const x = a[(i + shift) % 12] - ma
    const y = profile[i] - mb
    num += x * y; da += x * x; db += y * y
  }
  return da === 0 ? 0 : num / Math.sqrt(da * db)
}

/** Every key with its profile correlation, best first. */
export function rankKeys(chroma: ArrayLike<number>): { key: Key; score: number }[] {
  const out: { key: Key; score: number }[] = []
  for (let root = 0; root < 12; root++) {
    out.push({ key: { root, minor: false }, score: correlate(chroma, MAJOR_PROFILE, root) })
    out.push({ key: { root, minor: true }, score: correlate(chroma, MINOR_PROFILE, root) })
  }
  return out.sort((a, b) => b.score - a.score)
}

export function estimateKey(chroma: ArrayLike<number>): Key | null {
  let best: Key | null = null
  let bestScore = 0.3 // below this it's noise
  for (let root = 0; root < 12; root++) {
    const maj = correlate(chroma, MAJOR_PROFILE, root)
    if (maj > bestScore) { bestScore = maj; best = { root, minor: false } }
    const min = correlate(chroma, MINOR_PROFILE, root)
    if (min > bestScore) { bestScore = min; best = { root, minor: true } }
  }
  return best
}

export interface DetectorOptions {
  /** RMS (0..1 full scale) below which the input counts as silence. */
  silenceRms?: number
  /** Frames a new chord must win in a row before it replaces the old one. */
  holdFrames?: number
  /** Minimum template score to accept a chord at all. */
  minScore?: number
}

export class ChordDetector {
  private readonly fft = new FFT(FFT_SIZE)
  private readonly ring = new Float32Array(FFT_SIZE)
  private ringPos = 0
  private filled = 0
  private readonly window = new Float32Array(FFT_SIZE)
  private readonly re = new Float32Array(FFT_SIZE)
  private readonly im = new Float32Array(FFT_SIZE)
  private readonly mag = new Float32Array(FFT_SIZE / 2)
  private readonly binPc = new Int8Array(FFT_SIZE / 2)
  private readonly templates = buildTemplates()
  private readonly smooth = new Float32Array(12)
  private readonly longTerm = new Float32Array(12)

  private candidate: Chord | null = null
  private candidateCount = 0
  private silentFrames = 0
  private readonly opts: Required<DetectorOptions>

  state: DetectorState = { chord: null, confidence: 0, key: null, chroma: new Float32Array(12), silent: true, quiet: true }

  constructor(opts: DetectorOptions = {}) {
    this.opts = { silenceRms: 0.004, holdFrames: 3, minScore: 0.62, ...opts }
    for (let i = 0; i < FFT_SIZE; i++) {
      this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1))
      const hz = (i * SAMPLE_RATE) / FFT_SIZE
      if (i < FFT_SIZE / 2) {
        this.binPc[i] = hz < MIN_HZ || hz > MAX_HZ ? -1 : (((Math.round(69 + 12 * Math.log2(hz / 440)) % 12) + 12) % 12)
      }
    }
  }

  /** Feed signed 16-bit little-endian PCM bytes (what the Even app delivers). */
  pushPcm16(bytes: Uint8Array): DetectorState {
    const n = bytes.length >> 1
    const f = new Float32Array(n)
    const view = new DataView(bytes.buffer, bytes.byteOffset, n * 2)
    for (let i = 0; i < n; i++) f[i] = view.getInt16(i * 2, true) / 32768
    return this.push(f)
  }

  /** Feed float samples in -1..1 at 16 kHz. Runs one analysis per call. */
  push(samples: Float32Array): DetectorState {
    for (let i = 0; i < samples.length; i++) {
      this.ring[this.ringPos] = samples[i]
      this.ringPos = (this.ringPos + 1) % FFT_SIZE
    }
    this.filled = Math.min(FFT_SIZE, this.filled + samples.length)
    if (this.filled >= FFT_SIZE / 2) this.analyse()
    return this.state
  }

  reset(): void {
    this.ring.fill(0)
    this.filled = 0
    this.smooth.fill(0)
    this.longTerm.fill(0)
    this.candidate = null
    this.candidateCount = 0
    this.state = { chord: null, confidence: 0, key: null, chroma: new Float32Array(12), silent: true, quiet: true }
  }

  private analyse(): void {
    // Unroll the ring so the newest sample is last, apply the window.
    let sumSq = 0
    for (let i = 0; i < FFT_SIZE; i++) {
      const s = this.ring[(this.ringPos + i) % FFT_SIZE]
      sumSq += s * s
      this.re[i] = s * this.window[i]
      this.im[i] = 0
    }
    const rms = Math.sqrt(sumSq / this.filled)
    if (rms < this.opts.silenceRms) {
      // Fade out rather than snapping off, so short pauses keep the chord.
      if (++this.silentFrames > 8) {
        this.state = { ...this.state, chord: null, confidence: 0, silent: true, quiet: true }
        this.candidate = null
        this.candidateCount = 0
      } else {
        this.state = { ...this.state, quiet: true }
      }
      return
    }
    this.silentFrames = 0

    this.fft.transform(this.re, this.im)
    const half = FFT_SIZE / 2
    let maxMag = 0
    for (let i = 0; i < half; i++) {
      const m = Math.hypot(this.re[i], this.im[i])
      this.mag[i] = m
      if (this.binPc[i] >= 0 && m > maxMag) maxMag = m
    }
    if (maxMag === 0) return

    // Chroma from local spectral peaks only; that ignores the smeared skirts
    // around each partial and most broadband noise. Bass peaks count extra
    // since the bass note usually names the chord.
    const chroma = new Float32Array(12)
    const floor = maxMag * 0.02
    const bassBin = (BASS_MAX_HZ * FFT_SIZE) / SAMPLE_RATE
    for (let i = 2; i < half - 2; i++) {
      const pc = this.binPc[i]
      if (pc < 0) continue
      const m = this.mag[i]
      if (m < floor || m < this.mag[i - 1] || m < this.mag[i + 1] || m < this.mag[i - 2] || m < this.mag[i + 2]) continue
      const w = Math.sqrt(m / maxMag) * (i < bassBin ? 1.5 : 1)
      chroma[pc] += w
    }
    let cMax = 0
    for (let i = 0; i < 12; i++) cMax = Math.max(cMax, chroma[i])
    if (cMax === 0) return
    for (let i = 0; i < 12; i++) {
      const c = chroma[i] / cMax
      this.smooth[i] = this.smooth[i] * 0.55 + c * 0.45
      this.longTerm[i] = this.longTerm[i] * 0.995 + c * 0.005 // ~20 s memory at 10 frames/s
    }

    // Template match (cosine similarity, biased toward triads).
    let sNorm = 0
    for (let i = 0; i < 12; i++) sNorm += this.smooth[i] * this.smooth[i]
    sNorm = Math.sqrt(sNorm)
    let best: Template | null = null
    let bestScore = -1
    let bestRaw = 0
    for (const t of this.templates) {
      let dot = 0
      for (let i = 0; i < 12; i++) dot += t.weights[i] * this.smooth[i]
      const raw = dot / (t.norm * sNorm)
      const score = raw * t.bias
      if (score > bestScore) { bestScore = score; best = t; bestRaw = raw }
    }

    const out = new Float32Array(12)
    let m = 0
    for (let i = 0; i < 12; i++) m = Math.max(m, this.smooth[i])
    for (let i = 0; i < 12; i++) out[i] = m ? this.smooth[i] / m : 0

    let chord = this.state.chord
    let confidence = this.state.confidence
    if (best && bestRaw >= this.opts.minScore) {
      const c = best.chord
      if (this.candidate && this.candidate.root === c.root && this.candidate.quality === c.quality) {
        this.candidateCount++
      } else {
        this.candidate = c
        this.candidateCount = 1
      }
      // Coming out of silence we switch a bit faster than between chords.
      const needed = chord ? this.opts.holdFrames : Math.min(this.opts.holdFrames, 2)
      if (this.candidateCount >= needed) chord = c
      if (chord && chord.root === c.root && chord.quality === c.quality) confidence = bestRaw
    }

    this.state = { chord, confidence, key: estimateKey(this.longTerm), chroma: out, silent: false, quiet: false }
  }
}
