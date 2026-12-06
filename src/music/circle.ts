// Circle of fifths / fourths workout: one scale type, moved around the
// circle from any starting note. Spelled the way the key is written
// (Db major, not C# major) and with its key signature.

import { SCALE_INTERVALS, SCALE_NAMES, keyUsesFlats, noteName, type ScaleId } from './theory'

export type CircleDir = 'fifths' | 'fourths'

export const CIRCLE_SCALES: { id: ScaleId; label: string }[] = [
  { id: 'ionian', label: 'Major' },
  { id: 'aeolian', label: 'Minor' },
  { id: 'majPent', label: 'Major Pentatonic' },
  { id: 'minPent', label: 'Minor Pentatonic' },
  { id: 'blues', label: 'Blues' },
  { id: 'dorian', label: 'Dorian' },
  { id: 'phrygian', label: 'Phrygian' },
  { id: 'lydian', label: 'Lydian' },
  { id: 'mixolydian', label: 'Mixolydian' },
  { id: 'locrian', label: 'Locrian' },
]

/** Seconds per key; 0 = only move on a tap or scroll. */
export const CIRCLE_TIMES = [0, 5, 10, 15, 20, 30, 60] as const

/** Root of the scale `step` moves round the circle from `start`. */
export function circleRoot(start: number, step: number, dir: CircleDir): number {
  const by = dir === 'fifths' ? 7 : 5
  return (((start + step * by) % 12) + 12) % 12
}

/** Semitones from the scale's root down to its parent major key (D Dorian → C). */
const TO_PARENT: Record<ScaleId, number> = {
  ionian: 0, dorian: 10, phrygian: 8, lydian: 7, mixolydian: 5, aeolian: 3, locrian: 1, majPent: 0, minPent: 3, blues: 3,
}

export function parentMajor(root: number, id: ScaleId): number {
  return (root + TO_PARENT[id]) % 12
}

const SHARP_KEYS = [0, 7, 2, 9, 4, 11, 6] // C G D A E B F#: 0..6 sharps
const FLAT_KEYS = [0, 5, 10, 3, 8, 1, 6] // C F Bb Eb Ab Db Gb: 0..6 flats

export interface CircleKey {
  root: number
  id: ScaleId
  /** "Db", "F#" */
  rootName: string
  /** "Db Major" */
  name: string
  /** Scale notes spelled for the key. */
  notes: string[]
  /** "3b", "2#", or "" for none. */
  signature: string
}

export function circleKey(root: number, id: ScaleId): CircleKey {
  const parent = parentMajor(root, id)
  const flats = keyUsesFlats(parent, false)
  const spell = (pc: number) => noteName(pc, flats)
  const count = flats ? FLAT_KEYS.indexOf(parent) : SHARP_KEYS.indexOf(parent)
  return {
    root,
    id,
    rootName: spell(root),
    name: `${spell(root)} ${SCALE_NAMES[id]}`,
    notes: SCALE_INTERVALS[id].map(iv => spell((root + iv) % 12)),
    signature: count > 0 ? `${count}${flats ? 'b' : '#'}` : '',
  }
}
