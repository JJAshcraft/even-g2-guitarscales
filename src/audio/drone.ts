// A drone note played through the phone's audio output, so it goes to
// whatever the phone plays to: Bluetooth headphones, earbuds or the speaker.
// Everything is synthesized with Web Audio, no sample files.
//
// Two sounds, both into a stereo hall reverb:
//   tanpura  - the Indian drone instrument: four plucked strings cycling
//              5th, root, root, low root. Each pluck is a physically modelled
//              string (Karplus-Strong) with a bright, slowly blooming tone.
//   strings  - a bowed string section: detuned saws per note for an ensemble
//              chorus, gentle vibrato, slow bow swells, filtered warm.

export type DroneVoice = 'tanpura' | 'strings'

export interface DroneSound {
  /** Pitch class 0-11, or null for silence. */
  pc: number | null
  fifth: boolean
  /** 0..1 */
  volume: number
  voice: DroneVoice
}

const C3 = 130.813
const LOOKAHEAD = 0.8 // seconds of tanpura plucks scheduled ahead
const PLUCK_GAP = 0.95
const CYCLE_REST = 0.9

// ------------------------------------------------------------------ synthesis helpers

/** Stereo hall impulse response: diffuse noise that darkens as it decays. */
export function makeReverbIR(ctx: BaseAudioContext, seconds = 3.6): AudioBuffer {
  const sr = ctx.sampleRate
  const len = Math.floor(sr * seconds)
  const ir = ctx.createBuffer(2, len, sr)
  const pre = Math.floor(sr * 0.022)
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch)
    let lp = 0
    let seed = ch ? 0x9e3779b9 : 0x2545f491
    for (let i = pre; i < len; i++) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5
      const noise = ((seed >>> 0) / 4294967296) * 2 - 1
      const t = (i - pre) / sr
      // One-pole lowpass whose cutoff falls over time: the tail gets darker, like a real room.
      const k = 0.55 * Math.exp(-t / 1.4) + 0.06
      lp += k * (noise - lp)
      const early = t < 0.08 ? 0.6 * Math.exp(-t / 0.03) * noise : 0
      d[i] = (lp * 1.6 + early) * Math.exp((-6.9 * t) / seconds)
    }
  }
  return ir
}

/**
 * One plucked string, Karplus-Strong with a fractional delay so it's in tune,
 * a soft pick, and a "brightness" that keeps upper partials ringing (the
 * shimmer a tanpura bridge gives).
 */
export function pluckString(sr: number, hz: number, seconds: number, brightness = 0.35): Float32Array {
  const len = Math.floor(sr * seconds)
  const out = new Float32Array(len)
  const period = sr / hz
  const size = Math.ceil(period) + 2
  const ring = new Float32Array(size)
  // Excitation: noise, smoothed a little for a felt/finger pluck rather than a pick.
  let seed = Math.floor(hz * 1000) | 1
  let s = 0
  for (let i = 0; i < size; i++) {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5
    s += 0.6 * (((seed >>> 0) / 4294967296) * 2 - 1 - s)
    ring[i] = s
  }
  // Remove DC from the excitation so the string doesn't thump.
  let mean = 0
  for (let i = 0; i < size; i++) mean += ring[i]
  mean /= size
  for (let i = 0; i < size; i++) ring[i] -= mean
  // Loss per period for a ~9 s ring at the fundamental.
  const loss = Math.pow(10, -3 / (9 * hz))
  let w = 0
  let prev = 0
  for (let i = 0; i < len; i++) {
    // Read `period` samples back with linear interpolation.
    const rp = w - period + size * 4
    const i0 = Math.floor(rp) % size
    const frac = rp - Math.floor(rp)
    const delayed = ring[i0] * (1 - frac) + ring[(i0 + 1) % size] * frac
    // Blend of plain and averaged feedback = how fast the highs die.
    const avg = 0.5 * (delayed + prev)
    const y = loss * (brightness * delayed + (1 - brightness) * avg)
    prev = delayed
    ring[w % size] = y
    w++
    out[i] = y
  }
  // Short fade in (no click) and out.
  const fadeIn = Math.floor(sr * 0.004)
  for (let i = 0; i < fadeIn; i++) out[i] *= i / fadeIn
  const fadeOut = Math.floor(sr * 0.5)
  for (let i = 0; i < fadeOut; i++) out[len - 1 - i] *= i / fadeOut
  return out
}

