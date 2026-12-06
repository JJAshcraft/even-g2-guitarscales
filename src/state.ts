// Settings plus the pure "what should we show" derivation.
//
// v2 keeps the screen to three things: the chord, the scale, the notes.
// Three modes: Scales (follow the chord), Song (learn the progression,
// show now + next) and Triads (walk triad shapes up and down the neck).

import type { DetectorState } from './music/detector'
import { FRET_WINDOWS, type FretWindow } from './glasses/fretboard'
import { STRING_SETS, type StringSetId } from './music/triads'
import {
  chordName,
  noteNameIn,
  resolveScale,
  scaleName,
  scaleNotes,
  type Chord,
  type ScaleMode,
  type Scale,
} from './music/theory'

export type MicSource = 'phone' | 'glasses'
export type AppMode = 'scales' | 'song' | 'triads' | 'notes'

export interface Settings {
  mode: AppMode
  scaleMode: ScaleMode
  fretWindow: FretWindow
  mic: MicSource
  /** Triads: which three strings. */
  stringSet: StringSetId
  /** Triads: seconds per shape when walking; 0 = don't walk. */
  walkSeconds: number
  /** Triads: 'follow' uses the chord from the music, else a chord name like "Am". */
  practiceChord: string
  /** Note trainer: which string to drill (tuning index), or 'all'. */
  noteString: 'all' | number
  /** Note trainer: only natural notes (no sharps/flats). */
  naturalsOnly: boolean
}

export const WALK_SPEEDS = [0, 2, 3, 4, 6] as const

/** The scale choices, in the order scrolling on the glasses walks through them. */
export const SCALE_CHOICES: { id: ScaleMode; label: string; group: 'main' | 'modes' }[] = [
  { id: 'auto', label: 'Auto', group: 'main' },
  { id: 'major', label: 'Major', group: 'main' },
  { id: 'minor', label: 'Minor', group: 'main' },
  { id: 'pentatonic', label: 'Pentatonic', group: 'main' },
  { id: 'blues', label: 'Blues', group: 'main' },
  { id: 'dorian', label: 'Dorian', group: 'modes' },
  { id: 'phrygian', label: 'Phrygian', group: 'modes' },
  { id: 'lydian', label: 'Lydian', group: 'modes' },
  { id: 'mixolydian', label: 'Mixolydian', group: 'modes' },
  { id: 'locrian', label: 'Locrian', group: 'modes' },
]

export const DEFAULT_SETTINGS: Settings = {
  mode: 'scales',
  stringSet: '321',
  walkSeconds: 3,
  practiceChord: 'follow',
  noteString: 'all',
  naturalsOnly: true,
  scaleMode: 'auto',
  fretWindow: 0,
  // The glasses mic is tuned for speech; the phone mic usually hears music better.
  mic: 'phone',
}

export function parseSettings(raw: string | null | undefined): Settings {
  if (!raw) return { ...DEFAULT_SETTINGS }
  try {
    const p = JSON.parse(raw) as Partial<Settings>
    return {
      mode: p.mode === 'song' || p.mode === 'triads' || p.mode === 'notes' ? p.mode : 'scales',
      noteString: typeof p.noteString === 'number' && p.noteString >= 0 && p.noteString <= 5 ? p.noteString : 'all',
      naturalsOnly: typeof p.naturalsOnly === 'boolean' ? p.naturalsOnly : DEFAULT_SETTINGS.naturalsOnly,
      stringSet: STRING_SETS.some(x => x.id === p.stringSet) ? p.stringSet! : DEFAULT_SETTINGS.stringSet,
      walkSeconds: (WALK_SPEEDS as readonly number[]).includes(p.walkSeconds as number) ? p.walkSeconds! : DEFAULT_SETTINGS.walkSeconds,
      practiceChord: typeof p.practiceChord === 'string' && /^(follow|[A-G][#b]?m?)$/.test(p.practiceChord) ? p.practiceChord : 'follow',
      scaleMode: SCALE_CHOICES.some(m => m.id === p.scaleMode) ? p.scaleMode! : DEFAULT_SETTINGS.scaleMode,
      fretWindow: (FRET_WINDOWS as readonly number[]).includes(p.fretWindow as number) ? (p.fretWindow as FretWindow) : 0,
      mic: p.mic === 'glasses' ? 'glasses' : 'phone',
    }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export function cycleScale(mode: ScaleMode, dir: 1 | -1): ScaleMode {
  const i = Math.max(0, SCALE_CHOICES.findIndex(m => m.id === mode))
  return SCALE_CHOICES[(i + dir + SCALE_CHOICES.length) % SCALE_CHOICES.length].id
}

export function cycleStringSet(id: StringSetId, dir: 1 | -1): StringSetId {
  const i = Math.max(0, STRING_SETS.findIndex(x => x.id === id))
  return STRING_SETS[(i + dir + STRING_SETS.length) % STRING_SETS.length].id
}

export function cycleFretWindow(w: FretWindow): FretWindow {
  const i = FRET_WINDOWS.indexOf(w)
  return FRET_WINDOWS[(i + 1) % FRET_WINDOWS.length]
}

export interface View {
  /** Stable identity: when this string changes the fretboard needs a redraw. */
  id: string
  chord: Chord | null
  scale: Scale | null
  /** e.g. "Am", "Am  HOLD", or "..." while waiting. */
  chordText: string
  /** e.g. "A Minor Pentatonic", or a short waiting message. */
  scaleText: string
  /** e.g. "A  C  D  E  G". Empty while waiting. */
  notesText: string
  scaleNotes: number[]
}

export function deriveView(det: DetectorState, chord: Chord | null, settings: Settings, held: boolean): View {
  const scale: Scale | null = chord ? { root: chord.root, id: resolveScale(settings.scaleMode, chord.quality) } : null
  const notes = scale ? scaleNotes(scale) : []

  return {
    id: [chord ? chordName(chord) : '-', scale ? scaleName(scale) : '-', settings.fretWindow].join('|'),
    chord,
    scale,
    chordText: chord ? `${chordName(chord)}${held ? '  HOLD' : ''}` : '...',
    scaleText: scale ? scaleName(scale) : det.silent ? 'Play some music' : 'Listening...',
    notesText: scale ? notes.map(pc => noteNameIn(pc, scale.root)).join('   ') : '',
    scaleNotes: notes,
  }
}

/** Text for the dual (now + next) page. */
export function songLine(label: 'NOW' | 'NEXT', chord: Chord | null, scaleMode: ScaleMode, held = false): string {
  if (!chord) return `${label}   ${label === 'NEXT' ? '?' : '...'}`
  const scale: Scale = { root: chord.root, id: resolveScale(scaleMode, chord.quality) }
  return `${label}   ${chordName(chord)}${held ? ' HOLD' : ''}    ${scaleName(scale)}`
}

export function scaleFor(chord: Chord | null, scaleMode: ScaleMode): Scale | null {
  return chord ? { root: chord.root, id: resolveScale(scaleMode, chord.quality) } : null
}

const PC_OF: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

/** "F#m" → F# minor. Only plain major/minor names (what the practice picker offers). */
export function parseChord(name: string): Chord | null {
  const m = /^([A-G])([#b]?)(m?)$/.exec(name)
  if (!m) return null
  const root = (PC_OF[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12
  return { root, quality: m[3] ? 'min' : 'maj' }
}
