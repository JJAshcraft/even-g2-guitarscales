import { describe, expect, it } from 'vitest'
import {
  PROGRESSIONS,
  describeMoves,
  findVoicings,
  guideTones,
  movement,
  planVoicings,
  presetIn,
  topVoice,
  triadTones,
  voiceMoves,
} from '../src/music/voiceLeading'
import { STRING_SETS } from '../src/music/triads'
import type { Chord } from '../src/music/theory'

const C: Chord = { root: 0, quality: 'maj' }
const G7: Chord = { root: 7, quality: '7' }
const Cmaj7: Chord = { root: 0, quality: 'maj7' }
const set = (id: string) => STRING_SETS.find(s => s.id === id)!.strings

describe('tones', () => {
  it('triads drop the 7th, guide tones are 3rd + 7th', () => {
    expect(triadTones(G7).map(t => t.label)).toEqual(['R', '3', '5'])
    expect(guideTones(G7)).toEqual([{ pc: 11, label: '3' }, { pc: 5, label: 'b7' }])
    expect(guideTones(Cmaj7)).toEqual([{ pc: 4, label: '3' }, { pc: 11, label: '7' }])
    // No 7th: the root stands in.
    expect(guideTones(C).map(t => t.label)).toEqual(['3', 'R'])
  })
})

describe('findVoicings', () => {
  it('uses every tone once, one per string, within a hand span', () => {
    const vs = findVoicings(triadTones(C), set('321'), 0, 12)
    expect(vs.length).toBeGreaterThanOrEqual(3)
    for (const v of vs) {
      expect(new Set(v.map(x => x.pc))).toEqual(new Set([0, 4, 7]))
      const frets = v.map(x => x.fret)
      expect(Math.max(...frets) - Math.min(...frets)).toBeLessThanOrEqual(4)
    }
  })
})

describe('planVoicings', () => {
  it('nearest: each next shape is the closest one', () => {
    const chords = PROGRESSIONS.find(p => p.id === 'pop')!.chords
    const opts = { drill: 'nearest' as const, strings: set('321'), minFret: 0, maxFret: 12, anchor: 5 }
    const plan = planVoicings(chords, opts)
    for (let i = 1; i < chords.length; i++) {
      const best = Math.min(...findVoicings(triadTones(chords[i]), opts.strings, 0, 12).map(v => movement(plan[i - 1]!, v)))
      expect(movement(plan[i - 1]!, plan[i]!)).toBe(best)
    }
  })

  it('guide tones: G7 to Cmaj7, the 3rd stays as the 7th and the b7 falls a fret', () => {
    const plan = planVoicings([G7, Cmaj7], { drill: 'guide', strings: set('432'), minFret: 0, maxFret: 12, anchor: 5 })
    expect(plan[0]!.length).toBe(2)
    const moves = voiceMoves(plan[0]!, plan[1]!).map(m => m.delta).sort()
    expect(moves).toEqual([-1, 0])
    const text = describeMoves(plan[0]!, plan[1]!, 7, 0)
    expect(text).toContain('stays')
    expect(text).toContain('F>E -1')
  })

  it('stay in one spot keeps every chord inside the zone', () => {
    for (const p of PROGRESSIONS) {
      const plan = planVoicings(p.chords, { drill: 'spot', strings: set('321'), minFret: 0, maxFret: 12, anchor: 5 })
      for (const v of plan) for (const n of v!) expect(Math.abs(n.fret - 5)).toBeLessThanOrEqual(2)
    }
  })

  it('melody: the top voice is on the highest string', () => {
    const plan = planVoicings([C], { drill: 'melody', strings: set('321'), minFret: 0, maxFret: 12, anchor: 5 })
    expect(topVoice(plan[0]!).string).toBe(5)
  })
})

describe('presetIn', () => {
  it('transposes a preset to the chosen key', () => {
    expect(presetIn('pop', 'orig')!.label).toBe('C  Am  F  G')
    const inD = presetIn('pop', 2)!
    expect(inD.key).toBe(2)
    expect(inD.label).toBe('D  Bm  G  A')
    expect(presetIn('iiVI', 7)!.label).toBe('Am7  D7  Gmaj7 (ii V I)')
    expect(presetIn('axis', 4)!.label).toBe('Em  C  G  D') // A minor preset moved to E
    expect(presetIn('axis', 10)!.label).toBe('Bbm  Gb  Db  Ab')
    expect(presetIn('pop', 1)!.label).toBe('Db  Bbm  Gb  Ab')
    expect(presetIn('pop', 6)!.label).toBe('F#  D#m  B  C#')
    expect(presetIn('blues', 4)!.chords.length).toBe(6)
    expect(presetIn('nope', 0)).toBeNull()
  })
})