// ------------------------------------------------------------------ the drone

interface StringsVoice {
  oscs: { osc: OscillatorNode; ratio: number }[]
  fifth: GainNode
  out: GainNode
}

export class Drone {
  private ctx: BaseAudioContext | null = null
  private master!: GainNode
  private bus!: GainNode
  private strings: StringsVoice | null = null
  private tanpuraOut!: GainNode
  private plucks = new Map<string, AudioBuffer>()
  private nextPluck = 0
  private pluckIndex = 0
  private timer: ReturnType<typeof setInterval> | null = null
  private sound: DroneSound = { pc: null, fifth: true, volume: 0.6, voice: 'tanpura' }

  /** Live use: creates an AudioContext. Offline rendering passes its own context. */
  constructor(ctx?: BaseAudioContext) {
    if (ctx) this.build(ctx)
  }

  /** Needs to run from a tap the first time on iOS, or the audio stays locked. */
  async unlock(): Promise<boolean> {
    try {
      if (!this.ctx) {
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        this.build(new Ctx())
      }
      const ctx = this.ctx as AudioContext
      if (ctx.state !== 'running') await ctx.resume()
      if (!this.timer) this.timer = setInterval(() => this.schedule(ctx.currentTime + LOOKAHEAD), 200)
      return ctx.state === 'running'
    } catch {
      return false
    }
  }

  get running(): boolean {
    return (this.ctx as AudioContext | null)?.state === 'running'
  }

  private build(ctx: BaseAudioContext) {
    this.ctx = ctx
    this.master = ctx.createGain()
    this.master.gain.value = 0
    this.master.connect(ctx.destination)

    // bus -> dry + hall reverb -> master
    this.bus = ctx.createGain()
    const dry = ctx.createGain()
    dry.gain.value = 0.7
    const verb = ctx.createConvolver()
    verb.buffer = makeReverbIR(ctx)
    const wet = ctx.createGain()
    wet.gain.value = 0.55
    this.bus.connect(dry).connect(this.master)
    this.bus.connect(verb).connect(wet).connect(this.master)

    this.tanpuraOut = ctx.createGain()
    this.tanpuraOut.gain.value = 0
    this.tanpuraOut.connect(this.bus)
  }

  private buildStrings(): StringsVoice {
    const ctx = this.ctx!
    const out = ctx.createGain()
    out.gain.value = 0
    out.connect(this.bus)

    // Shared vibrato (cents) and a slow bow swell on the filter.
    const vib = ctx.createOscillator()
    vib.frequency.value = 4.7
    const vibDepth = ctx.createGain()
    vibDepth.gain.value = 7
    vib.connect(vibDepth)
    vib.start()
    const swell = ctx.createOscillator()
    swell.frequency.value = 0.11
    const swellDepth = ctx.createGain()
    swellDepth.gain.value = 260
    swell.connect(swellDepth)
    swell.start()

    const fifth = ctx.createGain()
    fifth.gain.value = 0
    const oscs: StringsVoice['oscs'] = []
    // [ratio to the root in octave 3, level, brightness, goes through the fifth gate]
    const notes: [number, number, number, boolean][] = [
      [0.5, 0.55, 650, false], // cello: root an octave down
      [1, 0.45, 1100, false], // viola: root
      [1.5, 0.3, 1400, true], // violin: fifth
      [2, 0.18, 1700, false], // violin: octave
    ]
    for (const [ratio, level, cutoff, isFifth] of notes) {
      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = cutoff
      filter.Q.value = 0.6
      swellDepth.connect(filter.frequency)
      const g = ctx.createGain()
      g.gain.value = level
      filter.connect(g).connect(isFifth ? fifth : out)
      // Three slightly detuned players per part: the ensemble chorus.
      for (const cents of [-9, 1, 8]) {
        const osc = ctx.createOscillator()
        osc.type = 'sawtooth'
        osc.detune.value = cents
        vibDepth.connect(osc.detune)
        const lvl = ctx.createGain()
        lvl.gain.value = 0.11
        osc.connect(lvl).connect(filter)
        osc.start()
        oscs.push({ osc, ratio })
      }
    }
    fifth.connect(out)
    return { oscs, fifth, out }
  }

