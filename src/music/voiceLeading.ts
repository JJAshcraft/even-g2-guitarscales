// Voice leading: how each note of one chord moves to the next chord.
//
// Four drills share one idea, a "voicing" (one chord tone per string on a
// small group of strings) and a plan that picks a voicing for every chord
// of a progression:
//   nearest  - each next voicing moves the hand as little as possible
//   spot     - every voicing stays inside a 5-fret zone around one fret
//   guide    - only the 3rd and 7th, on two strings (jazz guide tones)
//   melody   - the nearest plan again, but you play its top note line

import { CHORD_INTERVALS, STANDARD_TUNING, chordName, chordNameInKey, keyUsesFlats, noteName, noteNameIn, type Chord } from './theory'

export type VlDrill = 'nearest' | 'spot' | 'guide' | 'melody'

export const VL_DRILLS: { id: VlDrill; label: string; title: string }[] = [
  { id: 'nearest', label: 'Nearest shape', title: 'Nearest shape' },
  { id: 'spot', label: 'Stay in one spot', title: 'Stay in one spot' },
  { id: 'guide', label: 'Guide tones', title: 'Guide tones 3 + 7' },
  { id: 'melody', label: 'Top note melody', title: 'Top note melody' },
]

export interface Voice {
  /** Tuning index, 0 = low E. */
  string: number
  fret: number
  pc: number
  /** Interval label: R, 3, b3, 5, b5, 4, 7, b7. */
  label: string
}

/** One note per string, low string first. */
export type Voicing = Voice[]

const INTERVAL_LABEL: Record<number, string> = { 0: 'R', 3: 'b3', 4: '3', 5: '4', 6: 'b5', 7: '5', 10: 'b7', 11: '7' }
export const STRING_NAMES = ['E', 'A', 'D', 'G', 'B', 'e']

export interface Tone { pc: number; label: string }

/** The triad (first three chord tones; 7th chords drop the 7th). */
export function triadTones(chord: Chord): Tone[] {
  return CHORD_INTERVALS[chord.quality].slice(0, 3).map(iv => ({ pc: (chord.root + iv) % 12, label: INTERVAL_LABEL[iv] ?? String(iv) }))
}

/** Guide tones: the 3rd and the 7th. A chord with no 7th uses its root instead. */
export function guideTones(chord: Chord): Tone[] {
  const ivs = CHORD_INTERVALS[chord.quality]
  const third = ivs.find(iv => iv === 3 || iv === 4 || iv === 5) ?? ivs[1]
  const seventh = ivs.find(iv => iv === 10 || iv === 11) ?? 0
  return [third, seventh].map(iv => ({ pc: (chord.root + iv) % 12, label: INTERVAL_LABEL[iv] }))
}

const MAX_SPAN = 4

/**
 * Every way to put each tone on exactly one of the strings (any order),
 * within frets [minFret, maxFret] and a hand span of MAX_SPAN frets.
 */
export function findVoicings(tones: Tone[], strings: readonly number[], minFret: number, maxFret: number): Voicing[] {
  if (tones.length !== strings.length) throw new Error('one tone per string')
  const out: Voicing[] = []
  const used = new Array(tones.length).fill(false)
  const cur: Voice[] = []
  const walk = (i: number) => {
    if (i === strings.length) {
      const frets = cur.map(v => v.fret)
      if (Math.max(...frets) - Math.min(...frets) <= MAX_SPAN) out.push([...cur])
      return
    }
    const s = strings[i]
    for (let t = 0; t < tones.length; t++) {
      if (used[t]) continue
      for (let f = minFret; f <= maxFret; f++) {
        if ((STANDARD_TUNING[s] + f) % 12 !== tones[t].pc) continue
        used[t] = true
        cur.push({ string: s, fret: f, pc: tones[t].pc, label: tones[t].label })
        walk(i + 1)
        cur.pop()
        used[t] = false
      }
    }
  }
  walk(0)
  return out.sort((a, b) => center(a) - center(b))
}

export function center(v: Voicing): number {
  return v.reduce((n, x) => n + x.fret, 0) / v.length
}

/** Total frets the fingers travel, string by string. */
export function movement(a: Voicing, b: Voicing): number {
  let n = 0
  for (const x of a) {
    const y = b.find(v => v.string === x.string)
    n += y ? Math.abs(y.fret - x.fret) : 0
  }
  return n
}

/** How far a voicing sticks out of the zone anchor-2 .. anchor+2. */
function outside(v: Voicing, anchor: number): number {
  return v.reduce((n, x) => n + Math.max(0, Math.abs(x.fret - anchor) - 2), 0)
}

export interface PlanOptions {
  drill: VlDrill
  strings: readonly number[]
  minFret: number
  maxFret: number
  /** Nearest/melody/guide: where to start. Spot: the fret to stay around. */
  anchor: number
}

