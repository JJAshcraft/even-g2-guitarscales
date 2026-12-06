import { describe, expect, it } from 'vitest'
import { NoteListener, dominantPitchClass, pickTarget } from '../src/music/noteTrainer'
import { ChordDetector, SAMPLE_RATE } from '../src/music/detector'

describe('pickTarget', () => {
  const opts = { strings: [0, 1, 2, 3, 4, 5], minFret: 0, maxFret: 12, naturalsOnly: false }

  it('never repeats the previous note or spot', () => {
    let prev = null
    let seed = 7
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    for (let i = 0; i < 200; i++) {
      const t = pickTarget(opts, prev, rand)
      if (prev) expect(t.pc).not.toBe(prev.pc)
      expect(t.fret).toBeGreaterThanOrEqual(0)
      expect(t.fret).toBeLessThanOrEqual(12)
      prev = t
    }
  })

  it('respects strings and naturals', () => {
    for (let i = 0; i < 100; i++) {
      const t = pickTarget({ ...opts, strings: [5], naturalsOnly: true }, null)
      expect(t.string).toBe(5)
      expect([0, 2, 4, 5, 7, 9, 11]).toContain(t.pc)
    }
  })
})

describe('hearing a single note', () => {
  // A plucked guitar-ish note: fundamental plus decaying overtones.
  function pluck(midi: number, secs: number): Float32Array {
    const n = Math.floor(secs * SAMPLE_RATE)
    const out = new Float32Array(n)
    const f0 = 440 * 2 ** ((midi - 69) / 12)
    for (let h = 1; h <= 6; h++) {
      const w = (2 * Math.PI * f0 * h) / SAMPLE_RATE
      for (let i = 0; i < n; i++) out[i] += (0.2 / h) * Math.sin(w * i)
    }
    return out
  }

  for (const [midi, pc, name] of [[40, 4, 'low E'], [45, 9, 'A string open'], [57, 9, 'A3'], [60, 0, 'middle C'], [67, 7, 'G4'], [71, 11, 'B4'], [76, 4, 'high E']] as const) {
    it(`hears ${name}`, () => {
      const det = new ChordDetector()
      const listener = new NoteListener()
      const audio = pluck(midi, 1.2)
      let heard: number | null = null
      for (let i = 0; i + 1600 <= audio.length; i += 1600) {
        const s = det.push(audio.subarray(i, i + 1600))
        heard = listener.push(s.silent ? null : dominantPitchClass(s.chroma)) ?? heard
      }
      expect(heard).toBe(pc)
    })
  }

  it('waits for a steady note', () => {
    const l = new NoteListener(3)
    expect(l.push(4)).toBeNull()
    expect(l.push(4)).toBeNull()
    expect(l.push(4)).toBe(4)
    expect(l.push(5)).toBeNull()
    expect(l.push(null)).toBeNull()
  })

  it('refuses a muddle', () => {
    expect(dominantPitchClass([1, 0, 0, 0, 0.95, 0, 0, 0, 0, 0, 0, 0])).toBeNull()
    expect(dominantPitchClass([1, 0, 0, 0, 0.3, 0, 0, 0.5, 0, 0, 0, 0])).toBe(0)
  })
})
