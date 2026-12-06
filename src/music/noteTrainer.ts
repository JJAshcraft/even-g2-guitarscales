// Fretboard note memorization: the app marks a spot on the neck, you play
// that note, the mic checks it.

import { STANDARD_TUNING } from './theory'

export interface NoteTarget {
  /** Tuning index, 0 = low E. */
  string: number
  fret: number
  pc: number
}

export interface TargetOptions {
  /** Tuning indices to draw from. */
  strings: number[]
  minFret: number
  maxFret: number
  naturalsOnly: boolean
}

const NATURALS = new Set([0, 2, 4, 5, 7, 9, 11])

/** A random spot that isn't the same note or place as the last one. */
export function pickTarget(opts: TargetOptions, prev: NoteTarget | null, rand: () => number = Math.random): NoteTarget {
  const pool: NoteTarget[] = []
  for (const s of opts.strings) {
    for (let f = opts.minFret; f <= opts.maxFret; f++) {
      const pc = (STANDARD_TUNING[s] + f) % 12
      if (opts.naturalsOnly && !NATURALS.has(pc)) continue
      if (prev && (pc === prev.pc || (s === prev.string && f === prev.fret))) continue
      pool.push({ string: s, fret: f, pc })
    }
  }
  if (!pool.length) return prev ?? { string: opts.strings[0] ?? 0, fret: opts.minFret, pc: (STANDARD_TUNING[opts.strings[0] ?? 0] + opts.minFret) % 12 }
  return pool[Math.floor(rand() * pool.length) % pool.length]
}

/**
 * The single note being played, from a chroma vector, or null when it's not
 * clearly one note. One played note shows up as its own pitch class plus
 * weaker overtones (mostly the fifth), so we want a clear winner.
 */
export function dominantPitchClass(chroma: ArrayLike<number>): number | null {
  let best = -1, bestV = 0, second = 0
  for (let i = 0; i < 12; i++) {
    const v = chroma[i]
    if (v > bestV) { second = bestV; bestV = v; best = i } else if (v > second) second = v
  }
  if (best < 0 || bestV <= 0) return null
  return second < bestV * 0.8 ? best : null
}

/** Reports a note only after it has been the clear winner for a few frames in a row. */
export class NoteListener {
  private pc: number | null = null
  private count = 0

  constructor(private readonly frames = 3) {}

  reset(): void {
    this.pc = null
    this.count = 0
  }

  /** Feed one frame; returns the note once it's steady, else null. */
  push(pc: number | null): number | null {
    if (pc === null) { this.reset(); return null }
    if (pc === this.pc) this.count++
    else { this.pc = pc; this.count = 1 }
    return this.count >= this.frames ? pc : null
  }
}
