// Render a contact sheet of stills (one browser session): node contact.mjs 3,10,17 out/sheet.png
import { launch } from "./cdp.mjs";
import { serve } from "./serve.mjs";
import { writeFileSync } from "node:fs";
const times = (process.argv[2] || "1,10").split(",").map(Number), out = process.argv[3] || "out/sheet.png";
const srv = await serve(process.cwd(), 8770);
const c = await launch({ port: 9340 });
await c.send("Page.enable"); await c.send("Runtime.enable");
c.on((m) => { if (m.method === "Runtime.exceptionThrown") console.log("[page error]", m.params.exceptionDetails.exception?.description?.slice(0, 300)); });
await c.send("Page.navigate", { url: "http://127.0.0.1:8770/comp.html" });
await c.evaluate("new Promise(r => { const go = () => window.COMP_READY ? window.COMP_READY.then(r) : setTimeout(go, 50); go(); })");
const url = await c.evaluate(`(async () => {
  const ts = ${JSON.stringify(times)}, cols = 3, w = 640, h = 360, rows = Math.ceil(ts.length / cols);
  const sheet = document.createElement("canvas"); sheet.width = cols * w; sheet.height = rows * (h + 34); const g = sheet.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, sheet.width, sheet.height);
  for (let i = 0; i < ts.length; i++) {
    const png = await window.renderStill(ts[i], 0.25); const im = new Image(); await new Promise(r => { im.onload = r; im.src = png; });
    const x = (i % cols) * w, y = Math.floor(i / cols) * (h + 34); g.drawImage(im, x, y + 34, w, h);
    g.fillStyle = "#000"; g.font = "600 22px sans-serif"; g.fillText("t = " + ts[i] + " s", x + 10, y + 25);
  }
  return sheet.toDataURL("image/png");
})()`);
writeFileSync(out, Buffer.from(url.split(",")[1], "base64")); console.log("sheet ->", out);
c.close(); srv.close();
