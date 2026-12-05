// Glasses page: header text, fretboard (two image tiles), footer text, and
// an invisible full-screen text layer that captures input.
//
//   y=0    ┌──────────────── header (chord ▶ scale) ───────────────┐
//   y=44   ├──── fretboard left 288x144 ───┬─ fretboard right ─────┤
//   y=188  ├──────────────── footer (notes, key, hints) ───────────┤
//   y=288  └───────────────────────────────────────────────────────┘

import {
  CreateStartUpPageContainer,
  ImageContainerProperty,
  ImageRawDataUpdate,
  MenuContainerProperty,
  MenuItemProperty,
  OsEventTypeList,
  StartUpPageCreateResult,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
  type EvenHubEvent,
} from '@evenrealities/even_hub_sdk'
import { BOARD_H, renderFretboardPngs, type FretboardSpec } from './fretboard'

const IDS = { events: 1, header: 2, left: 3, right: 4, footer: 5 } as const
const NAMES = { events: 'events', header: 'header', left: 'fb-left', right: 'fb-right', footer: 'footer' } as const
const BOARD_Y = 44
const TEXT_INTERVAL_MS = 400

export const MENU = {
  nextScale: 1,
  prevScale: 2,
  hold: 3,
  rootSource: 4,
  frets: 5,
  mic: 6,
} as const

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
  if (text === OsEventTypeList.SCROLL_TOP_EVENT || sys === OsEventTypeList.SCROLL_TOP_EVENT) return { kind: 'scroll', dir: -1 }
  if (text === OsEventTypeList.SCROLL_BOTTOM_EVENT || sys === OsEventTypeList.SCROLL_BOTTOM_EVENT) return { kind: 'scroll', dir: 1 }
  if (sys === OsEventTypeList.SYSTEM_EXIT_EVENT || sys === OsEventTypeList.ABNORMAL_EXIT_EVENT) return { kind: 'exit' }
  if (sys === OsEventTypeList.FOREGROUND_EXIT_EVENT) return { kind: 'foreground', active: false }
  if (sys === OsEventTypeList.FOREGROUND_ENTER_EVENT) return { kind: 'foreground', active: true }
  if (any(OsEventTypeList.CLICK_EVENT)) return { kind: 'tap' }
  return null
}

function text(id: number, name: string, y: number, h: number, z: number, content: string, capture = 0, color?: number) {
  return new TextContainerProperty({
    xPosition: 0,
    yPosition: y,
    width: 576,
    height: h,
    borderWidth: 0,
    borderColor: 0,
    paddingLength: 4,
    containerID: id,
    containerName: name,
    zOrderIndex: z,
    content,
    isEventCapture: capture,
    ...(color === undefined ? {} : { textColor: color }),
  })
}

export class GlassesDisplay {
  private header = ''
  private footer = ''
  private wantHeader = ''
  private wantFooter = ''
  private textTimer: ReturnType<typeof setTimeout> | null = null
  private lastText = 0
  private lastTiles: [string, string] = ['', '']
  private pending: FretboardSpec | null = null
  private drawing = false
  /** Nothing may be sent before the startup page exists. */
  private ready = false

  constructor(private readonly bridge: EvenAppBridge) {}

  async create(): Promise<boolean> {
    const image = (id: number, name: string, x: number, z: number) =>
      new ImageContainerProperty({ xPosition: x, yPosition: BOARD_Y, width: 288, height: BOARD_H, containerID: id, containerName: name, zOrderIndex: z })

    const menu = new MenuContainerProperty({
      menuItems: [
        new MenuItemProperty({ itemID: MENU.nextScale, itemName: 'Next scale' }),
        new MenuItemProperty({ itemID: MENU.prevScale, itemName: 'Previous scale' }),
        new MenuItemProperty({ itemID: MENU.hold, itemName: 'Hold / release chord' }),
        new MenuItemProperty({ itemID: MENU.rootSource, itemName: 'Root: chord or key' }),
        new MenuItemProperty({ itemID: MENU.frets, itemName: 'Frets: 0 / 5 / 12' }),
        new MenuItemProperty({ itemID: MENU.mic, itemName: 'Mic: phone or glasses' }),
      ],
    })

    const result = await this.bridge.createStartUpPageContainer(
      new CreateStartUpPageContainer({
        containerTotalNum: 5,
        textObject: [
          // Full-screen, behind everything: only here to receive taps/scrolls.
          text(IDS.events, NAMES.events, 0, 288, 1, ' ', 1),
          text(IDS.header, NAMES.header, 0, 40, 2, 'Guitar Scales'),
          text(IDS.footer, NAMES.footer, 188, 100, 5, 'Starting mic...', 0, 3),
        ],
        imageObject: [image(IDS.left, NAMES.left, 0, 3), image(IDS.right, NAMES.right, 288, 4)],
        menuObject: menu,
      }),
    )
    this.ready = result === StartUpPageCreateResult.success
    if (this.ready) {
      // Our startup content is what's on screen now.
      this.header = 'Guitar Scales'
      this.footer = 'Starting mic...'
      this.scheduleText()
      if (this.pending) void this.drain()
    }
    return this.ready
  }

  setHeader(content: string): void {
    this.wantHeader = content
    this.scheduleText()
  }

  setFooter(content: string): void {
    this.wantFooter = content
    this.scheduleText()
  }

  // Text goes over BLE too; coalesce bursts (e.g. a wobbling key estimate)
  // into at most one update per container every TEXT_INTERVAL_MS.
  private scheduleText(): void {
    if (!this.ready || this.textTimer !== null) return
    const wait = Math.max(0, this.lastText + TEXT_INTERVAL_MS - Date.now())
    this.textTimer = setTimeout(() => void this.flushText(), wait)
  }

  private async flushText(): Promise<void> {
    this.lastText = Date.now()
    try {
      if (this.wantHeader !== this.header) {
        this.header = this.wantHeader
        await this.bridge.textContainerUpgrade(
          new TextContainerUpgrade({ containerID: IDS.header, containerName: NAMES.header, content: this.header }),
        )
      }
      if (this.wantFooter !== this.footer) {
        this.footer = this.wantFooter
        await this.bridge.textContainerUpgrade(
          new TextContainerUpgrade({ containerID: IDS.footer, containerName: NAMES.footer, content: this.footer, textColor: 3 }),
        )
      }
    } finally {
      this.textTimer = null
      if (this.wantHeader !== this.header || this.wantFooter !== this.footer) this.scheduleText()
    }
  }

  /**
   * Queue a fretboard redraw. Image sends must be serial and are slow over
   * BLE, so only the newest request is kept while one is in flight.
   */
  showFretboard(spec: FretboardSpec): void {
    this.pending = spec
    if (this.ready && !this.drawing) void this.drain()
  }

  private async drain(): Promise<void> {
    this.drawing = true
    try {
      while (this.pending) {
        const spec = this.pending
        this.pending = null
        const tiles = await renderFretboardPngs(spec)
        const targets = [
          { id: IDS.left, name: NAMES.left },
          { id: IDS.right, name: NAMES.right },
        ]
        for (let i = 0; i < 2; i++) {
          const sig = signature(tiles[i])
          if (sig === this.lastTiles[i]) continue // unchanged half, skip the BLE transfer
          const res = await this.bridge.updateImageRawData(
            new ImageRawDataUpdate({ containerID: targets[i].id, containerName: targets[i].name, imageData: tiles[i] }),
          )
          if (String(res) === 'success') this.lastTiles[i] = sig
          else console.warn('updateImageRawData', targets[i].name, res)
        }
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
