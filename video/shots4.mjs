// Cut 4 screens: the upload of a workbook in a company's own layout (column matching), and the approval hand-off of
// order A: the operator sends it to the line manager, the manager sees it and approves, the order goes out.
// Run ONLY while the API is pointed at the capture copy of the database (video/out/capture.db): it approves order A.
// TK=<file with {operator, manager} tokens> PO=190 node shots4.mjs [upload] [approve]
import { launch } from "./cdp.mjs";
import { readFileSync, writeFileSync } from "node:fs";
const tokens = JSON.parse(readFileSync(process.env.TK, "utf8"));
const PO = process.env.PO, steps = process.argv.slice(2);
// guard: message 230 exists only in capture.db, so the API answers 200 for it only when it runs on the copy
const probe = await fetch("http://127.0.0.1:8000/api/messages/230", { headers: { Authorization: `Bearer ${tokens.operator}` } }).catch(() => null);
if (!probe || probe.status !== 200) { console.log("refusing: the API is not on capture.db", probe && probe.status); process.exit(1); }
const c = await launch({ port: 9343 });
await c.send("Page.enable");
await c.send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 2, mobile: false });
// the story happens at 7:45 in the morning: the page's clock is moved there (greeting, "last run ... ago")
const morning = new Date(); morning.setHours(7, 45, 0, 0);
await c.send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => { const off = ${morning.getTime()} - Date.now(), R = Date;
  class D extends R { constructor(...a) { a.length ? super(...a) : super(R.now() + off); } static now() { return R.now() + off; } }
  window.Date = D; })();` });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const go = async (url, wait = 3000) => { await c.send("Page.navigate", { url }); await sleep(wait); };
const shot = async (name) => { const r = await c.send("Page.captureScreenshot", { format: "png" }); writeFileSync(`shots/${name}.png`, Buffer.from(r.data, "base64")); console.log("shot", name); };
const click = (label) => c.evaluate(`(() => { const b = [...document.querySelectorAll("button, a")].find(e => e.textContent.trim().startsWith(${JSON.stringify(label)})); if (!b) return false; b.click(); return true; })()`);
const as = async (who) => { await go("http://localhost:3000/login", 1500); await c.evaluate(`localStorage.setItem("replenish_token", ${JSON.stringify(tokens[who])}); true`); await go("about:blank", 300); };
const text = () => c.evaluate(`document.body.innerText.slice(0, 600)`);

if (steps.includes("upload")) {
  await as("operator"); await go("http://localhost:3000/", 3500);
  console.log("open upload:", await click("Upload this week"));
  await sleep(1200);
  const fin = await c.send("Runtime.evaluate", { expression: "document.querySelector('input[type=file]')" });
  await c.send("DOM.setFileInputFiles", { objectId: fin.result.objectId, files: ["C:/Users/chinc/dev/replenish/video/out/week13_stock_count.xlsx"] });
  for (let i = 0; i < 30; i++) { await sleep(1000); const t = await c.evaluate(`document.body.innerText`); if (/fields matched/.test(t) && !/Reading|Matching/.test(t)) break; }
  await sleep(1500); await shot("upload_layout");
  console.log(await c.evaluate(`(document.body.innerText.match(/\\d+ \\/ \\d+ fields matched[^\\n]*/) || ["?"])[0]`));
}
if (steps.includes("approve")) {
  await as("operator"); await go(`http://localhost:3000/inbox#${PO}`, 4000); await shot("op_po_A");
  console.log("operator approve:", await click("Approve, send to manager")); await sleep(3000);
  await go("about:blank", 300); await go(`http://localhost:3000/inbox#${PO}`, 4000); await shot("op_po_A_waiting");
  await as("manager"); await go("http://localhost:3000/inbox", 4000); await shot("mgr_inbox");
  await go("about:blank", 300); await go(`http://localhost:3000/inbox#${PO}`, 4000); await shot("mgr_po_A");
  console.log((await text()).replace(/\n+/g, " | ").slice(0, 400));
  console.log("manager approve:", await click("Approve and send")); await sleep(4000); await shot("mgr_po_A_sent");
  await go("about:blank", 300); await go(`http://localhost:3000/inbox#order-${PO}`, 4500); await shot("order_A_thread");
}
c.close();
