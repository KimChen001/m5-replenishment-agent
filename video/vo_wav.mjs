// Export the voice take as 16 kHz 16-bit mono WAV (out/voice16k.wav) for the offline Windows recognizer, and the
// script as plain words, one line per caption (out/vo_lines.txt), for its grammar. Then: powershell -File vo_align.ps1
import { launch } from "./cdp.mjs";
import { serve } from "./serve.mjs";
import { readFileSync, writeFileSync } from "node:fs";
const words = JSON.parse(readFileSync("vo/script.json", "utf8")).lines.map((l) => l.replace("XGBoost", "X G Boost").replace("E-O-Q", "E O Q").replace(/-/g, " ").replace(/[—:;,.]/g, " ").replace(/\s+/g, " ").trim());
writeFileSync("out/vo_lines.txt", words.join("\n"), "utf8");
const srv = await serve(process.cwd(), 8768);
const c = await launch({ port: 9336 });
await c.send("Page.enable");
await c.send("Page.navigate", { url: "http://127.0.0.1:8768/blank.html" });
await new Promise((r) => setTimeout(r, 800));
console.log(await c.evaluate(`(async () => {
  const ab = await (await fetch("/vo/voice.mp3")).arrayBuffer();
  const buf = await new OfflineAudioContext(1, 16000, 16000).decodeAudioData(ab), d = buf.getChannelData(0), n = d.length;
  const dv = new DataView(new ArrayBuffer(44 + n * 2)), w = (o, s) => [...s].forEach((ch, i) => dv.setUint8(o + i, ch.charCodeAt(0)));
  w(0, "RIFF"); dv.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, 16000, true); dv.setUint32(28, 32000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, "data"); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.max(-1, Math.min(1, d[i])) * 32767, true);
  const r = await fetch("/save?name=voice16k.wav", { method: "POST", body: dv.buffer });
  return "voice16k.wav " + (buf.duration).toFixed(2) + " s, save " + r.status;
})()`));
c.close(); srv.close();
