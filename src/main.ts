import { AudioInputSource, waitForEvenAppBridge, type EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { ChordDetector, type DetectorState } from './music/detector'
import { ProgressionTracker } from './music/progression'
import { NoteListener, dominantPitchClass, pickTarget, type NoteTarget } from './music/noteTrainer'
import { INVERSION_NAMES, STRING_SETS, findTriadShapes, walkIndex, type StringSetId } from './music/triads'
import { NOTE_NAMES, chordName, noteNameIn, scaleName, type Chord, type ScaleMode } from './music/theory'
import { BOARD_H, PHONE_PALETTE, drawBoard, type BoardSpec, type FretWindow } from './glasses/fretboard'
import { GlassesDisplay, MENU, parseInput, type Layout } from './glasses/display'
import { startBrowserMic } from './audio/browserMic'
import {
  SCALE_CHOICES,
  WALK_SPEEDS,
  cycleFretWindow,
  cycleScale,
  cycleStringSet,
  deriveView,
  parseChord,
  parseSettings,
  scaleFor,
  songLine,
  type AppMode,
  type MicSource,
  type Settings,
} from './state'

const SETTINGS_KEY = 'guitarscales.settings'
const LEARN_SECONDS = 25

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
const tracker = new ProgressionTracker()
let detState: DetectorState = detector.state
let heldChord: Chord | null = null
/** Song mode: when the listening phase ends (ms), or null when not learning. */
let learnEndsAt: number | null = null
let learnFailed = false
/** Triads: walk position, and whether the walk is paused. */
let walkStep = 0
let walkPaused = false
let walkTimer: ReturnType<typeof setInterval> | null = null
/** Note trainer. */
let target: NoteTarget | null = null
let quizPhase: 'ask' | 'right' | 'revealed' = 'ask'
let heardWrong: string | null = null
/** The last answer, which may still be ringing: never reported as a wrong note. */
let lastAnswerPc: number | null = null
let quizArmedAt = 0
let quizTimer: ReturnType<typeof setTimeout> | null = null
const score = { right: 0, total: 0, streak: 0 }
const noteListener = new NoteListener(3)
const wrongListener = new NoteListener(6)

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const ui = {
  tabs: $('tabs'),
  chord: $('chord'),
  sub: $('sub'),
  action: $<HTMLButtonElement>('action'),
  start: $<HTMLButtonElement>('start'),
  song: $('song'),
  learn: $<HTMLButtonElement>('learn'),
  learnInfo: $('learnInfo'),
  board: $<HTMLCanvasElement>('board'),
  notes: $('notes'),
  next: $('next'),
  nextLabel: $('nextLabel'),
  board2: $<HTMLCanvasElement>('board2'),
  scalePicker: $('scalePicker'),
  mainScales: $('mainScales'),
  modeScales: $('modeScales'),
  autoHint: $('autoHint'),
  triadControls: $('triadControls'),
  notesControls: $('notesControls'),
  noteStrings: $('noteStrings'),
  naturalsOnly: $<HTMLInputElement>('naturalsOnly'),
  stringSets: $('stringSets'),
  practiceChord: $<HTMLSelectElement>('practiceChord'),
  walkSpeed: $<HTMLSelectElement>('walkSpeed'),
  fretWindow: $<HTMLSelectElement>('fretWindow'),
  mic: $<HTMLSelectElement>('mic'),
  help: $('help'),
}

// ---- build the pickers once

const modeTabs = new Map<AppMode, HTMLButtonElement>()
for (const [id, label] of [['scales', 'Scales'], ['song', 'Song'], ['triads', 'Triads'], ['notes', 'Notes']] as const) {
  const b = document.createElement('button')
  b.textContent = label
  b.onclick = () => setMode(id)
  ui.tabs.appendChild(b)
  modeTabs.set(id, b)
}

const scaleChips = new Map<ScaleMode, HTMLButtonElement>()
for (const choice of SCALE_CHOICES) {
  const b = document.createElement('button')
  b.textContent = choice.label
  b.onclick = () => update({ scaleMode: choice.id })
  ;(choice.group === 'main' ? ui.mainScales : ui.modeScales).appendChild(b)
  scaleChips.set(choice.id, b)
}

const setChips = new Map<StringSetId, HTMLButtonElement>()
for (const set of STRING_SETS) {
  const b = document.createElement('button')
  b.textContent = set.label.replace('Strings ', '')
  b.onclick = () => update({ stringSet: set.id })
  ui.stringSets.appendChild(b)
  setChips.set(set.id, b)
}

const noteStringChips = new Map<'all' | number, HTMLButtonElement>()
for (const v of ['all', 5, 4, 3, 2, 1, 0] as const) {
  const b = document.createElement('button')
  b.textContent = v === 'all' ? 'All' : String(6 - v)
  b.onclick = () => update({ noteString: v })
  ui.noteStrings.appendChild(b)
  noteStringChips.set(v, b)
}

ui.practiceChord.add(new Option('Follow the music', 'follow'))
for (const minor of [false, true]) {
  for (let pc = 0; pc < 12; pc++) {
    const name = noteNameIn(pc, pc) + (minor ? 'm' : '')
    const value = NOTE_NAMES[pc] + (minor ? 'm' : '')
    ui.practiceChord.add(new Option(name, value))
  }
}
for (const s of WALK_SPEEDS) ui.walkSpeed.add(new Option(s ? `Every ${s} s` : 'Off (tap to step)', String(s)))
if (!bridge) ui.mic.disabled = true

const HELP: Record<AppMode, string> = {
  scales: 'Glasses: scroll to change scale, tap to hold the chord, double-tap to exit.',
  song: 'Glasses: tap to start learning, then tap to hold. Scroll changes scale. Double-tap to exit.',
  triads: 'Glasses: scroll to change strings, tap to pause the walk (or step when it is off). Double-tap to exit.',
  notes: 'Play the marked note on your guitar. Tap to reveal it, scroll to skip. Double-tap to exit.',
}

function syncControls() {
  for (const [id, b] of modeTabs) b.setAttribute('aria-pressed', String(id === settings.mode))
  for (const [id, b] of scaleChips) b.setAttribute('aria-pressed', String(id === settings.scaleMode))
  for (const [id, b] of setChips) b.setAttribute('aria-pressed', String(id === settings.stringSet))
  ui.autoHint.hidden = settings.scaleMode !== 'auto'
  ui.scalePicker.hidden = settings.mode === 'triads' || settings.mode === 'notes'
  ui.triadControls.hidden = settings.mode !== 'triads'
  ui.notesControls.hidden = settings.mode !== 'notes'
  for (const [v, b] of noteStringChips) b.setAttribute('aria-pressed', String(v === settings.noteString))
  ui.naturalsOnly.checked = settings.naturalsOnly
  ui.song.hidden = settings.mode !== 'song'
  ui.practiceChord.value = settings.practiceChord
  ui.walkSpeed.value = String(settings.walkSeconds)
  ui.fretWindow.value = String(settings.fretWindow)
  ui.mic.value = settings.mic
  ui.help.textContent = HELP[settings.mode]
  if (settings.mode === 'notes') {
    ui.action.textContent = quizPhase === 'ask' ? 'Reveal' : 'Next'
    ui.action.setAttribute('aria-pressed', 'false')
  } else if (settings.mode === 'triads') {
    const walking = settings.walkSeconds > 0
    ui.action.textContent = walking ? (walkPaused ? 'Play' : 'Pause') : 'Next shape'
    ui.action.setAttribute('aria-pressed', String(walking && walkPaused))
  } else {
    ui.action.textContent = heldChord ? 'Holding' : 'Hold'
    ui.action.setAttribute('aria-pressed', String(!!heldChord))
  }
}

// ------------------------------------------------------------------ rendering

interface Screen {
  layout: Layout
  texts: Partial<Record<'chord' | 'scale' | 'notes' | 'now' | 'next', string>>
  boards: BoardSpec[]
  /** Phone. */
  chord: string
  sub: string
  notes: string
  nextLabel?: string
}

const currentChord = () => heldChord ?? detState.chord

function scaleBoard(chord: Chord | null): BoardSpec {
  const scale = scaleFor(chord, settings.scaleMode)
  return scale
    ? { kind: 'scale', root: scale.root, scale: deriveView(detState, chord, settings, false).scaleNotes, startFret: settings.fretWindow }
    : { kind: 'empty', startFret: settings.fretWindow }
}

function scalesScreen(): Screen {
  const v = deriveView(detState, currentChord(), settings, !!heldChord)
  return {
    layout: 'single',
    texts: { chord: v.chordText, scale: v.scaleText, notes: v.notesText },
    boards: [scaleBoard(v.chord)],
    chord: v.chord ? chordName(v.chord) : '...',
    sub: v.scaleText,
    notes: v.notesText,
  }
}

function songScreen(): Screen {
  const now = Date.now()
  if (learnEndsAt !== null) {
    const left = Math.max(0, Math.ceil((learnEndsAt - now) / 1000))
    const heard = tracker.chords.length
    const s = scalesScreen()
    const status = `Learning the song... ${left}s   (${heard} chord change${heard === 1 ? '' : 's'})`
    return { ...s, texts: { ...s.texts, notes: status }, notes: status }
  }
  if (!tracker.hasProgression) {
    const msg = learnFailed ? "Couldn't hear a progression. Try again." : `Listens for ${LEARN_SECONDS} s, then shows now + next.`
    return {
      layout: 'single',
      texts: { chord: '...', scale: 'Learn the song', notes: learnFailed ? 'Tap to try again' : 'Tap to start listening' },
      boards: [{ kind: 'empty', startFret: settings.fretWindow }],
      chord: '...',
      sub: 'Learn the song',
      notes: msg,
    }
  }
  const cur = currentChord()
  const next = tracker.predictNext(cur)
  const loop = tracker.loop().map(chordName).join('  ')
  return {
    layout: 'dual',
    texts: { now: songLine('NOW', cur, settings.scaleMode, !!heldChord), next: songLine('NEXT', next, settings.scaleMode) },
    boards: [scaleBoard(cur), scaleBoard(next)],
    chord: cur ? chordName(cur) : '...',
    sub: scaleFor(cur, settings.scaleMode) ? scaleName(scaleFor(cur, settings.scaleMode)!) : 'Listening...',
    notes: `Progression: ${loop}`,
    nextLabel: next ? `Next: ${chordName(next)}  ·  ${scaleName(scaleFor(next, settings.scaleMode)!)}` : 'Next: ?',
  }
}

function triadsScreen(): Screen {
  const chord = settings.practiceChord === 'follow' ? currentChord() : parseChord(settings.practiceChord)
  const set = STRING_SETS.find(s => s.id === settings.stringSet)!
  if (!chord) {
    return {
      layout: 'single',
      texts: { chord: '...', scale: set.label, notes: 'Play a chord, or pick one on your phone' },
      boards: [{ kind: 'empty', startFret: settings.fretWindow }],
      chord: '...',
      sub: set.label,
      notes: 'Play a chord, or pick a practice chord below.',
    }
  }
  const shapes = findTriadShapes(chord, set.id, settings.fretWindow, settings.fretWindow + 12)
  const active = walkIndex(walkStep, shapes.length)
  const shape = shapes[active]
  const notes = shape
    ? `${INVERSION_NAMES[shape.inversion]}    ${shape.notes.map(n => `${noteNameIn(n.pc, chord.root)}(${n.label})`).join(' ')}`
    : 'No shapes here, try another fret range'
  const label = `${chordName(chord)}${settings.practiceChord === 'follow' && heldChord ? '  HOLD' : ''}`
  return {
    layout: 'single',
    texts: { chord: label, scale: `Triads  ${set.label}`, notes },
    boards: [{ kind: 'triads', shapes, active, strings: set.strings, startFret: settings.fretWindow }],
    chord: chordName(chord),
    sub: `Triads on ${set.label.toLowerCase()}`,
    notes,
  }
}

function notesScreen(): Screen {
  if (!target) nextTarget(false)
  const t = target!
  const name = noteNameIn(t.pc, 0)
  const status = quizPhase === 'right' ? `Yes! ${name}` : quizPhase === 'revealed' ? `It's ${name}` : 'Play this note'
  const where = `String ${6 - t.string}, fret ${t.fret}`
  const hint = heardWrong && quizPhase === 'ask' ? `Heard ${heardWrong}, try again` : where
  const tally = `${score.right}/${score.total}${score.streak >= 3 ? `  streak ${score.streak}` : ''}`
  return {
    layout: 'single',
    texts: { chord: tally, scale: status, notes: hint },
    boards: [{ kind: 'quiz', string: t.string, fret: t.fret, answer: quizPhase === 'ask' ? null : name, startFret: settings.fretWindow }],
    chord: quizPhase === 'ask' ? '?' : name,
    sub: status,
    notes: `${hint}    ·    Score ${tally}`,
  }
}

let lastBoardsKey = ''
let lastLayout: Layout = 'single'

function render(force = false) {
  const screen =
    settings.mode === 'song' ? songScreen()
    : settings.mode === 'triads' ? triadsScreen()
    : settings.mode === 'notes' ? notesScreen()
    : scalesScreen()

  // Phone.
  ui.chord.textContent = screen.chord
  ui.sub.textContent = screen.sub
  ui.notes.textContent = screen.notes
  ui.next.hidden = screen.layout !== 'dual'
  if (screen.nextLabel) ui.nextLabel.textContent = screen.nextLabel
  const learning = learnEndsAt !== null
  ui.learn.textContent = learning ? 'Listening...' : tracker.hasProgression ? 'Learn again' : `Learn the song (${LEARN_SECONDS} s)`
  ui.learn.disabled = learning
  ui.learnInfo.textContent = learning ? 'Keep the music playing.' : tracker.hasProgression ? `Heard: ${tracker.loop().map(chordName).join('  ')}` : ''

  // Glasses: layout first, then pictures and text.
  if (screen.layout !== lastLayout) {
    lastLayout = screen.layout
    lastBoardsKey = ''
    void glasses?.setLayout(screen.layout)
  }
  const key = JSON.stringify(screen.boards)
  if (force || key !== lastBoardsKey) {
    lastBoardsKey = key
    drawBoard(ui.board.getContext('2d')!, screen.boards[0], PHONE_PALETTE, BOARD_H)
    if (screen.boards[1]) drawBoard(ui.board2.getContext('2d')!, screen.boards[1], PHONE_PALETTE, BOARD_H)
    glasses?.showBoards(screen.boards)
  }
  for (const [slot, text] of Object.entries(screen.texts)) glasses?.setText(slot as never, text)
}

// ------------------------------------------------------------------ actions

function nextTarget(draw = true) {
  if (quizTimer) clearTimeout(quizTimer)
  quizTimer = null
  target = pickTarget(
    {
      strings: settings.noteString === 'all' ? [0, 1, 2, 3, 4, 5] : [settings.noteString],
      minFret: settings.fretWindow,
      maxFret: settings.fretWindow + 12,
      naturalsOnly: settings.naturalsOnly,
    },
    target,
  )
  quizPhase = 'ask'
  heardWrong = null
  noteListener.reset()
  wrongListener.reset()
  // The last note may still be ringing; give it a moment before listening.
  quizArmedAt = Date.now() + 700
  if (draw) {
    syncControls()
    render()
  }
}

function finishQuestion(correct: boolean) {
  score.total++
  if (correct) { score.right++; score.streak++ } else score.streak = 0
  quizPhase = correct ? 'right' : 'revealed'
  lastAnswerPc = target?.pc ?? null
  syncControls()
  render()
  quizTimer = setTimeout(() => nextTarget(), correct ? 1500 : 2500)
}

function listenForNote(s: DetectorState) {
  if (quizPhase !== 'ask' || !target || Date.now() < quizArmedAt) return
  const pc = s.silent || s.quiet ? null : dominantPitchClass(s.chroma)
  if (noteListener.push(pc) === target.pc) return finishQuestion(true)
  const wrong = wrongListener.push(pc)
  if (wrong !== null && wrong !== target.pc && wrong !== lastAnswerPc) {
    const name = noteNameIn(wrong, 0)
    if (name !== heardWrong) {
      heardWrong = name
      render()
    }
  }
}

function update(patch: Partial<Settings>) {
  const micChanged = patch.mic !== undefined && patch.mic !== settings.mic
  const newQuiz = ['noteString', 'naturalsOnly', 'fretWindow'].some(k => k in patch) || (patch.mode === 'notes' && settings.mode !== 'notes')
  settings = { ...settings, ...patch }
  if (newQuiz && settings.mode === 'notes') nextTarget(false)
  saveSettings()
  restartWalk()
  syncControls()
  render(true)
  if (micChanged) void restartMic()
}

function setMode(mode: AppMode) {
  if (mode === settings.mode) return
  heldChord = null
  if (mode !== 'song') learnEndsAt = null
  update({ mode })
}

function startLearning() {
  tracker.reset()
  heldChord = null
  learnFailed = false
  learnEndsAt = Date.now() + LEARN_SECONDS * 1000
  syncControls()
  render(true)
}

function toggleHold() {
  heldChord = heldChord ? null : detState.chord
  syncControls()
  render(true)
}

/** The main tap, from the phone button or the glasses. */
function primaryAction() {
  if (settings.mode === 'notes') {
    if (quizPhase === 'ask') finishQuestion(false)
    else nextTarget()
  } else if (settings.mode === 'triads') {
    if (settings.walkSeconds > 0) walkPaused = !walkPaused
    else walkStep++
    syncControls()
    render(true)
  } else if (settings.mode === 'song' && !tracker.hasProgression && learnEndsAt === null) {
    startLearning()
  } else {
    toggleHold()
  }
}

/** Scroll on the glasses / menu next & previous. */
function step(dir: 1 | -1) {
  if (settings.mode === 'notes') nextTarget()
  else if (settings.mode === 'triads') update({ stringSet: cycleStringSet(settings.stringSet, dir) })
  else update({ scaleMode: cycleScale(settings.scaleMode, dir) })
}

function restartWalk() {
  if (walkTimer) clearInterval(walkTimer)
  walkTimer = null
  if (settings.mode !== 'triads' || settings.walkSeconds <= 0) return
  walkTimer = setInterval(() => {
    if (walkPaused) return
    walkStep++
    render()
  }, settings.walkSeconds * 1000)
}

ui.action.onclick = primaryAction
ui.learn.onclick = startLearning
ui.practiceChord.onchange = () => update({ practiceChord: ui.practiceChord.value })
ui.naturalsOnly.onchange = () => update({ naturalsOnly: ui.naturalsOnly.checked })
ui.walkSpeed.onchange = () => update({ walkSeconds: Number(ui.walkSpeed.value) })
ui.fretWindow.onchange = () => update({ fretWindow: Number(ui.fretWindow.value) as FretWindow })
ui.mic.onchange = () => update({ mic: ui.mic.value as MicSource })

// ------------------------------------------------------------------ audio

let lastSecond = -1

function onFrame(s: DetectorState) {
  detState = s
  const now = Date.now()
  if (settings.mode === 'notes') listenForNote(s)
  if (settings.mode === 'song') {
    tracker.observe(s.chord, now)
    if (learnEndsAt !== null && now >= learnEndsAt) {
      learnEndsAt = null
      learnFailed = !tracker.hasProgression
      syncControls()
    }
  }
  // The countdown changes once a second even if nothing else does.
  const sec = Math.floor(now / 1000)
  render(sec !== lastSecond && learnEndsAt !== null)
  lastSecond = sec
}

let stopBrowserMic: (() => void) | null = null
let micOn = false

async function startMic() {
  if (bridge) {
    const source = settings.mic === 'glasses' ? AudioInputSource.Glasses : AudioInputSource.Phone
    micOn = await bridge.audioControl(true, source)
    if (!micOn) {
      ui.sub.textContent = 'Microphone is off. Check the app permissions.'
      glasses?.setText('scale', 'Mic not available')
    }
  } else {
    try {
      stopBrowserMic = await startBrowserMic(samples => onFrame(detector.push(samples)))
      micOn = true
      ui.start.hidden = true
    } catch (err) {
      ui.sub.textContent = `Microphone blocked: ${err instanceof Error ? err.message : String(err)}`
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
restartWalk()
render(true)

if (bridge && glasses) {
  await glasses.create()
  lastLayout = 'single'
  render(true) // draws the neck right away so the glasses aren't blank while listening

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
        primaryAction()
        break
      case 'scroll':
        step(input.dir)
        break
      case 'menu':
        if (input.id === MENU.nextScale) step(1)
        else if (input.id === MENU.prevScale) step(-1)
        else if (input.id === MENU.hold) primaryAction()
        else if (input.id === MENU.modeScales) setMode('scales')
        else if (input.id === MENU.modeSong) { setMode('song'); if (!tracker.hasProgression) startLearning() }
        else if (input.id === MENU.modeTriads) setMode('triads')
        else if (input.id === MENU.modeNotes) setMode('notes')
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
  // Plain browser: audio needs a tap first on most browsers.
  ui.start.hidden = false
  ui.start.onclick = () => void startMic()
}

window.addEventListener('beforeunload', () => void stopMic())
