import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, cycleScale, deriveView, parseSettings } from '../src/state'
import type { DetectorState } from '../src/music/detector'

const det = (over: Partial<DetectorState> = {}): DetectorState => ({
  chord: null, confidence: 0, key: null, chroma: new Float32Array(12), silent: false, ...over,
})

describe('deriveView', () => {
  it('follows the chord by default', () => {
    const v = deriveView(det(), { root: 9, quality: 'min' }, { ...DEFAULT_SETTINGS, scaleMode: 'pentatonic' }, false)
    expect(v.header).toContain('Am  ▶  A Minor Pentatonic')
    expect(v.footer).toContain('Scale: A C D E G')
  })

  it('uses the song key when asked', () => {
    const v = deriveView(det({ key: { root: 7, minor: false } }), { root: 2, quality: 'maj' }, { ...DEFAULT_SETTINGS, rootSource: 'key' }, false)
    expect(v.scale).toEqual({ root: 7, id: 'ionian' })
    expect(v.chordTones).toEqual([2, 6, 9])
  })

  it('shows a waiting state with no chord', () => {
    expect(deriveView(det({ silent: true }), null, DEFAULT_SETTINGS, false).header).toContain('Listening')
  })
})

describe('settings', () => {
  it('parses junk safely and cycles scales', () => {
    expect(parseSettings('{"scaleMode":"nope","fretWindow":7}')).toEqual(DEFAULT_SETTINGS)
    expect(cycleScale('auto', -1)).toBe('locrian')
    expect(cycleScale('locrian', 1)).toBe('auto')
  })
})
