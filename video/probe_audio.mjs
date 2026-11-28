// Which audio codecs can this Chrome encode with WebCodecs? (AAC is what every player reads.)
import { launch } from "./cdp.mjs";
import { serve } from "./serve.mjs";
import { writeFileSync } from "node:fs";
writeFileSync("blank.html", "<!doctype html><title>probe</title>");
const srv = await serve(process.cwd(), 8768);
const c = await launch({ port: 9336 });
await c.send("Page.enable");
await c.send("Page.navigate", { url: "http://127.0.0.1:8768/blank.html" });
await new Promise((r) => setTimeout(r, 800));
const out = await c.evaluate(`(async () => {
  const res = {};
  for (const codec of ["mp4a.40.2", "opus"]) for (const br of [96000, 128000, 160000, 192000]) for (const sr of [44100, 48000]) {
    try { const s = await AudioEncoder.isConfigSupported({ codec, sampleRate: sr, numberOfChannels: 2, bitrate: br }); res[codec + " " + br + " " + sr] = s.supported; }
    catch (e) { res[codec + br] = "err " + e.message; }
  }
  return res;
})()`);
console.log(out);
c.close(); srv.close();
