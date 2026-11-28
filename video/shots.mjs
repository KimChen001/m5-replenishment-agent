// 4K screenshots of the real app for the automation scenes (1920x1080 CSS at device scale 2 = 3840x2160).
import { launch } from "./cdp.mjs";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
const tokens = JSON.parse(readFileSync(process.env.TK, "utf8"));       // never printed
const ids = JSON.parse(process.env.IDS || "{}");
mkdirSync("shots", { recursive: true });
const c = await launch({ port: 9338 });
await c.send("Page.enable");
await c.send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 2, mobile: false });
const go = async (url, wait = 2500) => { await c.send("Page.navigate", { url }); await new Promise((r) => setTimeout(r, wait)); };
const shot = async (name) => {
  const r = await c.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`shots/${name}.png`, Buffer.from(r.data, "base64")); console.log("shot", name);
};
const as = async (who) => { await go("http://localhost:3000/login", 1500); await c.evaluate(`localStorage.setItem("replenish_token", ${JSON.stringify(tokens[who])}); true`); };
await as("operator");
await go("http://localhost:3000/", 4000); await shot("home");
await go("http://localhost:3000/inbox", 3500); await shot("inbox");
if (ids.po_A?.length) { await go(`http://localhost:3000/inbox#${ids.po_A[0]}`, 3500); await shot("po_A"); }
if (ids.transfer?.length) { await go(`http://localhost:3000/inbox#${ids.transfer[0]}`, 3500); await shot("transfer"); }
await go("http://localhost:3000/runs", 3500); await shot("runs");
await go("http://localhost:3000/data?tab=forecast", 4000); await shot("forecast");
c.close();
