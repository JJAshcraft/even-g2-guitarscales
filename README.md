# Guitar Scales for Even G2

An Even Hub app for the Even Realities G2 glasses. It listens to the music playing and shows you what to play on a guitar fretboard right in front of your eyes. It also has workouts for triads and for learning the notes on the neck.

![Scales mode on the glasses](docs/glasses-preview.png)

## Modes

| Mode | What it does |
|---|---|
| **Scales** | Listens for 6 seconds, finds the song's key, then shows that key's scale. The scale doesn't follow each chord. It only moves if the song really changes key (the new key has to hold for about 8 seconds, and relative keys like C major / A minor never count as a change). You can also lock any key, or lock the one it heard with a tap. The root is the big dot with its letter and the other scale notes are plain dots. |
| **Song** | Listens for 25 seconds, learns the chord progression, then shows **two necks**: the scale for the chord now and for the chord coming next. |
| **Triads** | Walks the three triad shapes (root position, 1st and 2nd inversion) up and down one string set. It follows the music or a practice chord you pick. The shape to play is bright and labelled R / 3 / 5, and the rest of the path is faint. |
| **Voice leading** | Four drills on one neck: the chord to play now is filled in, the next chord's notes are rings, and arrows show which fingers move and how far. **Nearest shape** picks the closest voicing for each chord. **Stay in one spot** keeps the whole progression inside a dotted 5-fret box. **Guide tones** shows only the 3rd and 7th on two strings. **Top note melody** has you play the top voice of each chord, and the mic checks it. It uses a preset progression (pop, ii-V-I, blues...) in any key you pick, or the song you taught it, and follows the music when it hears the chords. |
| **Circle** | Any scale (major, minor, pentatonics, blues, the modes) round the circle of 5ths or 4ths, starting on any note. Two necks, this key on top and the next one under it, with key signatures ("Ab Major 4b"). A timer (5 to 60 s, or off) moves on to the next key; it starts counting only once both necks are on the glasses. Tap to pause, scroll to move by hand. With the drone on, it changes note with every key. |
| **Notes** | Note memorization. A spot on the neck is marked and you play that note on your guitar. The mic checks it and keeps score. You can drill one string at a time and stick to natural notes at first. |

| Song | Triads | Notes |
|---|---|---|
| ![](docs/glasses-song.png) | ![](docs/glasses-triads.png) | ![](docs/glasses-notes.png) |

## Drone

The phone can play a drone into your headphones while you practise, with reverb on it. There are two sounds, both synthesized, so no sample files are needed:
- **Tanpura:** four modelled plucked strings cycling 5th, root, root, low root.
- **Bowed strings:** a detuned ensemble with vibrato and slow bow swells.

The drone follows the key (or the progression or practice chord), or you can pick a note. You can also add the 5th and set the volume. Turn it on from the phone the first time, because phones only start audio from a tap. After that, the glasses menu can toggle it. Use headphones: if the drone plays from the phone speaker, the mic hears it too.

Scales: Auto (fits the chord), Major, Minor, Pentatonic, Blues, Dorian, Phrygian, Lydian, Mixolydian and Locrian.

## Glasses controls

| Gesture | Scales / Song | Triads | Voice leading | Circle | Notes |
|---|---|---|---|---|---|
| Scroll | Change scale | Change string set | Change drill | Previous / next key | Skip |
| Tap | Scales: lock / unlock the key. Song: start learning, then hold the chord | Pause the walk (or step, if walking is off) | Next chord (Melody: skip) | Pause / play | Reveal the answer |
| Double tap | Exit | Exit | Exit | Exit | Exit |

The glasses menu can listen for the key again, switches modes, moves up the neck (frets 0-12, 5-17, 12-24), and turns the drone on or off. The microphone is switched on the phone (the glasses menu holds at most 10 items). The phone screen has the same controls as big buttons.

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

Store screenshots live in `store-screenshots/`: ten 576x288 RGBA PNGs exported from the real Even Hub simulator, which is what the submission guidelines ask for. To regenerate them on Linux, run `scripts/screenshots/capture.sh`.

`icon.png` is the store icon: 24x24, a guitar pick with a note dot, drawn in the 2x2-block `#F4F4F4` format Even Hub requires.

## Tests

```bash
npm test
```

Tests cover chord detection on synthesized audio (all 24 major/minor triads, 7th, dim and sus4 chords, chord changes, silence and key estimation), single-note recognition from low E to high E, progression learning and next-chord prediction, triad shapes, and the settings and view logic.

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
| `src/music/progression.ts` | Learns the progression, predicts the next chord |
| `src/music/triads.ts` | Triad shapes on a string set, the up-and-down walk |
| `src/music/voiceLeading.ts` | Voicings, the four drill plans, voice moves, preset progressions |
| `src/music/circle.ts` | Circle of 5ths/4ths, key spelling and signatures |
| `src/music/keyTracker.ts` | Scales mode: listen for the key, change only on a real key change |
| `src/audio/drone.ts` | Tanpura and bowed-strings drone with a hall reverb (Web Audio) |
| `src/music/noteTrainer.ts` | Random targets, single-note recognition |
| `src/glasses/fretboard.ts` | Neck drawing (scale, triads, quiz) + PNG tiles |
| `src/glasses/display.ts` | One- and two-neck glasses pages, ordered Bluetooth queue, input parsing |
| `src/state.ts` | Settings and the "what to show" logic |
| `src/main.ts` | Wiring: modes, bridge, mic, phone UI |

## Notes and limits

- **Mic choice:** the default is the **phone** mic. The glasses mic is processed for speech, which may hurt music detection. You can switch mics in settings or from the glasses menu.
- Image updates go over Bluetooth and take roughly 0.5-2 s, so the fretboard only redraws when the chord or scale actually changes. If one half of the board is unchanged, it isn't sent again.
- Chord detection works best on clear harmonic music: a band, a strummed guitar or a piano. Heavy distortion, drums-only passages or dense jazz voicings will confuse it. Use **Hold** to freeze a chord while you practise.
- Not tested on physical G2 hardware yet. It was built against SDK 0.0.16 and the official templates, and tested with a mocked Even app bridge and in a browser.
