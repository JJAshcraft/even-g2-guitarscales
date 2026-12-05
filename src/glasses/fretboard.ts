// Draws a guitar neck with the current scale on a 2D canvas.
//
// Drawn white-on-black: the glasses show white as bright green and black as
// "off" (transparent), so this is exactly what ends up in front of your eye.
// The phone preview reuses the same drawing and tints it with CSS.
//
// Legend:
//   root          → solid bright disc, dark letter
//   chord tone    → solid mid-grey disc, dark letter
//   other scale   → hollow ring, bright letter

import { STANDARD_TUNING, noteNameIn } from '../music/theory'

export const FRET_WINDOWS = [0, 5, 12] as const
export type FretWindow = (typeof FRET_WINDOWS)[number]

export interface FretboardSpec {
  root: number
  scale: number[]
  chordTones: number[]
  startFret: FretWindow
}

export const BOARD_W = 576
export const BOARD_H = 144

const COLS = 13 // open (or first fret) + 12 more
const LEFT = 8
const TOP = 12
const STRING_GAP = 22
const MARKER_Y = 136

export interface Palette {
  bright: string
  mid: string
  dim: string
  bg: string
}

/** White on black: white shows as full-bright green on the glasses, black is off. */
export const GLASSES_PALETTE: Palette = { bright: '#ffffff', mid: '#9a9a9a', dim: '#4a4a4a', bg: '#000000' }
/** Same picture in the glasses' green for the phone preview. */
export const PHONE_PALETTE: Palette = { bright: '#7dff8a', mid: '#2f9a3c', dim: '#1f4d25', bg: '#000000' }

const SINGLE_DOTS = new Set([3, 5, 7, 9, 15, 17, 19, 21])
const DOUBLE_DOTS = new Set([12, 24])

export function drawFretboard(ctx: CanvasRenderingContext2D, spec: FretboardSpec, pal: Palette = GLASSES_PALETTE): void {
  const { bright: BRIGHT, mid: MID, dim: DIM, bg: BG } = pal
  const { root, scale, chordTones, startFret } = spec
  const inScale = new Set(scale)
  const inChord = new Set(chordTones)
  const colW = (BOARD_W - LEFT * 2) / COLS
  const openCol = startFret === 0
  const colCenter = (c: number) => LEFT + colW * (c + 0.5)
  const fretOfCol = (c: number) => startFret + c

  ctx.fillStyle = BG
  ctx.fillRect(0, 0, BOARD_W, BOARD_H)

  // Fret wires sit on the right edge of each column (col 0 is the open
  // string when startFret is 0, so its right edge is the nut).
  for (let c = 0; c < COLS; c++) {
    const x = Math.round(LEFT + colW * (c + 1))
    const isNut = openCol && c === 0
    ctx.fillStyle = isNut ? BRIGHT : DIM
    ctx.fillRect(x - (isNut ? 2 : 1), TOP - 4, isNut ? 4 : 2, STRING_GAP * 5 + 8)
  }
  if (!openCol) {
    // Left edge of the first fret, so the window reads as a closed box.
    const x = Math.round(LEFT)
    ctx.fillStyle = DIM
    ctx.fillRect(x - 1, TOP - 4, 2, STRING_GAP * 5 + 8)
  }

  // Strings: high E on top (same as tab).
  for (let s = 0; s < 6; s++) {
    const y = TOP + s * STRING_GAP
    ctx.fillStyle = MID
    ctx.fillRect(LEFT, y, BOARD_W - LEFT * 2, s >= 4 ? 2 : 1)
  }

  // Inlay markers + the first fret number so you know where you are.
  ctx.fillStyle = MID
  for (let c = 0; c < COLS; c++) {
    const f = fretOfCol(c)
    const x = colCenter(c)
    if (SINGLE_DOTS.has(f)) dot(ctx, x, MARKER_Y, 2.5)
    if (DOUBLE_DOTS.has(f)) { dot(ctx, x - 5, MARKER_Y, 2.5); dot(ctx, x + 5, MARKER_Y, 2.5) }
  }
  if (!openCol) {
    ctx.fillStyle = BRIGHT
    ctx.font = 'bold 11px sans-serif'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(startFret), 2, MARKER_Y)
  }

  // Notes.
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (let s = 0; s < 6; s++) {
    const open = STANDARD_TUNING[5 - s]
    const y = TOP + s * STRING_GAP
    for (let c = 0; c < COLS; c++) {
      const pc = (open + fretOfCol(c)) % 12
      if (!inScale.has(pc)) continue
      const x = colCenter(c)
      const label = noteNameIn(pc, root)
      const r = 9.5
      if (pc === root) {
        ctx.fillStyle = BRIGHT
        dot(ctx, x, y, r)
        ctx.fillStyle = BG
      } else if (inChord.has(pc)) {
        ctx.fillStyle = MID
        dot(ctx, x, y, r)
        ctx.fillStyle = BG
      } else {
        ctx.fillStyle = BG
        dot(ctx, x, y, r)
        ctx.strokeStyle = BRIGHT
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.arc(x, y, r - 0.75, 0, Math.PI * 2)
        ctx.stroke()
        ctx.fillStyle = BRIGHT
      }
      ctx.font = `bold ${label.length > 1 ? 9 : 12}px sans-serif`
      ctx.fillText(label, x, y + 0.5)
    }
  }
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
}

/**
 * Render the board and split it into two 288x144 PNGs (the largest size a
 * single G2 image container accepts), left half then right half.
 */
export async function renderFretboardPngs(spec: FretboardSpec): Promise<[Uint8Array, Uint8Array]> {
  const full = document.createElement('canvas')
  full.width = BOARD_W
  full.height = BOARD_H
  drawFretboard(full.getContext('2d')!, spec)
  const half = BOARD_W / 2
  const parts: Uint8Array[] = []
  for (let i = 0; i < 2; i++) {
    const c = document.createElement('canvas')
    c.width = half
    c.height = BOARD_H
    c.getContext('2d')!.drawImage(full, i * half, 0, half, BOARD_H, 0, 0, half, BOARD_H)
    const blob: Blob = await new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/png'))
    parts.push(new Uint8Array(await blob.arrayBuffer()))
  }
  return [parts[0], parts[1]]
}
