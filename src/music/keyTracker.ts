// Decides the song's key for Scales mode, calmly.
//
// 1. Listen for a few seconds and pick the key from everything heard.
// 2. After that, keep a rolling picture of the last few seconds, but only
//    switch when the music has clearly sat in a different key for a while.
//    Chords come and go inside a key; the scale should not chase them.
// Relative keys (C major / A minor) share their notes, so moving between
// them is never treated as a change.

import { rankKeys, type Key } from './detector'
import { isMinorish, type Chord } from './theory'

export interface KeyTrackerOptions {
  /** How long to listen before picking a key. */
  listenMs?: number
  /** Rolling window used to notice a key change. */
  windowMs?: number
  /** A new key must hold this long before the scale switches. */
  switchMs?: number
}

export type KeyPhase = 'idle' | 'listening' | 'set'

const sameKey = (a: Key, b: Key) => a.root === b.root && a.minor === b.minor
/** Same notes: C major and A minor. */
export function sameFamily(a: Key, b: Key): boolean {
  if (sameKey(a, b)) return true
  const major = a.minor ? b : a
  const minor = a.minor ? a : b
  return !major.minor && minor.minor && (major.root + 9) % 12 === minor.root
}

export class KeyTracker {
  phase: KeyPhase = 'idle'
  key: Key | null = null
  private readonly opts: Required<KeyTrackerOptions>
  private listenEndsAt = 0
  /** Recent frames: chroma (null when quiet) and the chord root heard then. */
  private frames: { t: number; chroma: Float32Array | null; root: number | null; minor: boolean }[] = []
  private candidate: Key | null = null
  private candidateSince = 0

  constructor(opts: KeyTrackerOptions = {}) {
    this.opts = { listenMs: 6000, windowMs: 12000, switchMs: 8000, ...opts }
  }

  start(_now?: number): void {
    this.phase = 'listening'
    this.key = null
    // The clock starts with the first frame that has sound in it.
    this.listenEndsAt = Infinity
    this.frames = []
    this.candidate = null
  }

  /** A fixed key, no listening. */
  lock(key: Key): void {
    this.phase = 'set'
    this.key = key
    this.candidate = null
  }

  secondsLeft(now: number): number {
    if (this.listenEndsAt === Infinity) return Math.ceil(this.opts.listenMs / 1000)
    return Math.max(0, Math.ceil((this.listenEndsAt - now) / 1000))
  }

  /**
   * Feed one analysis frame. `chroma` is null when the frame was quiet.
   * Returns true when the key changed (picked, or switched).
   */
  push(chroma: Float32Array | null, chord: Chord | null, now: number): boolean {
    if (this.phase === 'idle') return false
    this.frames.push({ t: now, chroma: chroma ? Float32Array.from(chroma) : null, root: chord?.root ?? null, minor: chord ? isMinorish(chord.quality) : false })

    if (this.phase === 'listening') {
      if (chroma && this.listenEndsAt === Infinity) this.listenEndsAt = now + this.opts.listenMs
      if (now < this.listenEndsAt) return false
      const key = this.pick(this.frames)
      if (!key) {
        // Nothing useful heard yet (silence): keep listening a bit longer.
        this.listenEndsAt = now + 3000
        return false
      }
      this.key = key
      this.phase = 'set'
      return true
    }

    // Set: watch for a real key change.
    while (this.frames.length && this.frames[0].t < now - this.opts.windowMs) this.frames.shift()
    if (!this.key) return false
    const est = this.pick(this.frames)
    if (!est || sameFamily(est, this.key)) {
      this.candidate = null
      return false
    }
    if (!this.candidate || !sameFamily(this.candidate, est)) {
      this.candidate = est
      this.candidateSince = now
      return false
    }
    if (now - this.candidateSince < this.opts.switchMs) return false
    this.key = est
    this.candidate = null
    return true
  }

  private pick(frames: { chroma: Float32Array | null; root: number | null; minor: boolean }[]): Key | null {
    const sum = new Float32Array(12)
    const rootTime = new Float64Array(12)
    let firstRoot: number | null = null
    let first: Key | null = null
    let heard = 0
    for (const f of frames) {
      if (f.root !== null) {
        rootTime[f.root]++
        if (firstRoot === null) { firstRoot = f.root; first = { root: f.root, minor: f.minor } }
      }
      if (!f.chroma) continue
      heard++
      for (let i = 0; i < 12; i++) sum[i] += f.chroma[i]
    }
    if (heard < 10) return null
    const ranked = rankKeys(sum)
    let best = ranked[0]
    if (best.score < 0.3) return null
    // Songs usually start on their home chord: if the first chord's key is
    // nearly as good a fit as the best one, take it.
    const home = first && ranked.find(r => r.key.root === first!.root && r.key.minor === first!.minor)
    if (home && home.score >= best.score - 0.08) best = home
    // Major vs relative minor share their notes, so the profiles barely tell
    // them apart. The chords decide: whichever tonic was heard longer (the
    // first chord breaks a tie).
    const rel: Key = best.key.minor ? { root: (best.key.root + 3) % 12, minor: false } : { root: (best.key.root + 9) % 12, minor: true }
    const tBest = rootTime[best.key.root]
    const tRel = rootTime[rel.root]
    if (tRel > tBest * 1.15) return rel
    if (tRel > tBest * 0.87 && firstRoot === rel.root) return rel
    return best.key
  }
}
