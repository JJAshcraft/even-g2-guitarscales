import { describe, expect, it } from 'vitest'
import { findTriadShapes, triadTones, walkIndex } from '../src/music/triads'
import { noteName } from '../src/music/theory'

const show = (s: ReturnType<typeof findTriadShapes>[number]) =>
  `${s.inversion}:${s.notes.map(n => `${n.fret}${noteName(n.pc)}`).join(',')}`

describe('triads', () => {
  it('labels triad tones', () => {
    expect(triadTones({ root: 9, quality: 'min' }).map(t => t.label)).toEqual(['R', 'b3', '5'])
    expect(triadTones({ root: 7, quality: '7' }).map(t => t.label)).toEqual(['R', '3', '5'])
  })

  it('walks C major up strings 3-2-1', () => {
    const shapes = findTriadShapes({ root: 0, quality: 'maj' }, '321', 0, 12)
    // The classic three shapes plus the octave repeat: G-C-E at 0-1-0,
    // C-E-G at 5-5-3, E-G-C at 9-8-8, G-C-E at 12-13?(out) ... within 12.
    expect(shapes.map(show)).toContain('second:0G,1C,0E')
    expect(shapes.map(show)).toContain('root:5C,5E,3G')
    expect(shapes.map(show)).toContain('first:9E,8G,8C')
    // Ordered up the neck, all three inversions present, no duplicates.
    const avg = shapes.map(s => s.notes.reduce((a, n) => a + n.fret, 0))
    expect([...avg].sort((a, b) => a - b)).toEqual(avg)
    expect(new Set(shapes.map(s => s.inversion))).toEqual(new Set(['root', 'first', 'second']))
    expect(new Set(shapes.map(show)).size).toBe(shapes.length)
  })

  it('finds A minor shapes on the bass strings', () => {
    const shapes = findTriadShapes({ root: 9, quality: 'min' }, '654', 0, 12)
    expect(shapes.length).toBeGreaterThanOrEqual(3)
    for (const s of shapes) expect(new Set(s.notes.map(n => n.label))).toEqual(new Set(['R', 'b3', '5']))
  })

  it('ping-pongs', () => {
    expect(Array.from({ length: 9 }, (_, i) => walkIndex(i, 4))).toEqual([0, 1, 2, 3, 2, 1, 0, 1, 2])
    expect(walkIndex(5, 1)).toBe(0)
  })
})
