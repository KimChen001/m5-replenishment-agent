import { launch } from "./cdp.mjs";
import { serve } from "./serve.mjs";
import { writeFileSync } from "node:fs";
writeFileSync("blank.html", "<!doctype html><title>probe</title>");
const srv = await serve(process.cwd(), 8766);
const c = await launch({ port: 9334 });
await c.send("Page.enable");
await c.send("Page.navigate", { url: "http://127.0.0.1:8766/blank.html" });
await new Promise((r) => setTimeout(r, 800));
const out = await c.evaluate(`(async () => {
  const res = { secure: isSecureContext, ua: navigator.userAgent.slice(0, 80) };
  for (const [name, codec] of [["h264 5.2", "avc1.640034"], ["h264 5.1", "avc1.640033"], ["vp9", "vp09.00.51.08"], ["av1", "av01.0.12M.08"], ["hevc", "hev1.1.6.L153.B0"]]) {
    for (const hw of ["prefer-hardware", "prefer-software"]) {
      try {
        const s = await VideoEncoder.isConfigSupported({ codec, width: 3840, height: 2160, framerate: 60, bitrate: 60e6, hardwareAcceleration: hw, avc: codec.startsWith("avc") ? {format: "avc"} : undefined });
        res[name + " " + hw] = s.supported;
      } catch (e) { res[name + " " + hw] = "err " + e.message; }
    }
  }
  return res;
})()`);
console.log(out);
c.close(); srv.close();
