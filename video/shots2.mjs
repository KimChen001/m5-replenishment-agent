// Real-UI interactions captured at 4K against the CAPTURE copy of the database (the API must run on it):
// upload dialog with the sample attached (not run), an edit the number lock refuses, the supplier reply view.
import { launch } from "./cdp.mjs";
import { readFileSync, writeFileSync } from "node:fs";
const tokens = JSON.parse(readFileSync(process.env.TK, "utf8"));
const PO = process.env.PO, REPLY = process.env.REPLY, ORDER = process.env.ORDER;
const c = await launch({ port: 9339 });
await c.send("Page.enable");
await c.send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 2, mobile: false });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const go = async (url, wait = 3000) => { await c.send("Page.navigate", { url }); await sleep(wait); };
const shot = async (name) => { const r = await c.send("Page.captureScreenshot", { format: "png" }); writeFileSync(`shots/${name}.png`, Buffer.from(r.data, "base64")); console.log("shot", name); };
const click = (label) => c.evaluate(`(() => { const b = [...document.querySelectorAll("button, a")].find(e => e.textContent.trim().startsWith(${JSON.stringify(label)})); if (!b) return false; b.click(); return true; })()`);
await go("http://localhost:3000/login", 1500);
await c.evaluate(`localStorage.setItem("replenish_token", ${JSON.stringify(tokens.operator)}); true`);
await go("http://localhost:3000/", 4000);
await shot("home");

console.log("open upload:", await click("Upload this week"));
await sleep(1200); await shot("upload_open");
const fin = await c.send("Runtime.evaluate", { expression: "document.querySelector('input[type=file]')" });
await c.send("DOM.setFileInputFiles", { objectId: fin.result.objectId, files: ["C:/Users/chinc/dev/replenish/data/dummy_data_filled.xlsx"] });
await sleep(9000); await shot("upload_matched");
await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
await sleep(800);

// the number lock: change the first " units" to " cases" (plain string replace, no regex), press approve -> refused
await go("about:blank", 300); await go(`http://localhost:3000/inbox#${PO}`, 3500);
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
}

if (REPLY) { await go("about:blank", 300); await go(`http://localhost:3000/inbox#reply-${REPLY}`, 4500); await shot("reply"); }
if (ORDER) { await go("about:blank", 300); await go(`http://localhost:3000/inbox#order-${ORDER}`, 4500); await shot("order_thread"); }
await go("http://localhost:3000/runs", 3500); await shot("runs");
c.close();
