// Render the composition in headless Chrome.
// node render.mjs still <t> [scale]          -> out/still_<t>.png
// node render.mjs video <from> <to> [name]   -> out/<name>.mp4 (3840x2160, 60 fps, AAC sound)
// node render.mjs audio                      -> loudness per second of the synthesized sound track
// node render.mjs wav [name]                 -> out/<name>.wav (sound track only)
// node render.mjs check <file.mp4>           -> decode the sound back out of a render and compare it with the source
// SUBS=0 renders without captions.
import { launch } from "./cdp.mjs";
import { serve } from "./serve.mjs";
import { writeFileSync } from "node:fs";
const [mode = "still", a = "0", b = "3", name = "test"] = process.argv.slice(2);
const srv = await serve(process.cwd(), 8767);
const c = await launch({ port: 9335 });
await c.send("Page.enable");
await c.send("Runtime.enable");
c.on((m) => {
  if (m.method === "Runtime.consoleAPICalled") console.log("[page]", m.params.args.map((x) => x.value).join(" "));
  if (m.method === "Runtime.exceptionThrown") console.log("[page error]", m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
});
await c.send("Page.navigate", { url: `http://127.0.0.1:8767/comp.html${process.env.SUBS === "0" ? "?subs=0" : ""}` });
await c.evaluate("new Promise(r => { const go = () => window.COMP_READY ? window.COMP_READY.then(r) : setTimeout(go, 50); go(); })");
const t0 = Date.now();
if (mode === "still") {
  const scale = Number(b || 0.5);
  const url = await c.evaluate(`window.renderStill(${Number(a)}, ${scale})`);
  writeFileSync(`out/still_${a}.png`, Buffer.from(url.split(",")[1], "base64"));
  console.log(`still ${a}s -> out/still_${a}.png`);
} else if (mode === "audio") {
  const r = await c.evaluate("window.audioStats()");
  console.log(`render ${r.renderMs} ms · peak before normalising ${r.peakBeforeNorm} dB · peak ${r.peakDb} dB`);
  for (let s = 0; s < r.rmsPerSecond.length; s += 10) console.log(String(s).padStart(4), r.rmsPerSecond.slice(s, s + 10).map((v) => String(v).padStart(4)).join(""));
} else if (mode === "balance") {
  const cues = [16.3, 20.5, 28.8, 42.0, 44.6, 46.6, 48.8, 52.0, 59.0, 66.8, 69.9, 70.6, 75.1, 76.5, 78.9, 81.9, 86.5, 92.0, 98.0, 103.8, 105.4, 107.6, 110.0, 116.5, 118.0, 127.5, 141.0, 155.0];
  for (const r of await c.evaluate(`window.balance(${JSON.stringify(cues)})`)) console.log(String(r.t).padStart(6), "fx", String(r.fxPeak).padStart(4), "music", String(r.musicRms).padStart(4), "margin", String(r.margin).padStart(4));
} else if (mode === "wav") {
  console.log(await c.evaluate(`window.saveWav(${JSON.stringify((a === "0" ? "soundtrack" : a) + ".wav")})`));
} else if (mode === "check") {
  const r = await c.evaluate(`window.checkMp4Audio(${JSON.stringify(a)})`);
  console.log(`decoded ${r.decodedSeconds} s, ${r.channels} ch, offset vs source ${r.offsetMs} ms, peak ${r.peakDb} dB`);
  for (let s = 0; s < r.rmsPerSecond.length; s += 10) console.log(String(s).padStart(4), r.rmsPerSecond.slice(s, s + 10).map((v) => String(v).padStart(4)).join(""));
} else {
  const r = await c.evaluate(`window.renderVideo(${Number(a)}, ${Number(b)}, ${JSON.stringify(name + ".mp4")})`);
  console.log(r, `in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
c.close(); srv.close();