  /** Apply a sound. Cheap to call often: only changes do anything. */
  set(sound: DroneSound): void {
    const prev = this.sound
    this.sound = sound
    if (!this.ctx) return
    const t = this.ctx.currentTime
    const on = sound.pc !== null
    this.master.gain.setTargetAtTime(on ? 0.9 * sound.volume ** 1.5 : 0, t, on ? 0.4 : 0.6)

    const isStrings = sound.voice === 'strings' && on
    if (isStrings && !this.strings) this.strings = this.buildStrings()
    if (this.strings) {
      this.strings.out.gain.setTargetAtTime(isStrings ? 1 : 0, t, isStrings ? 0.7 : 0.3) // bowed: slow attack
      this.strings.fifth.gain.setTargetAtTime(sound.fifth ? 1 : 0, t, 0.5)
      if (on && sound.pc !== prev.pc) {
        const hz = C3 * 2 ** (sound.pc! / 12)
        const glide = prev.pc === null ? 0.001 : 0.12
        for (const { osc, ratio } of this.strings.oscs) osc.frequency.setTargetAtTime(hz * ratio, t, glide)
      }
    }

    const isTanpura = sound.voice === 'tanpura' && on
    this.tanpuraOut.gain.setTargetAtTime(isTanpura ? 1 : 0, t, 0.3)
    if (isTanpura && (prev.voice !== 'tanpura' || prev.pc === null)) {
      this.nextPluck = Math.max(this.nextPluck, t + 0.05)
      this.pluckIndex = 0
    }
  }

  /** Schedule tanpura plucks up to `until` (context time). Live: called by a timer. */
  schedule(until: number): void {
    const s = this.sound
    if (!this.ctx || s.voice !== 'tanpura' || s.pc === null) return
    const sa = C3 * 2 ** (s.pc / 12)
    // Classic tuning: Pa (fifth below), Sa, Sa, low Sa. Without the fifth the
    // first string is the upper octave.
    const cycle: [number, number][] = [
      [s.fifth ? sa * 0.75 : sa * 2, s.fifth ? 0.85 : 0.5],
      [sa, 0.8],
      [sa, 0.75],
      [sa / 2, 1],
    ]
    while (this.nextPluck < until) {
      const [hz, gain] = cycle[this.pluckIndex % 4]
      this.playPluck(hz, gain, this.nextPluck)
      this.pluckIndex++
      // A little human timing; a breath at the end of each cycle.
      const jitter = (Math.sin(this.pluckIndex * 12.9898) * 0.5) * 0.06
      this.nextPluck += PLUCK_GAP + jitter + (this.pluckIndex % 4 === 0 ? CYCLE_REST : 0)
    }
  }

  private playPluck(hz: number, gain: number, when: number) {
    const ctx = this.ctx!
    const key = hz.toFixed(2)
    let buf = this.plucks.get(key)
    if (!buf) {
      buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 7), ctx.sampleRate)
      buf.getChannelData(0).set(pluckString(ctx.sampleRate, hz, 7))
      if (this.plucks.size > 24) this.plucks.clear()
      this.plucks.set(key, buf)
    }
    const src = ctx.createBufferSource()
    src.buffer = buf
    const g = ctx.createGain()
    g.gain.value = gain * 0.55
    // Spread the four strings a little across the stereo field.
    const pan = ctx.createStereoPanner()
    pan.pan.value = [-0.35, -0.1, 0.15, 0.35][this.pluckIndex % 4]
    src.connect(g).connect(pan).connect(this.tanpuraOut)
    src.start(when)
  }

  stop(): void {
    this.set({ ...this.sound, pc: null })
  }
}
