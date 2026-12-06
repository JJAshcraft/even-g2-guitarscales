// Glasses pages.
//
// "single" (Scales and Triads modes):
//   y=0    ┌ Am ──────────┬──────────────── A Minor Pentatonic ┐
//   y=56   ├──── neck left 288x144 ────┬──── neck right ───────┤
//   y=216  ├──────────── A   C   D   E   G ────────────────────┤
//
// "dual" (Song mode, now + next):
//   y=0    ┌ NOW   Am   A Minor Pentatonic ────────────────────┐
//   y=34   ├──── neck 288x110 ─────────┬──── neck ─────────────┤
//   y=144  ├ NEXT  F    F Major Pentatonic ────────────────────┤
//   y=178  ├──── neck 288x110 ─────────┬──── neck ─────────────┤
//
// A blank full-screen text layer behind everything receives taps and scrolls.
// Every call to the glasses goes through one queue, in order, because the
// link is slow and image sends must never overlap.

import {
  CreateStartUpPageContainer,
  ImageContainerProperty,
  ImageRawDataUpdate,
  MenuContainerProperty,
  MenuItemProperty,
  OsEventTypeList,
  RebuildPageContainer,
  StartUpPageCreateResult,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
  type EvenHubEvent,
} from '@evenrealities/even_hub_sdk'
import { BOARD_H, SMALL_BOARD_H, renderBoardPngs, type BoardSpec } from './fretboard'

export type Layout = 'single' | 'dual'
export type TextSlot = 'chord' | 'scale' | 'notes' | 'now' | 'next'

interface Box { x: number; y: number; w: number; h: number }
interface TextDef { slot: TextSlot; id: number; box: Box; color?: number; pad?: number }
interface BoardDef { y: number; h: number; ids: [number, number] }

const EVENTS_ID = 1
const LAYOUTS: Record<Layout, { texts: TextDef[]; boards: BoardDef[] }> = {
  single: {
    texts: [
      { slot: 'chord', id: 2, box: { x: 0, y: 0, w: 200, h: 48 } },
      { slot: 'scale', id: 3, box: { x: 200, y: 0, w: 376, h: 48 } },
      { slot: 'notes', id: 4, box: { x: 0, y: 216, w: 576, h: 48 }, color: 3 },
    ],
    boards: [{ y: 56, h: BOARD_H, ids: [5, 6] }],
  },
  dual: {
    texts: [
      // 34 px is one line of text; the default padding would overflow it and show a scrollbar.
      { slot: 'now', id: 2, box: { x: 0, y: 0, w: 576, h: 34 }, pad: 1 },
      { slot: 'next', id: 3, box: { x: 0, y: 144, w: 576, h: 34 }, color: 3, pad: 1 },
    ],
    boards: [
      { y: 34, h: SMALL_BOARD_H, ids: [5, 6] },
      { y: 178, h: SMALL_BOARD_H, ids: [7, 8] },
    ],
  },
}
const TEXT_INTERVAL_MS = 400

export const MENU = {
  nextScale: 1,
  prevScale: 2,
  hold: 3,
  modeScales: 4,
  modeSong: 5,
  modeTriads: 6,
  frets: 7,
  mic: 8,
  modeNotes: 9,
  modeVoice: 10,
  drone: 11,
  relisten: 12,
  modeCircle: 13,
} as const

// The glasses allow at most 10 menu items. ("Previous" is just a scroll up;
// the microphone is switched on the phone.)
function menu() {
  const item = (itemID: number, itemName: string) => new MenuItemProperty({ itemID, itemName })
  return new MenuContainerProperty({
    menuItems: [
      item(MENU.relisten, 'Listen for the key again'),
      item(MENU.hold, 'Lock key / hold'),
      item(MENU.modeScales, 'Mode: Scales'),
      item(MENU.modeSong, 'Mode: Learn the song'),
      item(MENU.modeTriads, 'Mode: Triad workout'),
      item(MENU.modeVoice, 'Mode: Voice leading'),
      item(MENU.modeCircle, 'Mode: Circle of 5ths'),
      item(MENU.modeNotes, 'Mode: Note trainer'),
      item(MENU.frets, 'Move up the neck'),
      item(MENU.drone, 'Drone on / off'),
    ],
  })
}

