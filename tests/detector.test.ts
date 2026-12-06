import { describe, expect, it } from 'vitest'
import { ChordDetector, SAMPLE_RATE, estimateKey } from '../src/music/detector'
import { chordName, type Chord, CHORD_INTERVALS } from '../src/music/theory'

// Synthesise a strummed guitar-ish chord: each note gets decaying harmonics,
// voiced with the root in the bass, plus a little noise.
function synthChord(chord: Chord, seconds: number, seed = 1): Float32Array {
  const n = Math.floor(seconds * SAMPLE_RATE)
  const out = new Float32Array(n)
  let rnd = seed
  const rand = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647) * 2 - 1
  const bassMidi = 40 + ((chord.root - 4 + 12) % 12) // E2..D#3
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

function run(det: ChordDetector, audio: Float32Array) {
  const hop = 1600 // 100 ms, same as the glasses/phone audio events
  for (let i = 0; i + hop <= audio.length; i += hop) det.push(audio.subarray(i, i + hop))
  return det.state
}

const CASES: Chord[] = []
for (let root = 0; root < 12; root++) {
  CASES.push({ root, quality: 'maj' }, { root, quality: 'min' })
}
CASES.push(
  { root: 7, quality: '7' },
  { root: 2, quality: 'm7' },
  { root: 0, quality: 'maj7' },
  { root: 11, quality: 'dim' },
  { root: 2, quality: 'sus4' },
)

describe('ChordDetector', () => {
  for (const c of CASES) {
    it(`detects ${chordName(c)}`, () => {
      const det = new ChordDetector()
      const s = run(det, synthChord(c, 1.5, c.root + 7))
      expect(s.chord && chordName(s.chord)).toBe(chordName(c))
      expect(s.silent).toBe(false)
    })
  }

  it('reports silence', () => {
    const s = run(new ChordDetector(), new Float32Array(SAMPLE_RATE))
    expect(s.silent).toBe(true)
    expect(s.chord).toBeNull()
  })

  it('follows a chord change', () => {
    const det = new ChordDetector()
    run(det, synthChord({ root: 9, quality: 'min' }, 1.5))
    const s = run(det, synthChord({ root: 5, quality: 'maj' }, 1.5, 3))
    expect(s.chord && chordName(s.chord)).toBe('F')
  })

  it('accepts s16le bytes', () => {
    const det = new ChordDetector()
    const f = synthChord({ root: 7, quality: 'maj' }, 1.5)
    const bytes = new Uint8Array(f.length * 2)
    const view = new DataView(bytes.buffer)
    f.forEach((v, i) => view.setInt16(i * 2, Math.max(-32768, Math.min(32767, Math.round(v * 32767))), true))
    for (let i = 0; i < bytes.length; i += 3200) det.pushPcm16(bytes.subarray(i, i + 3200))
    expect(det.state.chord && chordName(det.state.chord)).toBe('G')
  })
})

describe('estimateKey', () => {
  it('finds C major from a I-IV-V-I progression', () => {
    const det = new ChordDetector()
    for (const c of [{ root: 0, quality: 'maj' }, { root: 5, quality: 'maj' }, { root: 7, quality: 'maj' }, { root: 0, quality: 'maj' }] as Chord[]) {
      run(det, synthChord(c, 3))
    }
    expect(det.state.key).toEqual({ root: 0, minor: false })
  })

  it('finds A minor from a profile-shaped chroma', () => {
    // A natural minor emphasis: A, C, E strongest.
    const chroma = [0.6, 0.1, 0.4, 0.1, 0.8, 0.4, 0.1, 0.3, 0.2, 1, 0.1, 0.3]
    expect(estimateKey(chroma)).toEqual({ root: 9, minor: true })
  })
})
