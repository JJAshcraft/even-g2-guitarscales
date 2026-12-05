# Guitar Scales for Even G2

An Even Hub app for the Even Realities G2 glasses. It listens to the music playing, works out the current chord, and shows a guitar fretboard with a scale to play over it.

![What the glasses show](docs/glasses-preview.png)

*What the glasses show: G7 held, Pentatonic picked → G Major Pentatonic. Bright = root, grey = chord tones, ring = other scale notes. On the glasses white shows as bright green.*

## Features

- **Chord detection** for major, minor, 7, maj7, m7, dim and sus4 chords, running on the phone (no network and no API keys).
- **Key detection** over the last ~20 seconds, so the scale can follow the song's key instead of each chord.
- **Scales**: Auto (fits the chord: major / minor / Mixolydian for 7ths / Locrian for dim), Pentatonic (auto major/minor), Major, Minor, Major Pentatonic, Minor Pentatonic, Blues, Dorian, Phrygian, Lydian, Mixolydian, Locrian.
- **Fretboard** for frets 0-12, 5-17 or 12-24 in standard tuning. The high E string is on top, like tab.
- **Phone companion screen** with a live preview, settings and a note-energy meter.

## Glasses controls

| Gesture | Action |
|---|---|
| Scroll up / down | Previous / next scale |
| Tap | Hold the current chord (tap again to release) |
| Long press | Switch where the root comes from: current chord ↔ song key |
| Double tap | Exit |
| Glasses menu | Next/previous scale, hold, root source, fret window, mic source |

## Run it

```bash
npm install
npm run dev            # serves on http://<your-lan-ip>:5173
```

- **On real glasses:** `npx evenhub qr --url http://<your-lan-ip>:5173`, then scan the code in the Even Hub tab of the Even app (Developer Mode must be on).
- **In the desktop simulator:** `npm run simulate`
- **In any browser:** open the dev URL and press *Start listening*. It uses your computer's mic, which is handy for testing chord detection without the glasses.

Package for upload: `npm run pack` → `guitarscales.ehpk`.

Publish (needs your Even Realities account):

```bash
npx evenhub login
npm run publish:create                              # first time: creates the app with icon.png
npx evenhub upload guitarscales.ehpk -m "changes"   # later versions (bump version in app.json first)
```

`icon.png` is the store icon: 24x24, a guitar pick with a note dot, drawn in the 2x2-block `#F4F4F4` format Even Hub requires.

## Tests

```bash
npm test
```

Chord detection is tested against synthesized chords (harmonics, bass voicing, noise) for all 24 major/minor triads plus the 7th, dim and sus4 shapes, chord changes, silence and key estimation.

## How it works

```
mic PCM (16 kHz s16le, 100 ms chunks)
  → 0.5 s ring buffer → Hann window → FFT (8192)
  → spectral peaks 70 Hz - 2.2 kHz → 12-bin chroma (bass weighted)
  → smoothing → match against harmonic-aware chord templates
  → a new chord must win 3 frames in a row → chord
  → scale = (root from chord or key) + (scale picked by the user)
  → fretboard drawn on a canvas → two 288x144 PNG tiles → glasses
```

| File | Purpose |
|---|---|
| `src/music/detector.ts` | FFT chroma, chord templates, stability filter, key estimate |
| `src/music/theory.ts` | Notes, chords, scales, chord → scale mapping |
| `src/glasses/fretboard.ts` | Fretboard drawing + PNG tiles |
| `src/glasses/display.ts` | Glasses page layout, serialized image pushes, throttled text, input parsing |
| `src/state.ts` | Settings and the "what to show" logic |
| `src/main.ts` | Wiring: bridge, mic, phone UI |

## Notes and limits

- **Mic choice:** the default is the **phone** mic. The glasses mic is processed for speech, which may hurt music detection. You can switch mics in settings or from the glasses menu.
- Image updates go over Bluetooth and take roughly 0.5-2 s, so the fretboard only redraws when the chord or scale actually changes. If one half of the board is unchanged, it isn't sent again.
- Chord detection works best on clear harmonic music: a band, a strummed guitar or a piano. Heavy distortion, drums-only passages or dense jazz voicings will confuse it. Use **Hold** to freeze a chord while you practise.
- Not tested on physical G2 hardware yet. It was built against SDK 0.0.16 and the official templates, and tested with a mocked Even app bridge and in a browser.
