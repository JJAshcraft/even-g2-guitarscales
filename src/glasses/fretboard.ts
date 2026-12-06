// Draws a guitar neck on a 2D canvas, either with a scale or with triad shapes.
//
// Kept deliberately plain, like a chart in a guitar book:
//   scale view:  root = big bright dot with its letter, other notes = plain dots
//   triad view:  the current shape bright and joined by a line, labelled R/3/5;
//                the other shapes on the same strings faint, to show the path
//   fret numbers under the neck (3 5 7 9 12 ...)
//
// Drawn white-on-black for the glasses (white = bright green, black = off).
// The phone preview draws the same picture in green.

import { STANDARD_TUNING, noteNameIn } from '../music/theory'
import type { TriadShape } from '../music/triads'

export const FRET_WINDOWS = [0, 5, 12] as const
export type FretWindow = (typeof FRET_WINDOWS)[number]

export const BOARD_W = 576
/** Full-size neck (one board on screen). */
export const BOARD_H = 144
/** Compact neck (two boards on screen: now + next). */
export const SMALL_BOARD_H = 110

const COLS = 13 // open strings (or first fret) + 12 more
const LEFT = 8
const NUMBERED_FRETS = new Set([3, 5, 7, 9, 12, 15, 17, 19, 21, 24])

export interface Palette {
  root: string
  note: string
  faint: string
  line: string
  label: string
  bg: string
}

export const GLASSES_PALETTE: Palette = { root: '#ffffff', note: '#c8c8c8', faint: '#6a6a6a', line: '#5a5a5a', label: '#9a9a9a', bg: '#000000' }
export const PHONE_PALETTE: Palette = { root: '#8dff99', note: '#46c454', faint: '#2f6b37', line: '#2a5a30', label: '#6fae77', bg: '#000000' }

/** What to draw on one neck. */
export type BoardSpec =
  | { kind: 'scale'; root: number; scale: number[]; startFret: FretWindow }
  | { kind: 'triads'; shapes: TriadShape[]; active: number; strings: readonly number[]; startFret: FretWindow }
  | { kind: 'empty'; startFret: FretWindow }
  /** Note trainer: one spot to find. `answer` is shown once it's played or revealed. */
  | { kind: 'quiz'; string: number; fret: number; answer: string | null; startFret: FretWindow }

interface Neck {
  x(fret: number): number
  y(string: number): number
  inView(fret: number): boolean
  rootR: number
  noteR: number
  font: number
}

