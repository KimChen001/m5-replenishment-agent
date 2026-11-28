// Re-shoot only the number-lock screens (edit to "cases", then the refusal) at 4K.
// Run ONLY while the API is pointed at the capture copy of the database (video/out/capture.db): Approve is pressed.
import { launch } from "./cdp.mjs";
import { readFileSync, writeFileSync } from "node:fs";
const tokens = JSON.parse(readFileSync(process.env.TK, "utf8"));
const PO = process.env.PO;
// guard: message 230 exists only in capture.db, so the API answers 200 for it only when it runs on the copy
const probe = await fetch("http://127.0.0.1:8000/api/messages/230", { headers: { Authorization: `Bearer ${tokens.operator}` } }).catch(() => null);
if (!probe || probe.status !== 200) { console.log("refusing: the API is not on capture.db", probe && probe.status); process.exit(1); }
const c = await launch({ port: 9342 });
await c.send("Page.enable");
await c.send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 2, mobile: false });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const go = async (url, wait = 3000) => { await c.send("Page.navigate", { url }); await sleep(wait); };
const shot = async (name) => { const r = await c.send("Page.captureScreenshot", { format: "png" }); writeFileSync(`shots/${name}.png`, Buffer.from(r.data, "base64")); console.log("shot", name); };
const click = (label) => c.evaluate(`(() => { const b = [...document.querySelectorAll("button, a")].find(e => e.textContent.trim().startsWith(${JSON.stringify(label)})); if (!b) return false; b.click(); return true; })()`);
await go("http://localhost:3000/login", 1500);
await c.evaluate(`localStorage.setItem("replenish_token", ${JSON.stringify(tokens.operator)}); true`);
await go("about:blank", 300); await go(`http://localhost:3000/inbox#${PO}`, 4000);
console.log("edit:", await click("Edit"));
await sleep(800);
const changed = await c.evaluate(`(() => { const t = document.querySelector("textarea"); if (!t) return "no textarea";
  const v = t.value.replace(" units", " cases");
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, v);
  t.dispatchEvent(new Event("input", { bubbles: true })); return v.includes(" cases") ? "changed" : "NOT changed"; })()`);
console.log("text:", changed);
if (changed === "changed") {
  await sleep(600); await shot("edit_cases");
  console.log("approve:", await click("Approve"));
  await sleep(2500); await shot("edit_refused");
  console.log("message:", await c.evaluate(`[...document.querySelectorAll("*")].map(e => e.childElementCount === 0 ? e.textContent : "").find(s => s.startsWith("edit rejected")) || "(none)"`));
}
c.close();
