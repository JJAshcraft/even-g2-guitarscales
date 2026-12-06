import { AudioInputSource, waitForEvenAppBridge, type EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { ChordDetector, type DetectorState } from './music/detector'
import { ProgressionTracker } from './music/progression'
import { KeyTracker } from './music/keyTracker'
import { NoteListener, dominantPitchClass, pickTarget, type NoteTarget } from './music/noteTrainer'
import { INVERSION_NAMES, STRING_SETS, findTriadShapes, walkIndex, type StringSetId } from './music/triads'
import { NOTE_NAMES, chordName, isMinorish, noteNameIn, resolveScale, scaleName, scaleNotes, type Chord, type Scale, type ScaleMode } from './music/theory'
import {
  PROGRESSIONS,
  SONG_PROGRESSION,
  VL_DRILLS,
  describeMoves,
  planVoicings,
  presetIn,
  topVoice,
} from './music/voiceLeading'
import { Drone, type DroneVoice } from './audio/drone'
import { CIRCLE_SCALES, CIRCLE_TIMES, circleKey, circleRoot, type CircleDir } from './music/circle'
import { BOARD_H, PHONE_PALETTE, drawBoard, type BoardSpec, type FretWindow } from './glasses/fretboard'
import { GlassesDisplay, MENU, parseInput, type Layout } from './glasses/display'
import { startBrowserMic } from './audio/browserMic'
import {
  ANCHOR_FRETS,
  SCALE_CHOICES,
  cycleDrill,
  WALK_SPEEDS,
  cycleFretWindow,
  cycleScale,
  cycleStringSet,
  keyLockValue,
  keyName,
  parseKeyLock,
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
/** Scales mode: listens 6 s for the key, then only moves on a real key change. */
const keyTracker = new KeyTracker()
let detState: DetectorState = detector.state
let heldChord: Chord | null = null
/** Song mode: when the listening phase ends (ms), or null when not learning. */
let learnEndsAt: number | null = null
let learnFailed = false
/** Triads: walk position, and whether the walk is paused. */
let walkStep = 0
let walkPaused = false
let walkTimer: ReturnType<typeof setTimeout> | null = null
/** Note trainer. */
let target: NoteTarget | null = null
let quizPhase: 'ask' | 'right' | 'revealed' = 'ask'
let heardWrong: string | null = null
/** The last answer, which may still be ringing: never reported as a wrong note. */
let lastAnswerPc: number | null = null
let quizArmedAt = 0
let quizTimer: ReturnType<typeof setTimeout> | null = null
const score = { right: 0, total: 0, streak: 0 }
/** Circle mode: how many moves round the circle, paused, and when the next move is due. */
let cofStep = 0
let cofPaused = false
let walkDueAt: number | null = null
const noteListener = new NoteListener(3)
const wrongListener = new NoteListener(6)
/** Voice leading: position in the progression, chord following, melody drill. */
let vlIndex = 0
let vlFollowName: string | null = null
let vlFollowedAt = 0
let vlTargetPc: number | null = null
let vlFlash: string | null = null
let vlHeardWrong: string | null = null
let vlArmedAt = 0
const vlScore = { right: 0, total: 0, streak: 0 }
/** Drone. Auto pitch only changes after the new note has held for a while. */
const drone = new Drone()
let droneAutoPc: number | null = null
let droneCandidate: number | null = null
let droneCandidateSince = 0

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
  voiceControls: $('voiceControls'),
  vlDrills: $('vlDrills'),
  vlHint: $('vlHint'),
  vlProgression: $<HTMLSelectElement>('vlProgression'),
  anchorFret: $<HTMLSelectElement>('anchorFret'),
  vlKey: $<HTMLSelectElement>('vlKey'),
  vlKeyLabel: $('vlKeyLabel'),
  anchorLabel: $('anchorLabel'),
  practiceChordLabel: $('practiceChordLabel'),
  walkLabel: $('walkLabel'),
  droneOn: $<HTMLInputElement>('droneOn'),
  droneVoice: $<HTMLSelectElement>('droneVoice'),
  droneNote: $<HTMLSelectElement>('droneNote'),
  droneFifth: $<HTMLInputElement>('droneFifth'),
  droneVolume: $<HTMLInputElement>('droneVolume'),
  droneHint: $('droneHint'),
  keyControls: $('keyControls'),
  keyLock: $<HTMLSelectElement>('keyLock'),
  relisten: $<HTMLButtonElement>('relisten'),
  keyStatus: $('keyStatus'),
  circleControls: $('circleControls'),
  cofDirs: $('cofDirs'),
  cofScale: $<HTMLSelectElement>('cofScale'),
  cofStart: $<HTMLSelectElement>('cofStart'),
  cofSeconds: $<HTMLSelectElement>('cofSeconds'),
  cofRestart: $<HTMLButtonElement>('cofRestart'),
}

// ---- build the pickers once

const modeTabs = new Map<AppMode, HTMLButtonElement>()
for (const [id, label] of [['scales', 'Scales'], ['song', 'Song'], ['triads', 'Triads'], ['voice', 'Voice'], ['circle', 'Circle'], ['notes', 'Notes']] as const) {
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
const drillChips = new Map<string, HTMLButtonElement>()
for (const d of VL_DRILLS) {
  const b = document.createElement('button')
  b.textContent = d.label
  b.onclick = () => update({ vlDrill: d.id })
  ui.vlDrills.appendChild(b)
  drillChips.set(d.id, b)
}
ui.vlProgression.add(new Option('From the song (learn it first)', SONG_PROGRESSION))
for (const p of PROGRESSIONS) ui.vlProgression.add(new Option(p.label, p.id))
ui.vlKey.add(new Option('As written', 'orig'))
for (let pc = 0; pc < 12; pc++) ui.vlKey.add(new Option(noteNameIn(pc, pc), String(pc)))
for (const f of ANCHOR_FRETS) ui.anchorFret.add(new Option(String(f), String(f)))
const dirChips = new Map<CircleDir, HTMLButtonElement>()
for (const [id, label] of [['fifths', 'Up in 5ths (C G D)'], ['fourths', 'Up in 4ths (C F Bb)']] as const) {
  const b = document.createElement('button')
  b.textContent = label
  b.onclick = () => update({ cofDir: id })
  ui.cofDirs.appendChild(b)
  dirChips.set(id, b)
}
for (const s of CIRCLE_SCALES) ui.cofScale.add(new Option(s.label, s.id))
for (const pc of [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5]) ui.cofStart.add(new Option(circleKey(pc, 'ionian').rootName, String(pc)))
for (const t of CIRCLE_TIMES) ui.cofSeconds.add(new Option(t ? `${t} s` : 'Off (scroll to move)', String(t)))

ui.keyLock.add(new Option('Listen (auto)', 'auto'))
for (const minor of [false, true]) {
  for (let pc = 0; pc < 12; pc++) ui.keyLock.add(new Option(`Lock: ${keyName({ root: pc, minor })}`, keyLockValue({ root: pc, minor })))
}
ui.droneNote.add(new Option('Auto (the key)', 'auto'))
for (let pc = 0; pc < 12; pc++) ui.droneNote.add(new Option(noteNameIn(pc, pc), String(pc)))

const VL_HINTS: Record<string, string> = {
  nearest: 'Filled dots: play now. Rings: where each finger goes for the next chord. A ring around a dot means that note stays.',
  spot: 'Play every chord without leaving the dotted box. The app picks the inversion that keeps you there.',
  guide: 'Just the 3rd and 7th of each chord, on two strings. Watch them step by a fret or stay put.',
  melody: 'Play the top note of each chord, in order. The mic checks it and moves on.',
}

for (const s of WALK_SPEEDS) ui.walkSpeed.add(new Option(s ? `Every ${s} s` : 'Off (tap to step)', String(s)))
if (!bridge) ui.mic.disabled = true

const HELP: Record<AppMode, string> = {
  scales: 'Glasses: tap to lock or unlock the key, scroll to change scale, double-tap to exit. The menu can listen for the key again.',
  song: 'Glasses: tap to start learning, then tap to hold. Scroll changes scale. Double-tap to exit.',
  triads: 'Glasses: scroll to change strings, tap to pause the walk (or step when it is off). Double-tap to exit.',
  notes: 'Play the marked note on your guitar. Tap to reveal it, scroll to skip. Double-tap to exit.',
  circle: 'Glasses: tap to pause, scroll to move round the circle by hand. Double-tap to exit.',
  voice: 'Glasses: tap for the next chord, scroll to change the drill. It also follows the music. Double-tap to exit.',
}

function syncControls() {
  for (const [id, b] of modeTabs) b.setAttribute('aria-pressed', String(id === settings.mode))
  for (const [id, b] of scaleChips) b.setAttribute('aria-pressed', String(id === settings.scaleMode))
  for (const [id, b] of setChips) b.setAttribute('aria-pressed', String(id === settings.stringSet))
  ui.autoHint.hidden = settings.scaleMode !== 'auto'
  ui.autoHint.textContent = settings.mode === 'scales' ? 'Auto plays the major or minor scale of the key.' : 'Auto picks the scale that fits each chord.'
  ui.keyControls.hidden = settings.mode !== 'scales'
  ui.keyLock.value = settings.keyLock
  ui.keyStatus.textContent = keyStatusText()
  const voice = settings.mode === 'voice'
  ui.scalePicker.hidden = settings.mode === 'triads' || settings.mode === 'notes' || voice || settings.mode === 'circle'
  ui.triadControls.hidden = settings.mode !== 'triads' && !voice
  ui.practiceChordLabel.hidden = voice
  ui.walkLabel.textContent = voice ? 'Next chord (when no music)' : 'Walk up and down'
  ui.voiceControls.hidden = !voice
  ui.circleControls.hidden = settings.mode !== 'circle'
  for (const [id, b] of dirChips) b.setAttribute('aria-pressed', String(id === settings.cofDir))
  ui.cofScale.value = settings.cofScale
  ui.cofStart.value = String(settings.cofStart)
  ui.cofSeconds.value = String(settings.cofSeconds)
  for (const [id, b] of drillChips) b.setAttribute('aria-pressed', String(id === settings.vlDrill))
  ui.vlHint.textContent = VL_HINTS[settings.vlDrill]
  // Show each preset in the chosen key.
  for (const opt of ui.vlProgression.options) {
    const p = presetIn(opt.value, settings.vlKey)
    if (p) opt.text = p.label
  }
  ui.vlProgression.value = settings.vlProgression
  ui.vlKey.value = String(settings.vlKey)
  ui.vlKeyLabel.hidden = settings.vlProgression === SONG_PROGRESSION
  ui.anchorFret.value = String(settings.anchorFret)
  ui.anchorLabel.textContent = settings.vlDrill === 'spot' ? 'Stay around fret' : 'Start near fret'
  ui.droneOn.checked = settings.droneOn
  ui.droneVoice.value = settings.droneVoice
  ui.droneNote.value = String(settings.droneNote)
  ui.droneFifth.checked = settings.droneFifth
  ui.droneVolume.value = String(Math.round(settings.droneVolume * 100))
  ui.notesControls.hidden = settings.mode !== 'notes'
  for (const [v, b] of noteStringChips) b.setAttribute('aria-pressed', String(v === settings.noteString))
  ui.naturalsOnly.checked = settings.naturalsOnly
  ui.song.hidden = !(settings.mode === 'song' || (voice && settings.vlProgression === SONG_PROGRESSION))
  ui.practiceChord.value = settings.practiceChord
  ui.walkSpeed.value = String(settings.walkSeconds)
  ui.fretWindow.value = String(settings.fretWindow)
  ui.mic.value = settings.mic
  ui.help.textContent = HELP[settings.mode]
  if (settings.mode === 'notes') {
    ui.action.textContent = quizPhase === 'ask' ? 'Reveal' : 'Next'
    ui.action.setAttribute('aria-pressed', 'false')
  } else if (settings.mode === 'circle') {
    const timed = settings.cofSeconds > 0
    ui.action.textContent = timed ? (cofPaused ? 'Play' : 'Pause') : 'Next key'
    ui.action.setAttribute('aria-pressed', String(timed && cofPaused))
  } else if (voice) {
    ui.action.textContent = settings.vlDrill === 'melody' ? 'Skip' : 'Next chord'
    ui.action.setAttribute('aria-pressed', 'false')
  } else if (settings.mode === 'triads') {
    const walking = settings.walkSeconds > 0
    ui.action.textContent = walking ? (walkPaused ? 'Play' : 'Pause') : 'Next shape'
    ui.action.setAttribute('aria-pressed', String(walking && walkPaused))
  } else {
    const locked = settings.mode === 'scales' && settings.keyLock !== 'auto'
    const scalesMode = settings.mode === 'scales'
    ui.action.textContent = scalesMode ? (locked ? 'Key locked' : 'Lock key') : heldChord ? 'Holding' : 'Hold'
    ui.action.setAttribute('aria-pressed', String(scalesMode ? locked : !!heldChord))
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

/** Scales mode: the scale comes from the key, not from each chord. */
function keyScale(): Scale | null {
  const k = keyTracker.key
  return k ? { root: k.root, id: resolveScale(settings.scaleMode, k.minor ? 'min' : 'maj') } : null
}

function keyStatusText(): string {
  const k = keyTracker.key
  if (settings.keyLock !== 'auto' && k) return `Locked to ${keyName(k)}. Pick "Listen (auto)" to follow the music again.`
  if (keyTracker.phase === 'listening') return `Listening for the key... ${keyTracker.secondsLeft(Date.now())} s`
  if (k) return `Heard ${keyName(k)}. It only changes if the song really changes key.`
  return 'Play some music and it will find the key.'
}

function scalesScreen(): Screen {
  const chord = detState.chord
  const chordText = chord ? chordName(chord) : '...'
  const scale = keyScale()
  if (!scale) {
    const left = keyTracker.secondsLeft(Date.now())
    const status = keyTracker.phase !== 'listening' ? 'Play some music' : left > 0 ? `Listening... ${left}s` : 'Still listening...'
    return {
      layout: 'single',
      texts: { chord: chordText, scale: status, notes: 'Finding the key' },
      boards: [{ kind: 'empty', startFret: settings.fretWindow }],
      chord: chordText,
      sub: status,
      notes: 'Finding the key...',
    }
  }
  const locked = settings.keyLock !== 'auto'
  const title = `${scaleName(scale)}${locked ? '  LOCKED' : ''}`
  const notes = scaleNotes(scale).map(pc => noteNameIn(pc, scale.root)).join('   ')
  return {
    layout: 'single',
    texts: { chord: chordText, scale: title, notes },
    boards: [{ kind: 'scale', root: scale.root, scale: scaleNotes(scale), startFret: settings.fretWindow }],
    chord: chordText,
    sub: title,
    notes,
  }
}

/** Lock to the key we have, or unlock and follow the music again. */
function toggleKeyLock() {
  if (settings.keyLock !== 'auto') { update({ keyLock: 'auto' }); return }
  if (keyTracker.key) update({ keyLock: keyLockValue(keyTracker.key) })
}

function relisten() {
  keyTracker.start(Date.now())
  if (settings.keyLock !== 'auto') update({ keyLock: 'auto' })
  else { syncControls(); render(true) }
}

/** Apply the key setting: a locked key, or listen if we don't have one yet. */
function applyKeyLock() {
  const locked = parseKeyLock(settings.keyLock)
  if (locked) keyTracker.lock(locked)
  else if (keyTracker.phase === 'idle') keyTracker.start(Date.now())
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
  const avg = (i: number) => shapes[i].notes.reduce((n, x) => n + x.fret, 0) / 3
  const name = chordName(chord)
  if (name !== triadChordName && shapes.length) {
    // New chord: carry on from the shape nearest to where the hand already is.
    if (triadChordName !== null && triadPos !== null) {
      let k = 0
      for (let i = 1; i < shapes.length; i++) if (Math.abs(avg(i) - triadPos) < Math.abs(avg(k) - triadPos)) k = i
      walkStep = k
    }
    triadChordName = name
  }
  const active = walkIndex(walkStep, shapes.length)
  if (shapes[active]) triadPos = avg(active)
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

function vlChords(): Chord[] {
  if (settings.vlProgression === SONG_PROGRESSION) return tracker.hasProgression ? tracker.loop() : []
  return presetIn(settings.vlProgression, settings.vlKey)?.chords ?? []
}

const vlAnchor = () => Math.min(Math.max(settings.anchorFret, settings.fretWindow + 2), settings.fretWindow + 10)

function circleScreen(): Screen {
  const cur = circleKey(circleRoot(settings.cofStart, cofStep, settings.cofDir), settings.cofScale)
  const nxt = circleKey(circleRoot(settings.cofStart, cofStep + 1, settings.cofDir), settings.cofScale)
  const left = walkDueAt !== null ? Math.max(0, Math.ceil((walkDueAt - Date.now()) / 1000)) : null
  const clock = settings.cofSeconds === 0 ? '' : cofPaused ? 'PAUSED' : left !== null ? `${left}s` : ''
  const sig = (k: typeof cur) => (k.signature ? `  ${k.signature}` : '')
  const interval = settings.cofDir === 'fifths' ? '5th up' : '4th up'
  const board = (k: typeof cur): BoardSpec => ({
    kind: 'scale', root: k.root, scale: scaleNotes({ root: k.root, id: k.id }), startFret: settings.fretWindow, rootName: k.rootName,
  })
  return {
    layout: 'dual',
    texts: { now: `NOW   ${cur.name}${sig(cur)}      ${clock}`, next: `NEXT   ${nxt.name}${sig(nxt)}    (${interval})` },
    boards: [board(cur), board(nxt)],
    chord: cur.rootName,
    sub: `${cur.name}${cur.signature ? ` · ${cur.signature}` : ''}${clock ? ` · ${clock}` : ''}`,
    notes: cur.notes.join('   '),
    nextLabel: `Next: ${nxt.name}${nxt.signature ? ` · ${nxt.signature}` : ''}  (${interval})  ·  ${nxt.notes.join(' ')}`,
  }
}

function voiceScreen(): Screen {
  const chords = vlChords()
  const drill = VL_DRILLS.find(d => d.id === settings.vlDrill)!
  vlTargetPc = null
  if (!chords.length) {
    const learning = learnEndsAt !== null
    const left = learning ? Math.max(0, Math.ceil((learnEndsAt! - Date.now()) / 1000)) : 0
    const msg = learning ? `Learning the song... ${left}s` : 'Tap to learn the song, or pick a progression'
    return {
      layout: 'single',
      texts: { chord: '...', scale: drill.title, notes: msg },
      boards: [{ kind: 'empty', startFret: settings.fretWindow }],
      chord: '...',
      sub: drill.title,
      notes: learning ? msg : 'Learn the song first, or pick a progression below.',
    }
  }
  const set = STRING_SETS.find(s => s.id === settings.stringSet)!
  const n = chords.length
  const i = ((vlIndex % n) + n) % n
  const j = (i + 1) % n
  const anchor = vlAnchor()
  const plan = planVoicings(chords, {
    drill: drill.id, strings: set.strings, minFret: settings.fretWindow, maxFret: settings.fretWindow + 12, anchor,
  })
  const cur = chords[i]
  const nx = chords[j]
  const spell = presetIn(settings.vlProgression, settings.vlKey)?.name ?? chordName
  const now = plan[i]
  const next = plan[j]
  const title = drill.id === 'spot' ? `Stay around fret ${anchor}` : drill.title
  const strings = drill.id === 'guide' ? set.strings.slice(0, 2) : set.strings
  let notes: string
  let focus: number | null = null
  let nextShown = next
  if (!now) {
    notes = 'No voicing in these frets. Try other strings or frets.'
  } else if (drill.id === 'melody') {
    const top = topVoice(now)
    focus = top.string
    vlTargetPc = top.pc
    nextShown = next ? [topVoice(next)] : null
    const tally = `${vlScore.right}/${vlScore.total}${vlScore.streak >= 3 ? `  streak ${vlScore.streak}` : ''}`
    notes = vlFlash ?? (vlHeardWrong ? `Heard ${vlHeardWrong}, try again` : `Play the top note: ${noteNameIn(top.pc, cur.root)}     ${tally}`)
  } else {
    notes = next ? describeMoves(now, next, cur.root, nx.root, presetIn(settings.vlProgression, settings.vlKey)?.note) : ''
  }
  return {
    layout: 'single',
    texts: { chord: `${spell(cur)} > ${spell(nx)}`, scale: title, notes },
    boards: [{
      kind: 'voicing', now: now ?? [], next: nextShown, strings, startFret: settings.fretWindow,
      zone: drill.id === 'spot' ? [anchor - 2, anchor + 2] : null, focus,
    }],
    chord: spell(cur),
    sub: `${title}  ·  next ${spell(nx)}`,
    notes: `${notes}    ·    ${chords.map(spell).join('  ')}`,
  }
}

/** Follow the progression when the music plays one of its chords. */
function followProgression(chord: Chord | null) {
  if (!chord) return
  const name = chordName(chord)
  if (name === vlFollowName) { vlFollowedAt = Date.now(); return }
  const chords = vlChords()
  const n = chords.length
  if (!n) return
  const same = (c: Chord) => c.root === chord.root && isMinorish(c.quality) === isMinorish(chord.quality)
  for (let k = 0; k < n; k++) {
    if (same(chords[(((vlIndex + k) % n) + n) % n])) {
      vlIndex += k
      vlFollowName = name
      vlFollowedAt = Date.now()
      return
    }
  }
}

function listenForTopNote(s: DetectorState) {
  if (vlTargetPc === null || Date.now() < vlArmedAt) return
  const pc = s.silent || s.quiet ? null : dominantPitchClass(s.chroma)
  if (noteListener.push(pc) === vlTargetPc) {
    vlScore.right++; vlScore.total++; vlScore.streak++
    vlFlash = `Yes! ${noteNameIn(vlTargetPc, 0)}`
    lastAnswerPc = vlTargetPc
    vlIndex++
    vlHeardWrong = null
    vlArmedAt = Date.now() + 600
    noteListener.reset()
    wrongListener.reset()
    setTimeout(() => { vlFlash = null; render() }, 1200)
    render()
    return
  }
  const wrong = wrongListener.push(pc)
  if (wrong !== null && wrong !== vlTargetPc && wrong !== lastAnswerPc) {
    const name = noteNameIn(wrong, 0)
    if (name !== vlHeardWrong) { vlHeardWrong = name; render() }
  }
}

// ------------------------------------------------------------------ drone

function droneTarget(): number | null {
  if (!settings.droneOn) return null
  // Circle mode: the drone moves with every key, whatever note is picked.
  if (settings.mode === 'circle') return circleRoot(settings.cofStart, cofStep, settings.cofDir)
  if (settings.droneNote !== 'auto') return settings.droneNote
  if (settings.mode === 'voice' && settings.vlProgression !== SONG_PROGRESSION) {
    return presetIn(settings.vlProgression, settings.vlKey)?.key ?? null
  }
  if (settings.mode === 'triads' && settings.practiceChord !== 'follow') return parseChord(settings.practiceChord)?.root ?? null
  if (settings.mode === 'notes') return droneAutoPc ?? 9
  return keyTracker.key?.root ?? detState.key?.root ?? currentChord()?.root ?? null
}

function syncDrone() {
  let pc = droneTarget()
  // Following the music: don't jump on every wobble of the key estimate.
  if (settings.droneOn && settings.droneNote === 'auto' && settings.mode !== 'circle' && pc !== null && pc !== droneAutoPc) {
    const now = Date.now()
    if (pc !== droneCandidate) { droneCandidate = pc; droneCandidateSince = now }
    if (droneAutoPc !== null && now - droneCandidateSince < 3000) pc = droneAutoPc
  }
  if (settings.droneNote === 'auto' && settings.mode !== 'circle' && pc !== null) droneAutoPc = pc
  if (pc === null && settings.droneOn) pc = droneAutoPc
  drone.set({ pc, fifth: settings.droneFifth, volume: settings.droneVolume, voice: settings.droneVoice })
}

let lastBoardsKey = ''
let lastLayout: Layout = 'single'
/** Resolves once the latest boards are fully on the glasses. */
let boardsShown: Promise<void> = Promise.resolve()

function render(force = false) {
  const screen =
    settings.mode === 'song' ? songScreen()
    : settings.mode === 'triads' ? triadsScreen()
    : settings.mode === 'notes' ? notesScreen()
    : settings.mode === 'voice' ? voiceScreen()
    : settings.mode === 'circle' ? circleScreen()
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
    if (glasses) boardsShown = glasses.showBoards(screen.boards)
  }
  for (const [slot, text] of Object.entries(screen.texts)) glasses?.setText(slot as never, text)
  syncDrone()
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
  if (('vlProgression' in patch && patch.vlProgression !== settings.vlProgression) || ('vlKey' in patch && patch.vlKey !== settings.vlKey)) { vlIndex = 0; vlFollowName = null }
  if ('vlDrill' in patch) { vlHeardWrong = null; vlFlash = null; noteListener.reset(); wrongListener.reset() }
  const newQuiz = ['noteString', 'naturalsOnly', 'fretWindow'].some(k => k in patch) || (patch.mode === 'notes' && settings.mode !== 'notes')
  settings = { ...settings, ...patch }
  if ('keyLock' in patch) applyKeyLock()
  if (['cofScale', 'cofStart', 'cofDir'].some(k => k in patch) || (patch.mode === 'circle' && settings.mode !== 'circle')) { cofStep = 0; cofPaused = false }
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
  if (mode !== 'song' && mode !== 'voice') learnEndsAt = null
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
  } else if (settings.mode === 'voice') {
    if (settings.vlDrill === 'melody' && vlTargetPc !== null) { vlScore.total++; vlScore.streak = 0 }
    if (settings.vlProgression === SONG_PROGRESSION && !tracker.hasProgression) {
      if (learnEndsAt === null) startLearning()
      return
    }
    vlIndex++
    vlHeardWrong = null
    vlArmedAt = Date.now() + 500
    render(true)
  } else if (settings.mode === 'triads') {
    if (settings.walkSeconds > 0) walkPaused = !walkPaused
    else walkStep++
    syncControls()
    render(true)
  } else if (settings.mode === 'circle') {
    if (settings.cofSeconds > 0) cofPaused = !cofPaused
    else cofStep++
    syncControls()
    render(true)
  } else if (settings.mode === 'scales') {
    toggleKeyLock()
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
  else if (settings.mode === 'voice') update({ vlDrill: cycleDrill(settings.vlDrill, dir) })
  else if (settings.mode === 'circle') { cofStep += dir; restartWalk(); render(true) }
  else update({ scaleMode: cycleScale(settings.scaleMode, dir) })
}

let walkGen = 0
/** Triads: the chord being walked, and where on the neck the current shape sits. */
let triadChordName: string | null = null
let triadPos: number | null = null

/**
 * Triads walk: the next shape comes `walkSeconds` after the current one is
 * fully on the glasses. Images can take a second or two over Bluetooth, so
 * a plain interval would outrun the display and skip or tear shapes.
 */
function scheduleWalk(gen: number, tick: () => void) {
  // Read boardsShown a moment later, after any render() in the same call has replaced it.
  void Promise.resolve().then(() => boardsShown).then(() => {
    if (gen !== walkGen) return
    const secs = settings.mode === 'circle' ? settings.cofSeconds : settings.walkSeconds
    walkDueAt = Date.now() + secs * 1000
    walkTimer = setTimeout(() => {
      if (gen !== walkGen) return
      walkDueAt = null // no countdown while the next picture is on its way
      tick()
      scheduleWalk(gen, tick)
    }, secs * 1000)
  })
}

function restartWalk() {
  if (walkTimer) clearTimeout(walkTimer)
  walkTimer = null
  walkDueAt = null
  const gen = ++walkGen
  if (settings.mode === 'circle') {
    if (settings.cofSeconds <= 0) return
    // The countdown starts once both necks are on the glasses.
    scheduleWalk(gen, () => {
      if (cofPaused) return
      cofStep++
      render()
    })
    return
  }
  if (settings.mode === 'voice' && settings.vlDrill !== 'melody' && settings.walkSeconds > 0) {
    // Step through the progression on a timer, unless the music is driving it.
    scheduleWalk(gen, () => {
      if (Date.now() - vlFollowedAt < 4000) return
      vlIndex++
      render()
    })
    return
  }
  if (settings.mode !== 'triads' || settings.walkSeconds <= 0) return
  scheduleWalk(gen, () => {
    if (walkPaused) return
    walkStep++
    render()
  })
}

ui.action.onclick = primaryAction
ui.learn.onclick = startLearning
ui.practiceChord.onchange = () => update({ practiceChord: ui.practiceChord.value })
ui.naturalsOnly.onchange = () => update({ naturalsOnly: ui.naturalsOnly.checked })
ui.walkSpeed.onchange = () => update({ walkSeconds: Number(ui.walkSpeed.value) })
ui.fretWindow.onchange = () => update({ fretWindow: Number(ui.fretWindow.value) as FretWindow })
ui.mic.onchange = () => update({ mic: ui.mic.value as MicSource })
ui.cofScale.onchange = () => update({ cofScale: ui.cofScale.value as typeof settings.cofScale })
ui.cofStart.onchange = () => update({ cofStart: Number(ui.cofStart.value) })
ui.cofSeconds.onchange = () => update({ cofSeconds: Number(ui.cofSeconds.value) })
ui.cofRestart.onclick = () => { cofStep = 0; cofPaused = false; restartWalk(); syncControls(); render(true) }
// The circle countdown ticks on the glasses and phone even with no audio coming in.
setInterval(() => { if (settings.mode === 'circle' && settings.cofSeconds > 0 && !cofPaused) render() }, 1000)
ui.keyLock.onchange = () => update({ keyLock: ui.keyLock.value })
ui.relisten.onclick = relisten
ui.vlProgression.onchange = () => update({ vlProgression: ui.vlProgression.value })
ui.vlKey.onchange = () => update({ vlKey: ui.vlKey.value === 'orig' ? 'orig' : Number(ui.vlKey.value) })
ui.anchorFret.onchange = () => update({ anchorFret: Number(ui.anchorFret.value) })
ui.droneOn.onchange = async () => {
  const on = ui.droneOn.checked
  // Audio may only start from a tap (iOS), so unlock it right here.
  if (on && !(await drone.unlock())) ui.droneHint.textContent = "Couldn't start audio on this phone."
  update({ droneOn: on })
}
ui.droneVoice.onchange = () => update({ droneVoice: ui.droneVoice.value as DroneVoice })
ui.droneNote.onchange = () => update({ droneNote: ui.droneNote.value === 'auto' ? 'auto' : Number(ui.droneNote.value) })
ui.droneFifth.onchange = () => update({ droneFifth: ui.droneFifth.checked })
let volumeSave: ReturnType<typeof setTimeout> | null = null
ui.droneVolume.oninput = () => {
  // Light path: no redraw, save a moment after the slider stops.
  settings = { ...settings, droneVolume: Number(ui.droneVolume.value) / 100 }
  syncDrone()
  if (volumeSave) clearTimeout(volumeSave)
  volumeSave = setTimeout(saveSettings, 400)
}
// If the drone was left on, the first tap anywhere starts the audio.
document.addEventListener('pointerdown', () => { if (settings.droneOn && !drone.running) void drone.unlock().then(syncDrone) }, { capture: true })

// ------------------------------------------------------------------ audio

let lastSecond = -1

function onFrame(s: DetectorState) {
  detState = s
  const now = Date.now()
  if (settings.mode === 'notes') listenForNote(s)
  if (settings.keyLock === 'auto' && keyTracker.push(s.quiet || s.silent ? null : s.chroma, s.chord, now)) {
    syncControls()
    render(true)
  }
  if (settings.mode === 'voice') {
    if (settings.vlDrill === 'melody') listenForTopNote(s)
    else followProgression(s.chord)
  }
  const learningMode = settings.mode === 'song' || (settings.mode === 'voice' && settings.vlProgression === SONG_PROGRESSION)
  if (learningMode) {
    if (settings.mode === 'song' || learnEndsAt !== null) tracker.observe(s.chord, now)
    if (learnEndsAt !== null && now >= learnEndsAt) {
      learnEndsAt = null
      learnFailed = !tracker.hasProgression
      syncControls()
    }
  }
  // The countdown changes once a second even if nothing else does.
  const sec = Math.floor(now / 1000)
  const counting = learnEndsAt !== null || keyTracker.phase === 'listening'
  if (sec !== lastSecond && keyTracker.phase === 'listening') ui.keyStatus.textContent = keyStatusText()
  render(sec !== lastSecond && counting)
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

applyKeyLock()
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
        else if (input.id === MENU.relisten) { if (settings.mode !== 'scales') setMode('scales'); relisten() }
        else if (input.id === MENU.prevScale) step(-1)
        else if (input.id === MENU.hold) primaryAction()
        else if (input.id === MENU.modeScales) setMode('scales')
        else if (input.id === MENU.modeSong) { setMode('song'); if (!tracker.hasProgression) startLearning() }
        else if (input.id === MENU.modeTriads) setMode('triads')
        else if (input.id === MENU.modeNotes) setMode('notes')
        else if (input.id === MENU.modeVoice) setMode('voice')
        else if (input.id === MENU.drone) { void drone.unlock(); update({ droneOn: !settings.droneOn }) }
        else if (input.id === MENU.frets) update({ fretWindow: cycleFretWindow(settings.fretWindow) })
        else if (input.id === MENU.modeCircle) setMode('circle')
        break
      case 'foreground':
        if (input.active && !micOn) void startMic()
        else if (!input.active && micOn) void stopMic()
        if (input.active) syncDrone()
        else drone.stop()
        break
      case 'exit':
        void stopMic()
        drone.stop()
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