/** Strings, frets and fret numbers. Returns helpers to place notes. */
function drawNeck(ctx: CanvasRenderingContext2D, startFret: number, pal: Palette, h: number, brightStrings?: readonly number[]): Neck {
  const k = h / BOARD_H
  const s = Math.max(k, 0.85)
  const top = Math.round(13 * k)
  const gap = Math.round(21 * k)
  const numberY = h - Math.round(10 * k)
  const font = Math.round(13 * s)
  const colW = (BOARD_W - LEFT * 2) / COLS
  const openCol = startFret === 0
  const colCenter = (c: number) => LEFT + colW * (c + 0.5)
  // Tuning index 0 (low E) is drawn at the bottom, high e on top like tab.
  const y = (string: number) => top + (5 - string) * gap

  ctx.fillStyle = pal.bg
  ctx.fillRect(0, 0, BOARD_W, h)

  for (let c = openCol ? 0 : -1; c < COLS; c++) {
    const x = Math.round(LEFT + colW * (c + 1))
    const isNut = openCol && c === 0
    ctx.fillStyle = isNut ? pal.root : pal.line
    ctx.fillRect(x - (isNut ? 2 : 1), top, isNut ? 4 : 2, gap * 5 + 1)
  }

  for (let str = 0; str < 6; str++) {
    ctx.fillStyle = brightStrings?.includes(str) ? pal.label : pal.line
    ctx.fillRect(LEFT, y(str), BOARD_W - LEFT * 2, str <= 2 ? 2 : 1)
  }

  ctx.fillStyle = pal.label
  ctx.font = `bold ${font}px sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (let c = 0; c < COLS; c++) {
    const f = startFret + c
    if (NUMBERED_FRETS.has(f) || (c === 0 && f > 0)) ctx.fillText(String(f), colCenter(c), numberY)
  }

  return {
    x: fret => colCenter(fret - startFret),
    y,
    inView: fret => fret >= startFret && fret < startFret + COLS,
    rootR: 10 * s,
    noteR: 6.5 * s,
    font,
  }
}

export function drawBoard(ctx: CanvasRenderingContext2D, spec: BoardSpec, pal: Palette = GLASSES_PALETTE, h = BOARD_H): void {
  if (spec.kind === 'empty') {
    drawNeck(ctx, spec.startFret, pal, h)
  } else if (spec.kind === 'quiz') {
    drawQuiz(ctx, spec, pal, h)
  } else if (spec.kind === 'scale') {
    drawScale(ctx, spec, pal, h)
  } else {
    drawTriads(ctx, spec, pal, h)
  }
}

function drawScale(ctx: CanvasRenderingContext2D, spec: Extract<BoardSpec, { kind: 'scale' }>, pal: Palette, h: number) {
  const neck = drawNeck(ctx, spec.startFret, pal, h)
  const inScale = new Set(spec.scale)
  // Plain dots first, roots on top.
  for (const pass of ['note', 'root'] as const) {
    for (let str = 0; str < 6; str++) {
      for (let f = spec.startFret; neck.inView(f); f++) {
        const pc = (STANDARD_TUNING[str] + f) % 12
        if (!inScale.has(pc)) continue
        const isRoot = pc === spec.root
        if ((pass === 'root') !== isRoot) continue
        if (isRoot) labelledDot(ctx, neck, neck.x(f), neck.y(str), neck.rootR, noteNameIn(pc, spec.root), pal.root, pal.bg)
        else {
          ctx.fillStyle = pal.note
          dot(ctx, neck.x(f), neck.y(str), neck.noteR)
        }
      }
    }
  }
}

function drawTriads(ctx: CanvasRenderingContext2D, spec: Extract<BoardSpec, { kind: 'triads' }>, pal: Palette, h: number) {
  const neck = drawNeck(ctx, spec.startFret, pal, h, spec.strings)
  // The rest of the path, faint.
  spec.shapes.forEach((shape, i) => {
    if (i === spec.active) return
    for (const n of shape.notes) {
      if (!neck.inView(n.fret)) continue
      ctx.fillStyle = pal.faint
      dot(ctx, neck.x(n.fret), neck.y(n.string), neck.noteR)
    }
  })
  // The shape to play now: joined up and labelled.
  const shape = spec.shapes[spec.active]
  if (!shape) return
  const pts = shape.notes.filter(n => neck.inView(n.fret))
  ctx.strokeStyle = pal.note
  ctx.lineWidth = 3
  ctx.beginPath()
  pts.forEach((n, i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, neck.x(n.fret), neck.y(n.string)))
  ctx.stroke()
  for (const n of pts) {
    const isRoot = n.label === 'R'
    labelledDot(ctx, neck, neck.x(n.fret), neck.y(n.string), neck.rootR, n.label, isRoot ? pal.root : pal.note, pal.bg)
  }
}

function drawQuiz(ctx: CanvasRenderingContext2D, spec: Extract<BoardSpec, { kind: 'quiz' }>, pal: Palette, h: number) {
  const neck = drawNeck(ctx, spec.startFret, pal, h, [spec.string])
  if (!neck.inView(spec.fret)) return
  const x = neck.x(spec.fret)
  const y = neck.y(spec.string)
  const r = neck.rootR * 1.25
  if (spec.answer) {
    labelledDot(ctx, neck, x, y, r, spec.answer, pal.root, pal.bg)
  } else {
    // A bright ring with a question mark: "what's this note?"
    ctx.fillStyle = pal.bg
    dot(ctx, x, y, r)
    ctx.strokeStyle = pal.root
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(x, y, r - 1.5, 0, Math.PI * 2)
    ctx.stroke()
    ctx.fillStyle = pal.root
    ctx.font = `bold ${neck.font}px sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('?', x, y + 1)
  }
}

function labelledDot(ctx: CanvasRenderingContext2D, neck: Neck, x: number, y: number, r: number, label: string, fill: string, text: string) {
  ctx.fillStyle = fill
  dot(ctx, x, y, r)
  ctx.fillStyle = text
  ctx.font = `bold ${label.length > 1 ? neck.font - 3 : neck.font}px sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, x, y + 1)
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
}

/**
 * Render a board and split it into two 288-wide PNGs (288 is the widest a
 * single G2 image container accepts), left half then right half.
 */
export async function renderBoardPngs(spec: BoardSpec, h = BOARD_H): Promise<[Uint8Array, Uint8Array]> {
  const full = document.createElement('canvas')
  full.width = BOARD_W
  full.height = h
  drawBoard(full.getContext('2d')!, spec, GLASSES_PALETTE, h)
  const half = BOARD_W / 2
  const parts: Uint8Array[] = []
  for (let i = 0; i < 2; i++) {
    const c = document.createElement('canvas')
    c.width = half
    c.height = h
    c.getContext('2d')!.drawImage(full, i * half, 0, half, h, 0, 0, half, h)
    // toDataURL is synchronous. toBlob would be nicer, but Chrome only runs
    // its encoder when the page is idle, which held frames back for seconds.
    parts.push(base64ToBytes(c.toDataURL('image/png').split(',')[1]))
  }
  return [parts[0], parts[1]]
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
