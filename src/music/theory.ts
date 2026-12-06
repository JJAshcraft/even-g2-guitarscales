// Pitch classes, chords and scales. Everything is in pitch classes 0..11 (C = 0).

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const

// Roots that conventionally use flats in their key signature.
const FLAT_ROOTS = new Set([5, 10, 3, 8, 1]) // F, Bb, Eb, Ab, Db

export function noteName(pc: number, preferFlats = false): string {
  const i = ((pc % 12) + 12) % 12
  return preferFlats ? FLAT_NAMES[i] : NOTE_NAMES[i]
}

/** Spell a note in the context of a root (flat keys get flat names). */
export function noteNameIn(pc: number, root: number): string {
  return noteName(pc, FLAT_ROOTS.has(((root % 12) + 12) % 12))
}

// ---------------------------------------------------------------- chords

export type ChordQuality = 'maj' | 'min' | '7' | 'maj7' | 'm7' | 'dim' | 'sus4'

export const CHORD_INTERVALS: Record<ChordQuality, number[]> = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  '7': [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  dim: [0, 3, 6],
  sus4: [0, 5, 7],
}

const CHORD_SUFFIX: Record<ChordQuality, string> = {
  maj: '',
  min: 'm',
  '7': '7',
  maj7: 'maj7',
  m7: 'm7',
  dim: 'dim',
  sus4: 'sus4',
}

export interface Chord {
  root: number
  quality: ChordQuality
}

/** Major keys written with flats (F, Bb, Eb, Ab, Db, Gb). */
const FLAT_MAJOR_KEYS = new Set([5, 10, 3, 8, 1, 6])
export function keyUsesFlats(root: number, minor: boolean): boolean {
  const major = minor ? (root + 3) % 12 : root
  // F# major is usually written with sharps; its minor too (D# minor).
  return FLAT_MAJOR_KEYS.has(major) && !(major === 6 && !minor)
}

/** Chord name spelled for a key: Gb (not F#) in Bb minor. */
export function chordNameInKey(c: Chord, key: number, minor: boolean): string {
  return noteName(c.root, keyUsesFlats(key, minor)) + CHORD_SUFFIX[c.quality]
}

export function chordName(c: Chord): string {
  return noteNameIn(c.root, c.root) + CHORD_SUFFIX[c.quality]
}

export function chordTones(c: Chord): number[] {
  return CHORD_INTERVALS[c.quality].map(i => (c.root + i) % 12)
}

export function isMinorish(q: ChordQuality): boolean {
  return q === 'min' || q === 'm7' || q === 'dim'
}

// ---------------------------------------------------------------- scales

export type ScaleId =
  | 'ionian'
  | 'dorian'
  | 'phrygian'
  | 'lydian'
  | 'mixolydian'
  | 'aeolian'
  | 'locrian'
  | 'majPent'
  | 'minPent'
  | 'blues'

export const SCALE_INTERVALS: Record<ScaleId, number[]> = {
  ionian: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  majPent: [0, 2, 4, 7, 9],
  minPent: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
}

export const SCALE_NAMES: Record<ScaleId, string> = {
  ionian: 'Major',
  dorian: 'Dorian',
  phrygian: 'Phrygian',
  lydian: 'Lydian',
  mixolydian: 'Mixolydian',
  aeolian: 'Minor',
  locrian: 'Locrian',
  majPent: 'Major Pentatonic',
  minPent: 'Minor Pentatonic',
  blues: 'Blues',
}

/**
 * What the user picks. "auto*" choices adapt to the chord's quality,
 * the rest are fixed scale types played from the chosen root.
 */
export type ScaleMode =
  | 'auto' // major/minor/mixolydian/locrian picked to fit the chord
  | 'pentatonic' // major or minor pentatonic picked to fit the chord
  | 'major'
  | 'minor'
  | 'majPent'
  | 'minPent'
  | 'blues'
  | 'dorian'
  | 'phrygian'
  | 'lydian'
  | 'mixolydian'
  | 'locrian'

export const SCALE_MODES: { id: ScaleMode; label: string }[] = [
  { id: 'auto', label: 'Auto (fits chord)' },
  { id: 'pentatonic', label: 'Pentatonic (auto)' },
  { id: 'major', label: 'Major' },
  { id: 'minor', label: 'Minor' },
  { id: 'majPent', label: 'Major Pentatonic' },
  { id: 'minPent', label: 'Minor Pentatonic' },
  { id: 'blues', label: 'Blues' },
  { id: 'dorian', label: 'Dorian' },
  { id: 'phrygian', label: 'Phrygian' },
  { id: 'lydian', label: 'Lydian' },
  { id: 'mixolydian', label: 'Mixolydian' },
  { id: 'locrian', label: 'Locrian' },
]

/** Resolve the user's scale choice against the chord (or key) quality. */
export function resolveScale(mode: ScaleMode, quality: ChordQuality): ScaleId {
  switch (mode) {
    case 'auto':
      if (quality === '7') return 'mixolydian'
      if (quality === 'dim') return 'locrian'
      return isMinorish(quality) ? 'aeolian' : 'ionian'
    case 'pentatonic':
      return isMinorish(quality) ? 'minPent' : 'majPent'
    case 'major':
      return 'ionian'
    case 'minor':
      return 'aeolian'
    default:
      return mode
  }
}

export interface Scale {
  root: number
  id: ScaleId
}

export function scaleNotes(s: Scale): number[] {
  return SCALE_INTERVALS[s.id].map(i => (s.root + i) % 12)
}

export function scaleName(s: Scale): string {
  return `${noteNameIn(s.root, s.root)} ${SCALE_NAMES[s.id]}`
}

// ---------------------------------------------------------------- guitar

/** Standard tuning, low E to high E, as pitch classes. */
export const STANDARD_TUNING = [4, 9, 2, 7, 11, 4]
