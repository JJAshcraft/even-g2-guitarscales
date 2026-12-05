import { describe, expect, it } from 'vitest'
import { chordName, resolveScale, scaleName, scaleNotes, noteNameIn } from '../src/music/theory'

describe('theory', () => {
  it('spells scales', () => {
    const names = (root: number, id: Parameters<typeof scaleNotes>[0]['id']) =>
      scaleNotes({ root, id }).map(pc => noteNameIn(pc, root)).join(' ')
    expect(names(0, 'ionian')).toBe('C D E F G A B')
    expect(names(9, 'minPent')).toBe('A C D E G')
    expect(names(2, 'dorian')).toBe('D E F G A B C')
    expect(names(5, 'ionian')).toBe('F G A Bb C D E')
    expect(names(4, 'blues')).toBe('E G A A# B D')
  })

  it('resolves auto scales from chord quality', () => {
    expect(resolveScale('auto', 'maj')).toBe('ionian')
    expect(resolveScale('auto', 'min')).toBe('aeolian')
    expect(resolveScale('auto', '7')).toBe('mixolydian')
    expect(resolveScale('auto', 'dim')).toBe('locrian')
    expect(resolveScale('pentatonic', 'm7')).toBe('minPent')
    expect(resolveScale('pentatonic', 'maj7')).toBe('majPent')
    expect(resolveScale('dorian', 'maj')).toBe('dorian')
  })

  it('names things', () => {
    expect(chordName({ root: 10, quality: 'm7' })).toBe('Bbm7')
    expect(scaleName({ root: 9, id: 'minPent' })).toBe('A Minor Pentatonic')
  })
})
