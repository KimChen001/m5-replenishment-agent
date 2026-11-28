# Replenish video (Project 2)

Animated-simulation video rendered at 3840×2160, 60 fps, H.264 + AAC MP4, with no extra software:
headless Chrome draws each frame on a canvas from time t alone, synthesizes the sound track with the
Web Audio API, WebCodecs encodes both, and `mp4mux.js` writes the MP4 (moov first).
Storyboard: https://claude.ai/artifact/FFa6Z3ZjFVPt4WAFB2R3Ms

Look: dark stage, glass panels, emerald/cyan glow, monospace labels, burned-in captions of the monologue
(until a voice is recorded; `SUBS=0` renders without them). App screens are real 4K screenshots.

| File | Does |
|---|---|
| `cdp.mjs` | Launches headless Chrome and talks the DevTools protocol (Node 24, no packages) |
| `serve.mjs` | Local static server (WebCodecs needs localhost); `POST /save?name=` writes into `out/` |
| `comp.html` | Engine: canvas, `renderStill`, `renderVideo` (video + AAC), audio stats, WAV export, MP4 audio check |
| `scenes.js` | The scenes, each drawn from its local time; captions (`SUBS`) and their timings |
| `audio.js` | Sound track: A-minor score at 120 bpm (pads, bass, arpeggio, drums) plus effects keyed to scene times |
| `mp4mux.js` | Minimal MP4 muxer: one H.264 track and an optional AAC-LC track, interleaved per second |
| `render.mjs` | `still <t> [scale]`, `video <from> <to> <name>`, `audio` (loudness per second), `balance` (effects vs music), `wav [name]`, `check <file.mp4>` |
| `contact.mjs` | Contact sheet of stills: `node contact.mjs 3,10,17 out/sheet.png` |
| `verify2.mjs` | Decodes one frame of an MP4 with WebCodecs → `out/verify.png` (headless seeking can't be trusted) |
| `shots.mjs` | Read-only 4K screenshots of the real app (localhost:3000) |
| `shots2.mjs`, `shots3.mjs` | Screens that change data (upload, the refused edit, the supplier reply). Run only with the API on `out/capture.db`; `shots3.mjs` checks that first and refuses otherwise |
| `probe_codecs.mjs`, `probe_audio.mjs`, `debug.mjs` | Which encoders this Chrome has; page/audio diagnostics |

Speed: the sound renders in about 12 s (notes are created just before they play, so the live audio graph
stays small); video at about 30–40 frames/s at 4K, so the 170 s cut takes roughly 5 minutes.

## Scenes (from the storyboard)

1. Office, Monday 7:40: the planner at a desk at dawn, 300-cell grid on the monitor, collapses to 13.
2. Forecast → stock → orders → emails chain (XGBoost link solved); one envelope per email.
3. Automation: real 4K app screenshots, virtual cursor: upload, sub-agents, Home plan.
4. Number lock: a "units" → "cases" edit is refused; code computes numbers, the model writes words.
5. Wednesday: supplier's reply flies back, store notices held; WI_2 could cover WI_3 but moving costs more than buying.
6. Scorecard: 13 vs 300, 27/27 vs 85%, $414 vs $6,060.
7. Rollout and title.

Rules: real app screens only (no invented UI), numbers from `eval/` and the sample run, 60 fps, 4K.
