// Render the composition in headless Chrome: stills (PNG previews) or a 60 fps H.264 MP4 encoded in the page.
// node render.mjs still <t> [scale]        -> out/still_<t>.png
// node render.mjs video <from> <to> [name] -> out/<name>.mp4 (3840x2160, 60 fps)
import { launch } from "./cdp.mjs";
import { serve } from "./serve.mjs";
import { writeFileSync } from "node:fs";
const [mode = "still", a = "0", b = "3", name = "test"] = process.argv.slice(2);
const srv = await serve(process.cwd(), 8767);
const c = await launch({ port: 9335 });
await c.send("Page.enable");
await c.send("Runtime.enable");
c.on((m) => { if (m.method === "Runtime.consoleAPICalled") console.log("[page]", m.params.args.map((x) => x.value).join(" ")); });
await c.send("Page.navigate", { url: "http://127.0.0.1:8767/comp.html" });
await c.evaluate("new Promise(r => { const go = () => window.COMP_READY ? window.COMP_READY.then(r) : setTimeout(go, 50); go(); })");
const t0 = Date.now();
if (mode === "still") {
  const scale = Number(b || 0.5);
  const url = await c.evaluate(`window.renderStill(${Number(a)}, ${scale})`);
  writeFileSync(`out/still_${a}.png`, Buffer.from(url.split(",")[1], "base64"));
  console.log(`still ${a}s -> out/still_${a}.png`);
} else {
  const r = await c.evaluate(`window.renderVideo(${Number(a)}, ${Number(b)}, ${JSON.stringify(name + ".mp4")})`);
  console.log(r, `in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
c.close(); srv.close();
