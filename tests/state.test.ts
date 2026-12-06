import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, SCALE_CHOICES, cycleScale, deriveView, parseChord, parseSettings, songLine } from '../src/state'
import type { DetectorState } from '../src/music/detector'

const det = (over: Partial<DetectorState> = {}): DetectorState => ({
  chord: null, confidence: 0, key: null, chroma: new Float32Array(12), silent: false, quiet: false, ...over,
})

describe('deriveView', () => {
  it('shows chord, scale and notes', () => {
    const v = deriveView(det(), { root: 9, quality: 'min' }, { ...DEFAULT_SETTINGS, scaleMode: 'pentatonic' }, false)
    expect(v.chordText).toBe('Am')
    expect(v.scaleText).toBe('A Minor Pentatonic')
    expect(v.notesText).toBe('A   C   D   E   G')
  })

  it('marks a held chord', () => {
    expect(deriveView(det(), { root: 7, quality: '7' }, DEFAULT_SETTINGS, true).chordText).toBe('G7  HOLD')
  })

  it('auto picks a fitting scale', () => {
    expect(deriveView(det(), { root: 7, quality: '7' }, DEFAULT_SETTINGS, false).scaleText).toBe('G Mixolydian')
  })

  it('waits politely with no chord', () => {
    const v = deriveView(det({ silent: true }), null, DEFAULT_SETTINGS, false)
    expect(v.chordText).toBe('...')
    expect(v.scaleText).toBe('Play some music')
    expect(v.notesText).toBe('')
  })
})

describe('settings', () => {
  it('parses junk and old v1 settings safely', () => {
    expect(parseSettings('{"scaleMode":"nope","fretWindow":7}')).toEqual(DEFAULT_SETTINGS)
    // v1 had rootSource and majPent; both drop back to defaults.
    expect(parseSettings('{"scaleMode":"majPent","rootSource":"key","fretWindow":5,"mic":"glasses"}'))
      .toEqual({ ...DEFAULT_SETTINGS, fretWindow: 5, mic: 'glasses' })
    expect(parseSettings('{"mode":"triads","stringSet":"432","walkSeconds":4,"practiceChord":"F#m"}'))
      .toEqual({ ...DEFAULT_SETTINGS, mode: 'triads', stringSet: '432', walkSeconds: 4, practiceChord: 'F#m' })
    expect(parseSettings('{"practiceChord":"<script>"}').practiceChord).toBe('follow')
  })

  it('scrolls through every scale and wraps', () => {
    expect(cycleScale('auto', -1)).toBe('locrian')
    expect(cycleScale('locrian', 1)).toBe('auto')
    let m = SCALE_CHOICES[0].id
    for (let i = 0; i < SCALE_CHOICES.length; i++) m = cycleScale(m, 1)
    expect(m).toBe('auto')
  })
})

describe('song + triad helpers', () => {
  it('parses practice chord names', () => {
    expect(parseChord('Am')).toEqual({ root: 9, quality: 'min' })
    expect(parseChord('F#')).toEqual({ root: 6, quality: 'maj' })
    expect(parseChord('Bbm')).toEqual({ root: 10, quality: 'min' })
    expect(parseChord('H')).toBeNull()
  })

  it('writes the now/next lines', () => {
    expect(songLine('NOW', { root: 9, quality: 'min' }, 'pentatonic')).toBe('NOW   Am    A Minor Pentatonic')
    expect(songLine('NEXT', null, 'auto')).toBe('NEXT   ?')
  })
})

describe('voice leading + drone settings', () => {
  it('parses and defaults safely', () => {
    expect(parseSettings('{"mode":"voice","vlDrill":"guide","vlProgression":"iiVI","anchorFret":7}'))
      .toEqual({ ...DEFAULT_SETTINGS, mode: 'voice', vlDrill: 'guide', vlProgression: 'iiVI', anchorFret: 7 })
    expect(parseSettings('{"vlDrill":"x","vlProgression":"nope","anchorFret":6}'))
      .toEqual(DEFAULT_SETTINGS)
    expect(parseSettings('{"droneOn":true,"droneNote":4,"droneVolume":0.3,"droneVoice":"strings","droneFifth":false}'))
      .toEqual({ ...DEFAULT_SETTINGS, droneOn: true, droneNote: 4, droneVolume: 0.3, droneVoice: 'strings', droneFifth: false })
    expect(parseSettings('{"droneNote":13,"droneVolume":5}')).toEqual(DEFAULT_SETTINGS)
  })
})
