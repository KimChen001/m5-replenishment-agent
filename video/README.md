# Replenish video (Project 2)

Animated-simulation video rendered at 3840×2160, 60 fps, H.264 + AAC MP4, 150 s, with no extra software:
headless Chrome draws each frame on a canvas from time t alone, synthesizes the sound track with the
Web Audio API, WebCodecs encodes both, and `mp4mux.js` writes the MP4 (moov first).
Storyboard (cut 1 to 3; cut 4 follows the scene list below): https://claude.ai/artifact/FFa6Z3ZjFVPt4WAFB2R3Ms

Look: dark stage, glass panels, emerald/cyan glow, monospace labels, burned-in captions that follow the voice
(`SUBS=0` renders without them). App screens are real 4K screenshots.

Voice: one AI take of the whole monologue, `vo/voice.mp3` (Figma Weave, MiniMax Speech 2.8 HD, voice Calm_Woman,
speed 1.15, 10 Weave credits per take; text in `vo/script.json`). The narration says "our own machine-learning
model" (the forecasts are the team's XGBoost models from Project 1; the name is left out of the video on purpose).
The model ignores tagged pauses, so the take is cut by the offline Windows recognizer: `vo_wav.mjs` makes a 16 kHz
copy and the grammar lines, `vo_align.ps1` (System.Speech, en-US, grammar = the script, runs of up to `-MaxRun` lines,
each also without its first word in case the voice swallows it) says which line it heard and where, and word timings
split lines spoken together; the result is `vo/align.tsv`. A single missing line between two recognised neighbours
takes the rejected speech between them (cut 4: line 20). `audio.js` places each line at its caption time, tightens a
scene whose voice would overrun it (WSOLA, pitch kept: cut 4 scene 2 by 6 %, scene 7 by 3 %), dips the music about
7.5 dB under the voice (more in the drop), and the captions are re-timed to the voice. Checks: `render.mjs vo` (cut
and placement), `vobalance` (voice 9-25 dB over the dipped music), and `windows16` + `vo_align.ps1 -MaxRun 1` (every
line's window cut from the full mix is still recognised as the right line: 39/39).

| File | Does |
|---|---|
| `cdp.mjs` | Launches headless Chrome and talks the DevTools protocol (Node 24, no packages) |
| `serve.mjs` | Local static server (WebCodecs needs localhost); `POST /save?name=` writes into `out/` |
| `comp.html` | Engine: canvas, `renderStill`, `renderVideo` (video + AAC), audio stats, WAV export, MP4 audio check |
| `scenes.js` | The scenes, each drawn from its local time; captions (`SUBS`) and their timings |
| `audio.js` | Sound track: A-minor score at 120 bpm (pads, bass, arpeggio, drums), effects keyed to scene times, and the voice-over (cut, placed, ducked) |
| `vo/` | The voice take, its script, and the recognizer's alignment |
| `vo_wav.mjs`, `vo_align.ps1` | 16 kHz copy of a take and the grammar lines; offline alignment of the script against it |
| `mp4mux.js` | Minimal MP4 muxer: one H.264 track and an optional AAC-LC track, interleaved per second |
| `render.mjs` | `still <t> [scale]`, `video <from> <to> <name>`, `audio` (loudness per second), `balance` (effects vs music), `vo`, `vobalance`, `wav [name] [stem]`, `wav16 <name> [stem]`, `windows16 <name>`, `check <file.mp4>` |
| `contact.mjs` | Contact sheet of stills: `node contact.mjs 3,10,17 out/sheet.png` |
| `verify2.mjs` | Decodes one frame of an MP4 with WebCodecs → `out/verify.png` (headless seeking can't be trusted) |
| `shots.mjs` | Read-only 4K screenshots of the real app (localhost:3000) |
| `shots2.mjs`, `shots3.mjs`, `shots4.mjs` | Screens that change data: upload, the refused edit, the supplier reply; cut 4: the upload of a workbook in a company's own layout (`out/week13_stock_count.xlsx`, the sample with other sheet and column names) and order A going Olivia → Max → sent. Run only with the API on `out/capture.db`; `shots3`/`shots4` check that first and refuse otherwise. `shots4` sets the page clock to 7:45 |
| `probe_codecs.mjs`, `probe_audio.mjs`, `debug.mjs` | Which encoders this Chrome has; page/audio diagnostics |

Speed: the sound renders in about 12 s (notes are created just before they play, so the live audio graph
stays small); video at about 30–40 frames/s at 4K, so the 150 s cut takes 4–5 minutes.

## Scenes (cut 4)

1. 0-12 Office, Monday 7:40: the planner at a desk, 300-cell grid on the monitor, collapses to 13.
2. 12-26 Forecast (our own ML model, solved) → stock → orders → emails; one envelope per email.
3. 26-50 How it's used, real screens: upload a workbook in the company's own layout, the agent matches each
   sheet and column (35/35, layout remembered), the sub-agents run, 13 decisions in the Inbox.
4. 50-62 Number lock: code computes numbers, the model writes words; the operator's own "units → cases" edit is refused.
5. 62-84 Sign-off and send, real screens: over $1,000, so Olivia approves and it goes to Max (line manager), who sees
   why, the numbers and the exact email, and approves (or returns it with a comment); the PO goes to Supplier A and
   a delivery notice to each of the 8 stores, all filed on the order.
6. 84-106 Wednesday: the supplier's reply flies back, store notices held; WI_2 could cover WI_3 but moving costs more.
7. 106-128 Scorecard: 13 vs 300, 27/27 vs 85%, $414 vs $6,060.
8. 128-150 Rollout, then the title at 138 s, black at 150 s.

Rules: real app screens only (no invented UI), numbers from `eval/` and the sample run, 60 fps, 4K.
