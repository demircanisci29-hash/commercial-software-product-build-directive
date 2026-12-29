# The film

An advertisement in Turkish: 2 minutes, 1920 × 1080, 30 pictures a second, with voice, music and effects.
The finished film is [`obelus-reklam.mp4`](obelus-reklam.mp4).

It opens with a game: there is an overcharge of 336 TL on this invoice, you have five seconds, find it. Nobody does. The rest
shows how a difference of 2.40 TL grows to 4,032 TL a year, what Obelus asks every invoice, how the money comes back, and that
Obelus costs money: **no free version, 100 TL a month**.

## What it says, and where that comes from

| In the film | Source |
| --- | --- |
| 336 TL | 140 cartons × (36.90 − 34.50) TL. The invoice in the film is checked by the real app and gets exactly this mark |
| 4,032 TL a year | 336 TL × 12. The film says "if it happens every month" and shows the sum |
| 14 questions | The 14 rules in [`marks.ts`](../../packages/engine/src/marks.ts). Five are shown, the film says "and 9 more" |
| A warning before you pay | The rule `bank_changed` |
| No guessing, no artificial intelligence | The rules calculate with the data in the e-invoice, see [architecture](../../docs/03-architecture.md) |
| The app's screens | Real screens, made with invoices of invented companies |

The companies and the sums are invented, and the film says so. There are no customer quotes, no numbers of users and no promises
about how much someone will save.

**Before the film is shown:** the app and the website still have a free plan and prices in euro. The film says something else.
Both must say the same first, see [`plans.ts`](../../packages/shared/src/plans.ts).

## Files

| File | Content |
| --- | --- |
| `cues.js` | When each sentence starts and when the picture shakes. Picture and sound both follow this list |
| `film.js`, `film.css`, `index.html` | All scenes. Every picture is calculated from the time alone, so single moments can be drawn |
| `sound.py` | Music, effects and the balance with the voice, calculated note by note |
| `voice/`, `voice.py` | The spoken lines and how they are made |
| `render.mjs` | Draws the pictures and joins them with the sound |
| `img/` | Two screens of the app |

## Making it again

Needs the installed project (`npm ci`), Chromium for Playwright, ffmpeg and Python 3 with `numpy`, `scipy` and `soundfile`.

```sh
python3 brand/film/sound.py              # writes out/mix.wav, about 20 seconds
node brand/film/render.mjs               # writes out/obelus-reklam.mp4, about 6 minutes with 4 cores
node brand/film/render.mjs join          # only the last step, when just the sound has changed
node brand/film/render.mjs 12.5 33 107   # only these seconds, as pictures in out/stills
```

To change a sentence, edit it in `voice.py` and on the screen in `film.js`, then record it anew:

```sh
pip install sherpa-onnx numpy scipy soundfile
python3 brand/film/voice.py say e3       # one line; without a name all of them
python3 brand/film/voice.py check        # can the voice be understood in the finished mix?
```

This needs two models, unpacked into `brand/film/models` (not part of the project):
[the voice](https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2)
and [the recogniser](https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-small.tar.bz2).

## Rights

- **Pictures, text, music and effects** were made for this film. There are no stock pictures and no foreign music in it.
- **Fonts:** Besley and Instrument Sans, both under the SIL Open Font License.
- **Voice:** made by a computer with Supertonic 3. According to its authors the model is under the OpenRAIL-M licence. Licences of
  this kind allow commercial use but have a list of forbidden uses, and usually ask to say that something was made by a computer.
  The film says it in its last picture. The licence text itself has not been checked yet: read it before the film is broadcast,
  or let a speaker record the 27 lines in `voice.py`.
