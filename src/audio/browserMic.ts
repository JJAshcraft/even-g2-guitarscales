// Browser fallback mic (when the page isn't running inside the Even app),
// so the whole pipeline can be tried on a laptop or phone browser.
// Delivers mono float samples at 16 kHz.

import { SAMPLE_RATE } from '../music/detector'

export async function startBrowserMic(onSamples: (s: Float32Array) => void): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  })
  let ctx: AudioContext
  try {
    ctx = new AudioContext({ sampleRate: SAMPLE_RATE })
  } catch {
    ctx = new AudioContext()
  }
  const src = ctx.createMediaStreamSource(stream)
  const proc = ctx.createScriptProcessor(4096, 1, 1)
  const ratio = ctx.sampleRate / SAMPLE_RATE
  proc.onaudioprocess = e => {
    const input = e.inputBuffer.getChannelData(0)
    if (ratio === 1) return onSamples(new Float32Array(input))
    // Box-filter decimation; plenty for chroma analysis.
    const out: number[] = []
    let pos = 0
    while (pos + ratio <= input.length) {
      let sum = 0
      const a = Math.floor(pos), b = Math.floor(pos + ratio)
      for (let i = a; i < b; i++) sum += input[i]
      out.push(sum / Math.max(1, b - a))
      pos += ratio
    }
    onSamples(Float32Array.from(out))
  }
  src.connect(proc)
  proc.connect(ctx.destination)
  return () => {
    proc.disconnect()
    src.disconnect()
    stream.getTracks().forEach(t => t.stop())
    void ctx.close()
  }
}
