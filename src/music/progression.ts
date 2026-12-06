// Learns a song's chord progression from the live chord stream and predicts
// the next chord.
//
// Chords shorter than MIN_CHORD_MS are treated as detection noise. Prediction
// looks at which chord followed the same two chords before (so Am F C G and
// Am F G C are told apart), falling back to what followed the current chord.

import { chordName, type Chord } from './theory'

const MIN_CHORD_MS = 450

export class ProgressionTracker {
  /** Committed chord changes, oldest first, no repeats in a row. */
  private history: Chord[] = []
  private pending: { chord: Chord; since: number } | null = null

  reset(): void {
    this.history = []
    this.pending = null
  }

  /** Feed the detector's stable chord every frame; null (silence) is ignored. */
  observe(chord: Chord | null, nowMs: number): void {
    if (!chord) return
    if (this.pending && chordName(this.pending.chord) === chordName(chord)) {
      this.commitIfLongEnough(nowMs)
      return
    }
    this.pending = { chord, since: nowMs }
  }

  private commitIfLongEnough(nowMs: number): void {
    const p = this.pending!
    if (nowMs - p.since < MIN_CHORD_MS) return
    const last = this.history[this.history.length - 1]
    if (!last || chordName(last) !== chordName(p.chord)) this.history.push(p.chord)
  }

  /** All the chord changes heard so far. */
  get chords(): readonly Chord[] {
    return this.history
  }

  /** Enough material to predict anything: at least 3 changes over 2+ chords. */
  get hasProgression(): boolean {
    return this.history.length >= 3 && new Set(this.history.map(chordName)).size >= 2
  }

  /** The most likely chord after `current`, or null if it has never been seen. */
  predictNext(current: Chord | null): Chord | null {
    if (!current) return null
    const h = this.history.map(chordName)
    const cur = chordName(current)
    // The chord we came from: if the current chord is already committed as
    // the latest change it's the one before that, otherwise the latest.
    const last = h.length - 1
    const prev = last < 0 ? null : h[last] === cur ? (h[last - 1] ?? null) : h[last]

    const pick = (match: (i: number) => boolean): Chord | null => {
      const counts = new Map<string, { n: number; last: number; chord: Chord }>()
      for (let i = 0; i < h.length - 1; i++) {
        if (!match(i)) continue
        const nextName = h[i + 1]
        const c = counts.get(nextName) ?? { n: 0, last: -1, chord: this.history[i + 1] }
        c.n++
        c.last = i
        counts.set(nextName, c)
      }
      let best: { n: number; last: number; chord: Chord } | null = null
      for (const c of counts.values()) if (!best || c.n > best.n || (c.n === best.n && c.last > best.last)) best = c
      return best?.chord ?? null
    }

    return (
      (prev ? pick(i => h[i] === cur && i > 0 && h[i - 1] === prev) : null) ??
      pick(i => h[i] === cur)
    )
  }

  /** The repeating loop if there is one (e.g. Am F C G), else the chords in order heard. */
  loop(): Chord[] {
    const h = this.history.map(chordName)
    for (let p = 2; p <= 8 && p * 2 <= h.length; p++) {
      const tail = h.slice(-2 * p)
      if (tail.slice(0, p).every((n, i) => n === tail[p + i])) return this.history.slice(-p)
    }
    const seen = new Set<string>()
    return this.history.filter(c => !seen.has(chordName(c)) && seen.add(chordName(c))).slice(0, 8)
  }
}
