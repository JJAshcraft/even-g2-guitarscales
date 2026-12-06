// Screenshot-only scene driver. Feeds synthetic audio through the SDK hook.
(() => {
  const SR = 16000, ROOTS = { C: 48, D: 50, E: 52, F: 53, G: 55, A: 45, B: 47 }
  let idx = 0
  const log = m => console.log('SCENE ' + m)
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const pcm = (midis, gain = 0.07) => {
    const n = 1600, out = new Array(n * 2)
    for (let i = 0; i < n; i++) {
      const t = (idx * n + i) / SR; let v = 0
      for (const m of midis) { const f = 440 * 2 ** ((m - 69) / 12); for (let h = 1; h <= 4; h++) v += (gain / h) * Math.sin(2 * Math.PI * f * h * t) }
      const s = Math.max(-32768, Math.min(32767, Math.round(v * 32767))) & 0xffff
      out[i * 2] = s & 0xff; out[i * 2 + 1] = s >> 8
    }
    idx++
    return out
  }
  const chordMidis = name => {
    const r = ROOTS[name[0]], rest = name.slice(1)
    const ivs = rest === 'm' ? [0, 3, 7] : rest === '7' ? [0, 4, 7, 10] : [0, 4, 7]
    return [r, ...ivs.map(x => r + 12 + x)]
  }
  const send = data => window._listenEvenAppMessage({ type: 'listen_even_app_data', method: 'evenHubEvent', data })
  const play = async (midis, secs, gain) => {
    const start = Date.now()
    for (let k = 0; k < secs * 10; k++) {
      send({ type: 'audioEvent', jsonData: { audioPcm: pcm(midis, gain) } })
      const w = start + (k + 1) * 100 - Date.now(); if (w > 0) await sleep(w)
    }
  }
  const menu = id => send({ type: 'menuItemClickEvent', jsonData: { itemID: id } })
  const chip = (box, text) => [...document.querySelectorAll(`#${box} button`)].find(b => b.textContent.trim() === text)?.click()
  const tab = n => document.querySelectorAll('#tabs button')[n].click()
  const ready = async tag => { await sleep(2500); log('READY ' + tag); await sleep(4000) }
  const TUNING = [40, 45, 50, 55, 59, 64]

  const scenes = {
    async scales() {
      tab(0); chip('mainScales', 'Pentatonic')
      const glassesText = () => document.getElementById('sub').textContent
      await play(chordMidis('Am'), 2); log('after 2s: ' + glassesText()); await ready('listening')
      for (const c of ['F', 'C', 'G', 'Am', 'F', 'C', 'G', 'Am']) { await play(chordMidis(c), 2); log(`chord ${c}: ${glassesText()}`) }
      await ready('scales')
      document.getElementById('action').click(); await sleep(300); log('after lock: ' + glassesText())
      await ready('locked')
    },
    async song() {
      tab(1); await sleep(500); chip('mainScales', 'Pentatonic')
      document.getElementById('learn').click()
      for (let l = 0; l < 4; l++) for (const c of ['Am', 'F', 'C', 'G']) await play(chordMidis(c), 1.8)
      await play(chordMidis('Am'), 2); await ready('song')
    },
    async triads() {
      tab(2); await sleep(500)
      const sel = document.getElementById('practiceChord'); sel.value = 'C'; sel.dispatchEvent(new Event('change'))
      const ws = document.getElementById('walkSpeed'); ws.value = '0'; ws.dispatchEvent(new Event('change'))
      await sleep(1500)
      for (let k = 0; k < 1; k++) { document.getElementById('action').click(); await sleep(1500) }
      await ready('triads')
    },
    async voice() {
      tab(3); await sleep(600)
      const pick = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('change')) }
      pick('walkSpeed', '0')
      pick('vlProgression', 'pop')
      chip('stringSets', '3 2 1')
      chip('vlDrills', 'Nearest shape'); await sleep(300)
      document.getElementById('action').click() // Am > F
      await ready('voice-nearest')
      chip('vlDrills', 'Stay in one spot'); await ready('voice-spot')
      pick('vlProgression', 'iiVI'); chip('stringSets', '4 3 2'); chip('vlDrills', 'Guide tones'); await sleep(300)
      document.getElementById('action').click() // G7 > Cmaj7
      await ready('voice-guide')
      pick('vlProgression', 'pop'); chip('stringSets', '3 2 1'); chip('vlDrills', 'Top note melody'); await sleep(800)
      await ready('voice-melody')
      const name = /top note: ([A-G]#?)/.exec(document.getElementById('notes').textContent)[1]
      const pcOf = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 }
      await play([60 + pcOf[name]], 1.2, 0.2)
      await sleep(400); log('READY voice-melody-yes'); await sleep(3000)
    },
    async circle() {
      tab(4); await sleep(600)
      const pick = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('change')) }
      pick('cofScale', 'ionian'); pick('cofStart', '1'); pick('cofSeconds', '30') // Db major, next Ab
      await ready('circle')
    },
    async notes() {
      tab(5); await sleep(800)
      for (let round = 0; round < 5; round++) {
        const m = /String (\d), fret (\d+)/.exec(document.getElementById('notes').textContent)
        if (!m) { log('no target'); break }
        if (round === 4) { await ready('notes-ask') }
        const midi = TUNING[6 - +m[1]] + +m[2]
        await sleep(900)
        await play([midi], 1.2, 0.2)
        if (round === 4) { await sleep(400); log('READY notes-yes'); await sleep(3000) }
        await sleep(1800)
      }
    },
  }
  const go = async () => {
    for (let i = 0; i < 100 && !window._listenEvenAppMessage; i++) await sleep(100)
    await sleep(2500)
    const s = new URLSearchParams(location.search).get('scene')
    log('start ' + s)
    try { await scenes[s]() } catch (e) { log('ERR ' + e) }
    log('DONE')
  }
  go()
})()