/** One voicing per chord (null where the chord can't be voiced in range). */
export function planVoicings(chords: Chord[], opts: PlanOptions): (Voicing | null)[] {
  const guide = opts.drill === 'guide'
  // Guide tones go on the lower two strings of the group.
  const strings = guide ? opts.strings.slice(0, 2) : opts.strings
  const plan: (Voicing | null)[] = []
  let prev: Voicing | null = null
  for (const chord of chords) {
    const options = findVoicings(guide ? guideTones(chord) : triadTones(chord), strings, opts.minFret, opts.maxFret)
    if (!options.length) { plan.push(null); continue }
    const fromAnchor = (v: Voicing) => Math.abs(center(v) - opts.anchor)
    const cost = (v: Voicing) => {
      if (opts.drill === 'spot') return outside(v, opts.anchor) * 100 + (prev ? movement(prev, v) : 0) * 2 + fromAnchor(v)
      return prev ? movement(prev, v) * 10 + fromAnchor(v) : fromAnchor(v)
    }
    let best = options[0]
    for (const v of options) if (cost(v) < cost(best)) best = v
    plan.push(best)
    prev = best
  }
  return plan
}

export interface VoiceMove {
  string: number
  from: Voice
  to: Voice
  /** Frets moved; 0 = the note stays. */
  delta: number
}

export function voiceMoves(a: Voicing, b: Voicing): VoiceMove[] {
  const out: VoiceMove[] = []
  for (const from of a) {
    const to = b.find(v => v.string === from.string)
    if (to) out.push({ string: from.string, from, to, delta: to.fret - from.fret })
  }
  return out
}

/** "e: E→F +1   B: C stays   G: G stays", high string first. */
export function describeMoves(a: Voicing, b: Voicing, rootA: number, rootB: number, spell?: (pc: number) => string): string {
  return voiceMoves(a, b)
    .sort((x, y) => y.string - x.string)
    .map(m => {
      const from = spell ? spell(m.from.pc) : noteNameIn(m.from.pc, rootA)
      const to = spell ? spell(m.to.pc) : noteNameIn(m.to.pc, rootB)
      const how = m.delta === 0 ? 'stays' : `${m.delta > 0 ? '+' : ''}${m.delta}`
      return `${STRING_NAMES[m.string]}: ${m.delta === 0 ? from : `${from}>${to}`} ${how}`
    })
    .join('   ')
}

/** The highest-string note: the "melody" of the voicing. */
export function topVoice(v: Voicing): Voice {
  return v.reduce((a, b) => (b.string > a.string ? b : a))
}

// ------------------------------------------------------------------ progressions

const c = (root: number, quality: Chord['quality']): Chord => ({ root, quality })

/** `key` is the tonic (for the drone). */
export const PROGRESSIONS: { id: string; label: string; key: number; minor?: boolean; chords: Chord[] }[] = [
  { id: 'pop', label: 'C  Am  F  G', key: 0, chords: [c(0, 'maj'), c(9, 'min'), c(5, 'maj'), c(7, 'maj')] },
  { id: 'axis', label: 'Am  F  C  G', key: 9, minor: true, chords: [c(9, 'min'), c(5, 'maj'), c(0, 'maj'), c(7, 'maj')] },
  { id: 'iiVI', label: 'Dm7  G7  Cmaj7 (ii V I)', key: 0, chords: [c(2, 'm7'), c(7, '7'), c(0, 'maj7')] },
  { id: 'turn', label: 'Cmaj7  Am7  Dm7  G7', key: 0, chords: [c(0, 'maj7'), c(9, 'm7'), c(2, 'm7'), c(7, '7')] },
  { id: 'blues', label: 'A7  D7  E7 (blues)', key: 9, chords: [c(9, '7'), c(2, '7'), c(9, '7'), c(4, '7'), c(2, '7'), c(9, '7')] },
  { id: 'minor', label: 'Am  Dm  E7  Am', key: 9, minor: true, chords: [c(9, 'min'), c(2, 'min'), c(4, '7'), c(9, 'min')] },
  { id: 'gfolk', label: 'G  D  Em  C', key: 7, chords: [c(7, 'maj'), c(2, 'maj'), c(4, 'min'), c(0, 'maj')] },
]

export const SONG_PROGRESSION = 'song'

/** Move every chord by `semitones`. */
export function transpose(chords: Chord[], semitones: number): Chord[] {
  return chords.map(ch => ({ root: (((ch.root + semitones) % 12) + 12) % 12, quality: ch.quality }))
}

/** A preset in the chosen key ('orig' keeps its own). */
export function presetIn(id: string, key: 'orig' | number): { chords: Chord[]; key: number; minor: boolean; label: string; name: (c: Chord) => string; note: (pc: number) => string } | null {
  const p = PROGRESSIONS.find(x => x.id === id)
  if (!p) return null
  const target = key === 'orig' ? p.key : key
  const chords = transpose(p.chords, target - p.key)
  const suffix = /\(.*\)$/.exec(p.label)?.[0]
  // Each chord once, in order, plus the preset's note like "(ii V I)".
  const unique = chords.filter((c, i) => chords.findIndex(o => o.root === c.root && o.quality === c.quality) === i)
  const minor = !!p.minor
  const name = (ch: Chord) => chordNameInKey(ch, target, minor)
  const note = (pc: number) => noteName(pc, keyUsesFlats(target, minor))
  return { chords, key: target, minor, name, note, label: `${unique.map(name).join('  ')}${suffix ? ` ${suffix}` : ''}` }
}

export function progressionLabel(chords: Chord[]): string {
  return chords.map(chordName).join('  ')
}
