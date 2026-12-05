// Settings plus the pure "what should we show" derivation.

import type { DetectorState, Key } from './music/detector'
import { FRET_WINDOWS, type FretWindow } from './glasses/fretboard'
import {
  SCALE_MODES,
  chordName,
  chordTones,
  noteNameIn,
  resolveScale,
  scaleName,
  scaleNotes,
  type Chord,
  type ScaleMode,
  type Scale,
} from './music/theory'

export type RootSource = 'chord' | 'key'
export type MicSource = 'phone' | 'glasses'

export interface Settings {
  scaleMode: ScaleMode
  rootSource: RootSource
  fretWindow: FretWindow
  mic: MicSource
}

export const DEFAULT_SETTINGS: Settings = {
  scaleMode: 'auto',
  rootSource: 'chord',
  fretWindow: 0,
  // The glasses mic is tuned for speech; the phone mic usually hears music
  // better. Switchable from the phone UI or the glasses menu.
  mic: 'phone',
}

export function parseSettings(raw: string | null | undefined): Settings {
  if (!raw) return { ...DEFAULT_SETTINGS }
  try {
    const p = JSON.parse(raw) as Partial<Settings>
    return {
      scaleMode: SCALE_MODES.some(m => m.id === p.scaleMode) ? p.scaleMode! : DEFAULT_SETTINGS.scaleMode,
      rootSource: p.rootSource === 'key' ? 'key' : 'chord',
      fretWindow: (FRET_WINDOWS as readonly number[]).includes(p.fretWindow as number) ? (p.fretWindow as FretWindow) : 0,
      mic: p.mic === 'glasses' ? 'glasses' : 'phone',
    }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export function cycleScale(mode: ScaleMode, dir: 1 | -1): ScaleMode {
  const i = SCALE_MODES.findIndex(m => m.id === mode)
  return SCALE_MODES[(i + dir + SCALE_MODES.length) % SCALE_MODES.length].id
}

export function cycleFretWindow(w: FretWindow): FretWindow {
  const i = FRET_WINDOWS.indexOf(w)
  return FRET_WINDOWS[(i + 1) % FRET_WINDOWS.length]
}

export function keyName(k: Key): string {
  return `${noteNameIn(k.root, k.root)} ${k.minor ? 'minor' : 'major'}`
}

export interface View {
  /** Stable identity: when this string changes the glasses need a redraw. */
  id: string
  chord: Chord | null
  scale: Scale | null
  header: string
  footer: string
  scaleNotes: number[]
  chordTones: number[]
}

export function deriveView(det: DetectorState, chord: Chord | null, settings: Settings, held: boolean): View {
  const key = det.key
  let scale: Scale | null = null
  if (settings.rootSource === 'key' && key) {
    scale = { root: key.root, id: resolveScale(settings.scaleMode, key.minor ? 'min' : 'maj') }
  } else if (chord) {
    scale = { root: chord.root, id: resolveScale(settings.scaleMode, chord.quality) }
  }

  const status = held ? '■ HOLD' : det.silent ? '○ quiet' : '● live'
  const tones = chord ? chordTones(chord) : []
  const notes = scale ? scaleNotes(scale) : []

  let header: string
  if (chord && scale) header = `${chordName(chord)}  ▶  ${scaleName(scale)}    ${status}`
  else if (scale) header = `${scaleName(scale)}    ${status}`
  else header = `Listening for chords...    ${status}`

  const spell = (pcs: number[]) => pcs.map(pc => noteNameIn(pc, scale?.root ?? chord?.root ?? 0)).join(' ')
  const lines = [
    scale ? `Scale: ${spell(notes)}` : 'Play something near the mic',
    `${chord ? `Chord: ${spell(tones)}` : 'Chord: -'}    Key: ${key ? keyName(key) : '-'}    Root: ${settings.rootSource}`,
    'Scroll: scale   Tap: hold   Hold: root   2xTap: exit',
  ]

  return {
    id: [chord ? chordName(chord) : '-', scale ? scaleName(scale) : '-', settings.fretWindow].join('|'),
    chord,
    scale,
    header,
    footer: lines.join('\n'),
    scaleNotes: notes,
    chordTones: tones,
  }
}
