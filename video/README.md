# Replenish video (Project 2)

Animated-simulation video rendered at 3840×2160, 60 fps, H.264 + AAC MP4, with no extra software:
headless Chrome draws each frame on a canvas from time t alone, synthesizes the sound track with the
Web Audio API, WebCodecs encodes both, and `mp4mux.js` writes the MP4 (moov first).
Storyboard: https://claude.ai/artifact/FFa6Z3ZjFVPt4WAFB2R3Ms

Look: dark stage, glass panels, emerald/cyan glow, monospace labels, burned-in captions that follow the voice
(`SUBS=0` renders without them). App screens are real 4K screenshots.

Voice: one AI take of the whole monologue, `vo/voice.mp3` (Figma Weave, MiniMax Speech 2.8 HD, voice Calm_Woman,
speed 1.1, 10 Weave credits; text in `vo/script.json`). The model ignored the tagged pauses, so the take is cut by
the offline Windows recognizer: `vo_wav.mjs` makes a 16 kHz copy, `vo_align.ps1` (System.Speech, en-US, grammar =
the script) says which line it heard and where, word timings split lines spoken together, and the result is
`vo/align.tsv`. `audio.js` places each line at its caption time, tightens a scene whose voice would overrun it
(WSOLA, pitch kept: scene 4 lines 20-21 by 2.5 %, scene 6 by 7.6 %), dips the music about 7.5 dB under the voice
(more in the drop), and the captions are re-timed to the voice. Checks: `render.mjs vo` (cut and placement),
`vobalance` (voice about 10-14 dB over the dipped music), and `windows16` + `vo_align.ps1 -MaxRun 1` (every line's
window cut from the full mix is still recognised as the right line: 40/40).

| File | Does |
|---|---|
| `cdp.mjs` | Launches headless Chrome and talks the DevTools protocol (Node 24, no packages) |
| `serve.mjs` | Local static server (WebCodecs needs localhost); `POST /save?name=` writes into `out/` |
| `comp.html` | Engine: canvas, `renderStill`, `renderVideo` (video + AAC), audio stats, WAV export, MP4 audio check |
| `scenes.js` | The scenes, each drawn from its local time; captions (`SUBS`) and their timings |
| `audio.js` | Sound track: A-minor score at 120 bpm (pads, bass, arpeggio, drums), effects keyed to scene times, and the voice-over (cut, placed, ducked) |
| `vo/` | The voice take, its script, and the recognizer's alignment |
| `vo_wav.mjs`, `vo_align.ps1` | 16 kHz copy of a take; offline alignment of the script against it (`-MaxRun n` allows n lines spoken without a break) |
| `mp4mux.js` | Minimal MP4 muxer: one H.264 track and an optional AAC-LC track, interleaved per second |
| `render.mjs` | `still <t> [scale]`, `video <from> <to> <name>`, `audio` (loudness per second), `balance` (effects vs music), `vo`, `vobalance`, `wav [name] [stem]`, `wav16 <name> [stem]`, `windows16 <name>`, `check <file.mp4>` |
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
