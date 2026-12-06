import { describe, expect, it } from 'vitest'
import { ProgressionTracker } from '../src/music/progression'
import { chordName, type Chord, type ChordQuality } from '../src/music/theory'

const C = (name: string): Chord => {
  const roots: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
  const quality: ChordQuality = name.endsWith('m') ? 'min' : 'maj'
  return { root: roots[name[0]], quality }
}

/** Play chords for `ms` each, feeding 10 frames a second like the mic does. */
function play(t: ProgressionTracker, names: string[], ms = 2000, start = 0): number {
  let now = start
  for (const n of names) {
    for (let f = 0; f < ms / 100; f++) { t.observe(C(n), now); now += 100 }
  }
  return now
}

const name = (c: Chord | null) => (c ? chordName(c) : null)

describe('ProgressionTracker', () => {
  it('learns a four-chord loop', () => {
    const t = new ProgressionTracker()
    play(t, ['Am', 'F', 'C', 'G', 'Am', 'F', 'C', 'G', 'Am', 'F'])
    expect(t.hasProgression).toBe(true)
    expect(t.loop().map(name)).toEqual(['C', 'G', 'Am', 'F'])
    expect(name(t.predictNext(C('Am')))).toBe('F')
    expect(name(t.predictNext(C('F')))).toBe('C')
    expect(name(t.predictNext(C('G')))).toBe('Am')
  })

  it('uses the chord before to tell repeated chords apart', () => {
    // C G Am G : after G comes Am the first time and C the second time.
    const t = new ProgressionTracker()
    let now = play(t, ['C', 'G', 'Am', 'G', 'C', 'G', 'Am', 'G', 'C', 'G', 'Am'])
    now = play(t, ['G'], 2000, now) // now on the second G (after Am)
    expect(name(t.predictNext(C('G')))).toBe('C')
  })

  it('ignores flickers shorter than a beat', () => {
    const t = new ProgressionTracker()
    let now = play(t, ['C'], 2000)
    now = play(t, ['Am'], 200, now) // detection glitch
    play(t, ['F', 'G'], 2000, now)
    expect(t.chords.map(name)).toEqual(['C', 'F', 'G'])
  })

  it('finds the repeating loop', () => {
    const t = new ProgressionTracker()
    play(t, ['Em', 'C', 'G', 'D', 'Em', 'C', 'G', 'D'])
    expect(t.loop().map(name)).toEqual(['Em', 'C', 'G', 'D'])
  })

  it('needs material before it predicts', () => {
    const t = new ProgressionTracker()
    play(t, ['C', 'C'])
    expect(t.hasProgression).toBe(false)
    expect(t.predictNext(C('C'))).toBeNull()
  })
})