export type GlassesInput =
  | { kind: 'tap' }
  | { kind: 'doubleTap' }
  | { kind: 'longPress' }
  | { kind: 'scroll'; dir: 1 | -1 }
  | { kind: 'menu'; id: number }
  | { kind: 'exit' }
  | { kind: 'foreground'; active: boolean }

// CLICK_EVENT is 0 and protobuf drops zero fields, so a tap arrives with no
// eventType at all. Resolve the default only when the envelope exists.
function typeOf(env?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!env) return null
  return env.eventType ?? OsEventTypeList.CLICK_EVENT
}

export function parseInput(event: EvenHubEvent): GlassesInput | null {
  if (event.menuItemClickEvent?.itemID) return { kind: 'menu', id: event.menuItemClickEvent.itemID }
  if (event.audioEvent) return null
  const sys = typeOf(event.sysEvent)
  const text = typeOf(event.textEvent)
  const any = (t: OsEventTypeList) => sys === t || text === t
  if (any(OsEventTypeList.DOUBLE_CLICK_EVENT)) return { kind: 'doubleTap' }
  if (sys === OsEventTypeList.IMU_DATA_REPORT) return null
  if (any(OsEventTypeList.LONG_PRESS_EVENT)) return { kind: 'longPress' }
  if (any(OsEventTypeList.LONG_PRESS_RELEASE_EVENT)) return null
  if (any(OsEventTypeList.SCROLL_TOP_EVENT)) return { kind: 'scroll', dir: -1 }
  if (any(OsEventTypeList.SCROLL_BOTTOM_EVENT)) return { kind: 'scroll', dir: 1 }
  if (sys === OsEventTypeList.SYSTEM_EXIT_EVENT || sys === OsEventTypeList.ABNORMAL_EXIT_EVENT) return { kind: 'exit' }
  if (sys === OsEventTypeList.FOREGROUND_EXIT_EVENT) return { kind: 'foreground', active: false }
  if (sys === OsEventTypeList.FOREGROUND_ENTER_EVENT) return { kind: 'foreground', active: true }
  if (any(OsEventTypeList.CLICK_EVENT)) return { kind: 'tap' }
  return null
}

function pageContainers(layout: Layout) {
  const def = LAYOUTS[layout]
  let z = 1
  const text = (id: number, name: string, box: Box, content: string, capture = 0, color?: number, pad = 4) =>
    new TextContainerProperty({
      xPosition: box.x, yPosition: box.y, width: box.w, height: box.h,
      borderWidth: 0, borderColor: 0, paddingLength: pad,
      containerID: id, containerName: name, zOrderIndex: z++,
      content, isEventCapture: capture,
      ...(color === undefined ? {} : { textColor: color }),
    })
  const textObject = [
    text(EVENTS_ID, 'events', { x: 0, y: 0, w: 576, h: 288 }, ' ', 1),
    ...def.texts.map(t => text(t.id, t.slot, t.box, ' ', 0, t.color, t.pad)),
  ]
  const imageObject = def.boards.flatMap((b, bi) =>
    b.ids.map((id, half) => new ImageContainerProperty({
      xPosition: half * 288, yPosition: b.y, width: 288, height: b.h,
      containerID: id, containerName: `board${bi}-${half}`, zOrderIndex: z++,
    })),
  )
  return { containerTotalNum: textObject.length + imageObject.length, textObject, imageObject, menuObject: menu() }
}

export class GlassesDisplay {
  private layout: Layout = 'single'
  private shown = new Map<TextSlot, string>()
  private wanted = new Map<TextSlot, string>()
  private textTimer: ReturnType<typeof setTimeout> | null = null
  private lastText = 0
  private tileSigs = new Map<number, string>()
  private pendingBoards: { layout: Layout; specs: BoardSpec[]; done: (() => void)[] } | null = null
  private drawing = false
  private queue: Promise<unknown> = Promise.resolve()
  /** Nothing may be sent before the startup page exists. */
  private ready = false

  constructor(private readonly bridge: EvenAppBridge) {}

