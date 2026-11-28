# Replenish video (Project 2)

Animated-simulation video rendered at 3840×2160, 60 fps, H.264 MP4, with no extra software:
headless Chrome draws each frame on a canvas from time t alone, WebCodecs encodes it on the GPU,
and `mp4mux.js` writes the MP4 (moov first). Storyboard: https://claude.ai/artifact/FFa6Z3ZjFVPt4WAFB2R3Ms

| File | Does |
|---|---|
| `cdp.mjs` | Launches headless Chrome and talks the DevTools protocol (Node 24, no packages) |
| `serve.mjs` | Local static server (WebCodecs needs localhost); `POST /save?name=` writes into `out/` |
| `comp.html` | Engine: 3840×2160 canvas, `renderStill(t, scale)`, `renderVideo(from, to, name)` |
| `scenes.js` | The scenes, each drawn from its local time |
| `mp4mux.js` | Minimal MP4 muxer for one H.264 track |
| `render.mjs` | `node render.mjs still <t> [scale]` → `out/still_<t>.png`; `node render.mjs video <from> <to> <name>` → `out/<name>.mp4` |
| `verify2.mjs` | Decodes one frame of an MP4 with WebCodecs → `out/verify.png` (headless seeking can't be trusted) |
| `shots.mjs` | 4K screenshots of the real app (localhost:3000) for the automation scenes |

Speed: about 30 frames/s at 4K → a 3-minute cut renders in about 6 minutes.

## Scenes (from the storyboard)

1. Office, Monday 7:40 — animated planner at a desk, 300-cell grid on the monitor, collapses to 13.
2. Forecast → stock → orders → emails chain (XGBoost first link solved).
3. Automation — real 4K app screenshots, virtual cursor: upload, sub-agents, Home plan.
4. Number lock — code computes numbers, model writes words; "units" → "cases" refused.
5. Wednesday — supplier office, email flies back, split and Held, cover transfer.
6. Scorecard — 13 vs 300, 27/27 vs 85%, $414 vs $6,060.
7. Rollout and title.

Rules: real app screens only (no invented UI), numbers from `eval/` and the sample run, 60 fps, 4K.
