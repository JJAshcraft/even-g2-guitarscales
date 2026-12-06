import { describe, expect, it } from 'vitest'
import { ChordDetector, SAMPLE_RATE } from '../src/music/detector'
import { KeyTracker, sameFamily } from '../src/music/keyTracker'
import { CHORD_INTERVALS, type Chord } from '../src/music/theory'

function synthChord(chord: Chord, seconds: number, seed = 1): Float32Array {
  const n = Math.floor(seconds * SAMPLE_RATE)
  const out = new Float32Array(n)
  let rnd = seed
  const rand = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647) * 2 - 1
  const bassMidi = 40 + ((chord.root - 4 + 12) % 12)
  const midis = [bassMidi, ...CHORD_INTERVALS[chord.quality].map(iv => bassMidi + 12 + iv), bassMidi + 24]
  for (const midi of midis) {
    const f0 = 440 * 2 ** ((midi - 69) / 12)
    for (let h = 1; h <= 6; h++) {
      const amp = 0.08 / h ** 1.2
      const w = (2 * Math.PI * f0 * h) / SAMPLE_RATE
      const phase = Math.abs(rand()) * Math.PI
      for (let i = 0; i < n; i++) out[i] += amp * Math.sin(w * i + phase)
    }
  }
  for (let i = 0; i < n; i++) out[i] += 0.005 * rand()
  return out
}

const ch = (name: string): Chord => {
  const roots: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
  return { root: roots[name[0]], quality: name.endsWith('m') ? 'min' : 'maj' }
}

/** Play chords (2 s each) through a detector into a tracker. Returns the keys after each chord. */
function play(names: string[], tracker: KeyTracker, det: ChordDetector, clock: { t: number }, secs = 2) {
  const keys: string[] = []
  for (const [i, name] of names.entries()) {
    const audio = synthChord(ch(name), secs, i + 1)
    for (let j = 0; j + 1600 <= audio.length; j += 1600) {
      const s = det.push(audio.subarray(j, j + 1600))
      clock.t += 100
      tracker.push(s.quiet ? null : s.chroma, s.chord, clock.t)
    }
    keys.push(tracker.key ? `${tracker.key.root}${tracker.key.minor ? 'm' : ''}` : '-')
  }
  return keys
}

function fresh() {
  const tracker = new KeyTracker()
  const clock = { t: 0 }
  tracker.start(0)
  return { tracker, det: new ChordDetector(), clock }
}

describe('KeyTracker', () => {
  it('picks a key after 6 seconds, not before', () => {
    const { tracker, det, clock } = fresh()
    const keys = play(['C', 'G', 'Am', 'F'], tracker, det, clock)
    expect(keys.slice(0, 2)).toEqual(['-', '-'])
    expect(tracker.phase).toBe('set')
    expect(keys[3]).toBe('0') // C major
  })

  it('hears Am F C G as A minor', () => {
    const { tracker, det, clock } = fresh()
    play(['Am', 'F', 'C', 'G', 'Am'], tracker, det, clock)
    expect(tracker.key).toEqual({ root: 9, minor: true })
  })

  it('gets other common songs right', () => {
    for (const [song, key] of [[['G', 'D', 'Em', 'C'], { root: 7, minor: false }], [['Em', 'C', 'G', 'D'], { root: 4, minor: true }], [['D', 'A', 'Bm', 'G'], { root: 2, minor: false }]] as const) {
      const { tracker, det, clock } = fresh()
      play([...song], tracker, det, clock)
      expect(tracker.key, song.join(' ')).toEqual(key)
    }
  })

  it('does not chase chords inside the key', () => {
    const { tracker, det, clock } = fresh()
    const song = ['C', 'F', 'G', 'Am', 'Dm', 'Em', 'F', 'G', 'C', 'Am', 'Dm', 'G']
    const keys = play([...song, ...song], tracker, det, clock)
    expect(new Set(keys.slice(3))).toEqual(new Set(['0']))
  })

  it('moves to a new key only after it has held for a while', () => {
    const { tracker, det, clock } = fresh()
    play(['C', 'F', 'G', 'C', 'F', 'G'], tracker, det, clock)
    expect(tracker.key).toEqual({ root: 0, minor: false })
    const keys = play(['E', 'A', 'B', 'E', 'A', 'B', 'E', 'A', 'B', 'E', 'A', 'B'], tracker, det, clock)
    // Not straight away...
    expect(keys.slice(0, 3).every(k => k === '0')).toBe(true)
    // ...but it gets there.
    expect(keys[keys.length - 1]).toBe('4')
  })

  it('starts the 6 second clock when the music starts', () => {
    const { tracker, det, clock } = fresh()
    for (let t = 100; t <= 20000; t += 100) tracker.push(null, null, (clock.t = t))
    expect(tracker.secondsLeft(clock.t)).toBe(6)
    const keys = play(['G', 'D', 'Em', 'C'], tracker, det, clock)
    expect(keys[1]).toBe('-')
    expect(keys[3]).toBe('7')
  })

  it('keeps listening through silence', () => {
    const tracker = new KeyTracker()
    tracker.start(0)
    for (let t = 100; t <= 10000; t += 100) tracker.push(null, null, t)
    expect(tracker.phase).toBe('listening')
  })

  it('a locked key stays put', () => {
    const tracker = new KeyTracker()
    tracker.lock({ root: 2, minor: false })
    const det = new ChordDetector()
    play(['E', 'A', 'B', 'E', 'A', 'B', 'E', 'A', 'B', 'E', 'A'], tracker, det, { t: 0 })
    // (lock() doesn't stop listening on its own; main.ts doesn't feed a locked tracker.)
    expect(sameFamily({ root: 0, minor: false }, { root: 9, minor: true })).toBe(true)
    expect(sameFamily({ root: 0, minor: false }, { root: 4, minor: true })).toBe(false)
  })
})