  /** Run one bridge call after every earlier one has finished. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => undefined)
    return run
  }

  get currentLayout(): Layout {
    return this.layout
  }

  async create(): Promise<boolean> {
    const result = await this.serial(() =>
      this.bridge.createStartUpPageContainer(new CreateStartUpPageContainer(pageContainers('single'))),
    )
    this.ready = result === StartUpPageCreateResult.success
    if (this.ready) this.afterPageBuilt()
    return this.ready
  }

  /** Switch between one neck and two. Clears everything on screen. */
  async setLayout(layout: Layout): Promise<void> {
    if (!this.ready || layout === this.layout) return
    this.layout = layout
    await this.serial(() => this.bridge.rebuildPageContainer(new RebuildPageContainer(pageContainers(layout))))
    this.afterPageBuilt()
  }

  private afterPageBuilt() {
    this.shown.clear()
    for (const t of LAYOUTS[this.layout].texts) this.shown.set(t.slot, ' ')
    for (const slot of [...this.wanted.keys()]) if (!this.shown.has(slot)) this.wanted.delete(slot)
    this.tileSigs.clear()
    this.scheduleText()
    if (this.pendingBoards && !this.drawing) void this.drain()
  }

  setText(slot: TextSlot, content: string): void {
    if (!LAYOUTS[this.layout].texts.some(t => t.slot === slot)) return
    this.wanted.set(slot, content || ' ')
    this.scheduleText()
  }

  // Coalesce bursts into at most one round of text updates every TEXT_INTERVAL_MS.
  private scheduleText(): void {
    if (!this.ready || this.textTimer !== null) return
    const wait = Math.max(0, this.lastText + TEXT_INTERVAL_MS - Date.now())
    this.textTimer = setTimeout(() => void this.flushText(), wait)
  }

  private dirty(): TextDef[] {
    return LAYOUTS[this.layout].texts.filter(t => this.wanted.has(t.slot) && this.wanted.get(t.slot) !== this.shown.get(t.slot))
  }

  private async flushText(): Promise<void> {
    this.lastText = Date.now()
    try {
      for (const t of this.dirty()) {
        const content = this.wanted.get(t.slot)!
        this.shown.set(t.slot, content)
        await this.serial(() =>
          this.bridge.textContainerUpgrade(new TextContainerUpgrade({
            containerID: t.id, containerName: t.slot, content,
            ...(t.color === undefined ? {} : { textColor: t.color }),
          })),
        )
      }
    } finally {
      this.textTimer = null
      if (this.dirty().length) this.scheduleText()
    }
  }

  /**
   * Show one neck (single layout) or two (dual). Only the newest request is
   * kept while a transfer is running.
   */
  showBoards(specs: BoardSpec[]): Promise<void> {
    return new Promise(resolve => {
      // A newer request replaces an older one still waiting; whoever waited
      // for the old one is told when the newer one is on screen.
      const done = [...(this.pendingBoards?.done ?? []), resolve]
      this.pendingBoards = { layout: this.layout, specs, done }
      if (this.ready && !this.drawing) void this.drain()
    })
  }

  private async drain(): Promise<void> {
    this.drawing = true
    try {
      while (this.pendingBoards) {
        const job = this.pendingBoards
        this.pendingBoards = null
        if (job.layout !== this.layout) { job.done.forEach(f => f()); continue } // stale: the page changed under it
        const boards = LAYOUTS[this.layout].boards
        for (let b = 0; b < boards.length && b < job.specs.length; b++) {
          const tiles = await renderBoardPngs(job.specs[b], boards[b].h)
          for (let half = 0; half < 2; half++) {
            if (job.layout !== this.layout) break // page rebuilt mid-transfer
            const id = boards[b].ids[half]
            const sig = signature(tiles[half])
            if (this.tileSigs.get(id) === sig) continue // unchanged, skip the transfer
            const res = await this.serial(() =>
              this.bridge.updateImageRawData(new ImageRawDataUpdate({ containerID: id, containerName: `board${b}-${half}`, imageData: tiles[half] })),
            )
            if (String(res) === 'success') this.tileSigs.set(id, sig)
            else console.warn('updateImageRawData', id, res)
          }
        }
        job.done.forEach(f => f())
      }
    } finally {
      this.drawing = false
    }
  }
}

function signature(bytes: Uint8Array): string {
  let h = 2166136261
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 16777619)
  return `${bytes.length}:${h >>> 0}`
}
