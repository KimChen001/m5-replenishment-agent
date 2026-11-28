// Quick diagnostics: is the composition page loading, and how long does the sound take to synthesize?
import { launch } from "./cdp.mjs";
import { serve } from "./serve.mjs";
const srv = await serve(process.cwd(), 8771);
const c = await launch({ port: 9341 });
await c.send("Page.enable"); await c.send("Runtime.enable");
c.on((m) => {
  if (m.method === "Runtime.consoleAPICalled") console.log("[page]", m.params.args.map((x) => x.value ?? x.description).join(" "));
  if (m.method === "Runtime.exceptionThrown") console.log("[page error]", m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
});
await c.send("Page.navigate", { url: "http://127.0.0.1:8771/comp.html" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 20; i++) {
  await sleep(1000);
  const s = await c.evaluate(`JSON.stringify({ scenes: typeof window.SCENES, audio: typeof window.AUDIO, ready: typeof window.COMP_READY, fonts: document.fonts.status, n: [...document.fonts].map(f => f.family + ':' + f.status).slice(0, 8) })`);
  console.log(i, s);
  if (s.includes('"fonts":"loaded"') && s.includes('"ready":"object"')) break;
}
const which = process.argv[2] || "audio";
if (which === "audio") {
  const r = await c.evaluate(`(async () => { const t0 = performance.now(); const ac = new OfflineAudioContext(2, 48000 * 20, 48000); return "ok"; })()`);
  console.log(r);
  const r2 = await Promise.race([c.evaluate(`(async () => { const t0 = performance.now(); const b = await window.AUDIO.render(${Number(process.argv[3] || 20)}); return Math.round(performance.now() - t0) + " ms, " + b.duration + " s"; })()`), sleep(240000).then(() => "TIMEOUT")]);
  console.log("audio:", r2);
}
c.close(); srv.close();
