// Triad shapes on three adjacent strings, for "walk the triads up the neck"
// workouts.

import { CHORD_INTERVALS, STANDARD_TUNING, type Chord } from './theory'

/** String sets, named by guitar string numbers (1 = high e). Values are tuning indices (0 = low E). */
export const STRING_SETS = [
  { id: '321', label: 'Strings 3 2 1', strings: [3, 4, 5] },
  { id: '432', label: 'Strings 4 3 2', strings: [2, 3, 4] },
  { id: '543', label: 'Strings 5 4 3', strings: [1, 2, 3] },
  { id: '654', label: 'Strings 6 5 4', strings: [0, 1, 2] },
] as const
export type StringSetId = (typeof STRING_SETS)[number]['id']

export type Inversion = 'root' | 'first' | 'second'
export const INVERSION_NAMES: Record<Inversion, string> = {
  root: 'Root position',
  first: '1st inversion',
  second: '2nd inversion',
}

export interface TriadNote {
  /** Tuning index, 0 = low E. */
  string: number
  fret: number
  pc: number
  /** Interval label: R, 3, b3, 5, b5, 4. */
  label: string
}

export interface TriadShape {
  inversion: Inversion
  /** Low string to high string. */
  notes: TriadNote[]
}

/** The three triad tones of a chord (7th chords use their triad). */
export function triadTones(chord: Chord): { pc: number; label: string }[] {
  const [r, a, b] = CHORD_INTERVALS[chord.quality]
  const name = (iv: number) => ({ 0: 'R', 3: 'b3', 4: '3', 5: '4', 6: 'b5', 7: '5' })[iv] ?? String(iv)
  return [r, a, b].map(iv => ({ pc: (chord.root + iv) % 12, label: name(iv) }))
}

const MAX_SPAN = 4

/**
 * Every close-voiced triad shape on a string set within frets
 * [startFret, endFret], lowest on the neck first.
 */
export function findTriadShapes(chord: Chord, setId: StringSetId, startFret: number, endFret: number): TriadShape[] {
  const set = STRING_SETS.find(s => s.id === setId)!.strings
  const tones = triadTones(chord)
  const labelOf = new Map(tones.map(t => [t.pc, t.label]))
  const frets = (s: number) => {
    const out: number[] = []
    for (let f = startFret; f <= endFret; f++) if (labelOf.has((STANDARD_TUNING[s] + f) % 12)) out.push(f)
    return out
  }
  const [a, b, c] = set
  const shapes: TriadShape[] = []
  for (const fa of frets(a)) {
    for (const fb of frets(b)) {
      for (const fc of frets(c)) {
        const fs = [fa, fb, fc]
        if (Math.max(...fs) - Math.min(...fs) > MAX_SPAN) continue
        const pcs = set.map((s, i) => (STANDARD_TUNING[s] + fs[i]) % 12)
        if (new Set(pcs).size !== 3) continue
        const bass = labelOf.get(pcs[0])!
        const inversion: Inversion = bass === 'R' ? 'root' : pcs[0] === tones[1].pc ? 'first' : 'second'
        shapes.push({
          inversion,
          notes: set.map((s, i) => ({ string: s, fret: fs[i], pc: pcs[i], label: labelOf.get(pcs[i])! })),
        })
      }
    }
  }
  const avg = (t: TriadShape) => t.notes.reduce((n, x) => n + x.fret, 0) / 3
  shapes.sort((x, y) => avg(x) - avg(y))
  // If two shapes are nearly the same position (a stretch variant), keep the tighter one.
  const span = (t: TriadShape) => Math.max(...t.notes.map(n => n.fret)) - Math.min(...t.notes.map(n => n.fret))
  return shapes.filter((t, i) => !shapes.some((o, j) => j !== i && o.inversion === t.inversion && Math.abs(avg(o) - avg(t)) < 2 && (span(o) < span(t) || (span(o) === span(t) && j < i))))
}

/** Ping-pong walk: 0,1,..,n-1,n-2,..,1,0,1,... */
export function walkIndex(step: number, count: number): number {
  if (count <= 1) return 0
  const period = 2 * (count - 1)
  const k = ((step % period) + period) % period
  return k < count ? k : period - k
}
