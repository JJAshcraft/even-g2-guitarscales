import { AudioInputSource, waitForEvenAppBridge, type EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { ChordDetector, type DetectorState } from './music/detector'
import { NOTE_NAMES, SCALE_MODES, chordName, type Chord, type ScaleMode } from './music/theory'
import { PHONE_PALETTE, drawFretboard, type FretWindow } from './glasses/fretboard'
import { GlassesDisplay, MENU, parseInput } from './glasses/display'
import { startBrowserMic } from './audio/browserMic'
import {
  cycleFretWindow,
  cycleScale,
  deriveView,
  keyName,
  parseSettings,
  type MicSource,
  type RootSource,
  type Settings,
  type View,
} from './state'

const SETTINGS_KEY = 'guitarscales.settings'

// ------------------------------------------------------------------ bridge

/** Resolves to null when not running inside the Even app (plain browser). */
async function connectBridge(): Promise<EvenAppBridge | null> {
  const w = window as unknown as { flutter_inappwebview?: unknown }
  if (!w.flutter_inappwebview) {
    // The host injects this handler; give it a moment in case it's late.
    await new Promise(r => setTimeout(r, 800))
    if (!w.flutter_inappwebview) return null
  }
  return Promise.race([waitForEvenAppBridge(), new Promise<null>(r => setTimeout(() => r(null), 4000))])
}

const bridge = await connectBridge()
const glasses = bridge ? new GlassesDisplay(bridge) : null

async function loadSettings(): Promise<Settings> {
  try {
    return parseSettings(bridge ? await bridge.getLocalStorage(SETTINGS_KEY) : localStorage.getItem(SETTINGS_KEY))
  } catch {
    return parseSettings(null)
  }
}

function saveSettings() {
  const raw = JSON.stringify(settings)
  if (bridge) void bridge.setLocalStorage(SETTINGS_KEY, raw)
  else localStorage.setItem(SETTINGS_KEY, raw)
}

// ------------------------------------------------------------------ state

let settings = await loadSettings()
const detector = new ChordDetector()
let detState: DetectorState = detector.state
let heldChord: Chord | null = null
let view: View | null = null

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const ui = {
  chord: $('chord'),
  scale: $('scale'),
  key: $('key'),
  status: $('status'),
  notes: $('notes'),
  tones: $('tones'),
  board: $<HTMLCanvasElement>('board'),
  chroma: $('chroma'),
  chromaLabels: $('chromaLabels'),
  scaleMode: $<HTMLSelectElement>('scaleMode'),
  rootSource: $<HTMLSelectElement>('rootSource'),
  fretWindow: $<HTMLSelectElement>('fretWindow'),
  mic: $<HTMLSelectElement>('mic'),
  hold: $<HTMLButtonElement>('hold'),
  start: $<HTMLButtonElement>('start'),
}

const bars: HTMLDivElement[] = []
for (let i = 0; i < 12; i++) {
  bars.push(ui.chroma.appendChild(document.createElement('div')))
  ui.chromaLabels.appendChild(document.createElement('div')).textContent = NOTE_NAMES[i]
}
for (const m of SCALE_MODES) ui.scaleMode.add(new Option(m.label, m.id))
if (!bridge) ui.mic.disabled = true

function syncControls() {
  ui.scaleMode.value = settings.scaleMode
  ui.rootSource.value = settings.rootSource
  ui.fretWindow.value = String(settings.fretWindow)
  ui.mic.value = settings.mic
  ui.hold.setAttribute('aria-pressed', String(!!heldChord))
  ui.hold.textContent = heldChord ? `Holding ${chordName(heldChord)} (tap to release)` : 'Hold chord'
}

function refresh(force = false) {
  const chord = heldChord ?? detState.chord
  const next = deriveView(detState, chord, settings, !!heldChord)
  const changed = force || !view || next.id !== view.id
  view = next

  // Phone UI (cheap, every frame).
  ui.chord.textContent = chord ? chordName(chord) : '-'
  ui.scale.textContent = next.scale ? next.header.split('    ')[0].split('▶').pop()!.trim() : 'Listening...'
  ui.key.textContent = `Key: ${detState.key ? keyName(detState.key) : '-'}`
  ui.status.textContent = heldChord ? 'holding' : detState.silent ? 'quiet' : 'live'
  const lines = next.footer.split('\n')
  ui.notes.textContent = lines[0]
  ui.tones.textContent = lines[1].replace(/ {4}/g, '  ·  ')
  detState.chroma.forEach((v, i) => (bars[i].style.height = `${Math.round(v * 100)}%`))

  if (changed) {
    const ctx = ui.board.getContext('2d')!
    drawFretboard(ctx, spec(next), PHONE_PALETTE)
    if (next.scale) glasses?.showFretboard(spec(next))
  }
  glasses?.setHeader(next.header)
  glasses?.setFooter(next.footer)
}

function spec(v: View) {
  return { root: v.scale?.root ?? 0, scale: v.scaleNotes, chordTones: v.chordTones, startFret: settings.fretWindow }
}

// ------------------------------------------------------------------ actions

function update(patch: Partial<Settings>) {
  const micChanged = patch.mic !== undefined && patch.mic !== settings.mic
  settings = { ...settings, ...patch }
  saveSettings()
  syncControls()
  refresh(true)
  if (micChanged) void restartMic()
}

function toggleHold() {
  heldChord = heldChord ? null : detState.chord
  syncControls()
  refresh(true)
}

ui.scaleMode.onchange = () => update({ scaleMode: ui.scaleMode.value as ScaleMode })
ui.rootSource.onchange = () => update({ rootSource: ui.rootSource.value as RootSource })
ui.fretWindow.onchange = () => update({ fretWindow: Number(ui.fretWindow.value) as FretWindow })
ui.mic.onchange = () => update({ mic: ui.mic.value as MicSource })
ui.hold.onclick = toggleHold

// ------------------------------------------------------------------ audio

function onFrame(s: DetectorState) {
  detState = s
  refresh()
}

let stopBrowserMic: (() => void) | null = null
let micOn = false

async function startMic() {
  if (bridge) {
    const source = settings.mic === 'glasses' ? AudioInputSource.Glasses : AudioInputSource.Phone
    micOn = await bridge.audioControl(true, source)
    ui.status.textContent = micOn ? 'live' : 'mic failed'
    if (!micOn) glasses?.setFooter('Could not open the microphone.\nCheck the app permissions.')
  } else {
    try {
      stopBrowserMic = await startBrowserMic(samples => onFrame(detector.push(samples)))
      micOn = true
      ui.start.hidden = true
    } catch (err) {
      ui.status.textContent = `mic blocked: ${err instanceof Error ? err.message : String(err)}`
      ui.start.hidden = false
    }
  }
}

async function stopMic() {
  if (bridge) await bridge.audioControl(false)
  stopBrowserMic?.()
  stopBrowserMic = null
  micOn = false
}

async function restartMic() {
  await stopMic()
  detector.reset()
  await startMic()
}

// ------------------------------------------------------------------ boot

syncControls()
refresh(true)

if (bridge && glasses) {
  const ok = await glasses.create()
  if (!ok) ui.status.textContent = 'glasses page failed'
  refresh(true)

  bridge.onEvenHubEvent(event => {
    const pcm = event.audioEvent?.audioPcm
    if (pcm && pcm.length) {
      onFrame(detector.pushPcm16(pcm))
      return
    }
    const input = parseInput(event)
    if (!input) return
    switch (input.kind) {
      case 'doubleTap':
        void bridge.shutDownPageContainer(1)
        break
      case 'tap':
        toggleHold()
        break
      case 'longPress':
        update({ rootSource: settings.rootSource === 'chord' ? 'key' : 'chord' })
        break
      case 'scroll':
        update({ scaleMode: cycleScale(settings.scaleMode, input.dir) })
        break
      case 'menu':
        if (input.id === MENU.nextScale) update({ scaleMode: cycleScale(settings.scaleMode, 1) })
        else if (input.id === MENU.prevScale) update({ scaleMode: cycleScale(settings.scaleMode, -1) })
        else if (input.id === MENU.hold) toggleHold()
        else if (input.id === MENU.rootSource) update({ rootSource: settings.rootSource === 'chord' ? 'key' : 'chord' })
        else if (input.id === MENU.frets) update({ fretWindow: cycleFretWindow(settings.fretWindow) })
        else if (input.id === MENU.mic) update({ mic: settings.mic === 'phone' ? 'glasses' : 'phone' })
        break
      case 'foreground':
        if (input.active && !micOn) void startMic()
        else if (!input.active && micOn) void stopMic()
        break
      case 'exit':
        void stopMic()
        break
    }
  })

  await startMic()
} else {
  // Plain browser: AudioContext needs a user gesture on most browsers.
  ui.status.textContent = 'browser mode'
  ui.start.hidden = false
  ui.start.onclick = () => void startMic()
}

window.addEventListener('beforeunload', () => void stopMic())
