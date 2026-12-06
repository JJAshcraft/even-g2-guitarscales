import { describe, expect, it } from 'vitest'
import { circleKey, circleRoot } from '../src/music/circle'

describe('circle of fifths', () => {
  it('walks fifths and fourths from any note', () => {
    const fifths = Array.from({ length: 12 }, (_, i) => circleKey(circleRoot(0, i, 'fifths'), 'ionian').rootName)
    expect(fifths).toEqual(['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'Db', 'Ab', 'Eb', 'Bb', 'F'])
    const fourths = Array.from({ length: 4 }, (_, i) => circleKey(circleRoot(9, i, 'fourths'), 'aeolian').name)
    expect(fourths).toEqual(['A Minor', 'D Minor', 'G Minor', 'C Minor'])
    expect(circleRoot(0, 12, 'fifths')).toBe(0)
    expect(circleRoot(0, -1, 'fifths')).toBe(5)
  })

  it('spells scales and key signatures the way they are written', () => {
    expect(circleKey(7, 'ionian').signature).toBe('1#')
    expect(circleKey(5, 'ionian').signature).toBe('1b')
    expect(circleKey(1, 'ionian')).toMatchObject({ name: 'Db Major', signature: '5b' })
    expect(circleKey(6, 'ionian')).toMatchObject({ name: 'F# Major', signature: '6#' })
    expect(circleKey(10, 'aeolian').notes).toEqual(['Bb', 'C', 'Db', 'Eb', 'F', 'Gb', 'Ab'])
    expect(circleKey(2, 'dorian')).toMatchObject({ name: 'D Dorian', signature: '' })
    expect(circleKey(4, 'minPent')).toMatchObject({ notes: ['E', 'G', 'A', 'B', 'D'], signature: '1#' })
  })
})
