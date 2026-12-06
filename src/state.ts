// Settings plus the pure "what should we show" derivation.
//
// v2 keeps the screen to three things: the chord, the scale, the notes.
// Three modes: Scales (follow the chord), Song (learn the progression,
// show now + next) and Triads (walk triad shapes up and down the neck).

import type { DetectorState } from './music/detector'
import { FRET_WINDOWS, type FretWindow } from './glasses/fretboard'
import { STRING_SETS, type StringSetId } from './music/triads'
import { PROGRESSIONS, SONG_PROGRESSION, VL_DRILLS, type VlDrill } from './music/voiceLeading'
import type { DroneVoice } from './audio/drone'
import { CIRCLE_SCALES, CIRCLE_TIMES, type CircleDir } from './music/circle'
import type { ScaleId } from './music/theory'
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
export type AppMode = 'scales' | 'song' | 'triads' | 'voice' | 'circle' | 'notes'
export const APP_MODES: AppMode[] = ['scales', 'song', 'triads', 'voice', 'circle', 'notes']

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
  /** Voice leading drill. */
  vlDrill: VlDrill
  /** Voice leading: a PROGRESSIONS id, or 'song' for the learned song. */
  vlProgression: string
  /** Voice leading: play the preset in this key ('orig' = as written). */
  vlKey: 'orig' | number
  /** Voice leading: start near / stay around this fret. */
  anchorFret: number
  /** Drone through the phone's audio (headphones). */
  droneOn: boolean
  /** 'auto' follows the key (or practice chord), else a pitch class 0-11. */
  droneNote: 'auto' | number
  droneFifth: boolean
  /** 0..1 */
  droneVolume: number
  droneVoice: DroneVoice
  /** Scales mode: 'auto' listens for the key; else a locked key like '9m' (A minor) or '0' (C major). */
  keyLock: string
  /** Circle mode: scale type, starting note, direction, seconds per key (0 = by hand). */
  cofScale: ScaleId
  cofStart: number
  cofDir: CircleDir
  cofSeconds: number
}

export const ANCHOR_FRETS = [3, 5, 7, 9, 12] as const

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
  vlDrill: 'nearest',
  vlProgression: 'pop',
  vlKey: 'orig',
  anchorFret: 5,
  droneOn: false,
  droneNote: 'auto',
  droneFifth: true,
  droneVolume: 0.6,
  droneVoice: 'tanpura',
  keyLock: 'auto',
  cofScale: 'ionian',
  cofStart: 0,
  cofDir: 'fifths',
  cofSeconds: 10,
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
      mode: APP_MODES.includes(p.mode as AppMode) ? p.mode! : 'scales',
      vlDrill: VL_DRILLS.some(d => d.id === p.vlDrill) ? p.vlDrill! : DEFAULT_SETTINGS.vlDrill,
      vlProgression: p.vlProgression === SONG_PROGRESSION || PROGRESSIONS.some(x => x.id === p.vlProgression) ? p.vlProgression! : DEFAULT_SETTINGS.vlProgression,
      vlKey: typeof p.vlKey === 'number' && Number.isInteger(p.vlKey) && p.vlKey >= 0 && p.vlKey <= 11 ? p.vlKey : 'orig',
      anchorFret: (ANCHOR_FRETS as readonly number[]).includes(p.anchorFret as number) ? p.anchorFret! : DEFAULT_SETTINGS.anchorFret,
      droneOn: p.droneOn === true,
      droneNote: typeof p.droneNote === 'number' && Number.isInteger(p.droneNote) && p.droneNote >= 0 && p.droneNote <= 11 ? p.droneNote : 'auto',
      droneFifth: typeof p.droneFifth === 'boolean' ? p.droneFifth : DEFAULT_SETTINGS.droneFifth,
      droneVolume: typeof p.droneVolume === 'number' && p.droneVolume >= 0 && p.droneVolume <= 1 ? p.droneVolume : DEFAULT_SETTINGS.droneVolume,
      droneVoice: p.droneVoice === 'strings' ? 'strings' : 'tanpura',
      cofScale: CIRCLE_SCALES.some(x => x.id === p.cofScale) ? p.cofScale! : DEFAULT_SETTINGS.cofScale,
      cofStart: typeof p.cofStart === 'number' && Number.isInteger(p.cofStart) && p.cofStart >= 0 && p.cofStart <= 11 ? p.cofStart : 0,
      cofDir: p.cofDir === 'fourths' ? 'fourths' : 'fifths',
      cofSeconds: (CIRCLE_TIMES as readonly number[]).includes(p.cofSeconds as number) ? p.cofSeconds! : DEFAULT_SETTINGS.cofSeconds,
      keyLock: typeof p.keyLock === 'string' && /^(auto|([0-9]|1[01])m?)$/.test(p.keyLock) ? p.keyLock : 'auto',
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

/** '9m' → A minor, 'auto' → null. */
export function parseKeyLock(v: string): { root: number; minor: boolean } | null {
  const m = /^([0-9]|1[01])(m?)$/.exec(v)
  return m ? { root: Number(m[1]), minor: m[2] === 'm' } : null
}

export function keyLockValue(k: { root: number; minor: boolean }): string {
  return `${k.root}${k.minor ? 'm' : ''}`
}

export function keyName(k: { root: number; minor: boolean }): string {
  return `${noteNameIn(k.root, k.minor ? (k.root + 3) % 12 : k.root)} ${k.minor ? 'minor' : 'major'}`
}

export function cycleDrill(id: VlDrill, dir: 1 | -1): VlDrill {
  const i = Math.max(0, VL_DRILLS.findIndex(d => d.id === id))
  return VL_DRILLS[(i + dir + VL_DRILLS.length) % VL_DRILLS.length].id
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
