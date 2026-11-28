// Decode one frame of our MP4 with WebCodecs (demuxing our own simple layout) and save it as a PNG.
import { launch } from "./cdp.mjs";
import { serve } from "./serve.mjs";
import { writeFileSync } from "node:fs";
const file = process.argv[2] || "out/pipeline_test.mp4", want = Number(process.argv[3] || 150);
const srv = await serve(process.cwd(), 8769);
const c = await launch({ port: 9337 });
await c.send("Page.enable");
await c.send("Page.navigate", { url: "http://127.0.0.1:8769/blank.html" });
await new Promise((r) => setTimeout(r, 500));
const r = await c.evaluate(`(async () => {
  const buf = new Uint8Array(await (await fetch("/${file}")).arrayBuffer());
  const dv = new DataView(buf.buffer);
  const find = (tag, from = 0) => { for (let i = from; i < buf.length - 4; i++) if (buf[i] === tag.charCodeAt(0) && buf[i+1] === tag.charCodeAt(1) && buf[i+2] === tag.charCodeAt(2) && buf[i+3] === tag.charCodeAt(3)) return i; return -1; };
  const sz = find("stsz"), n = dv.getUint32(sz + 12), sizes = []; for (let i = 0; i < n; i++) sizes.push(dv.getUint32(sz + 16 + 4 * i));
  // video is the first track: its stsc/co64 come before the audio track's (chunks may be interleaved with audio)
  const co = find("co64", sz), nc = dv.getUint32(co + 8), chunkOff = []; for (let i = 0; i < nc; i++) chunkOff.push(Number(dv.getBigUint64(co + 12 + 8 * i)));
  const sc = find("stsc", find("stss")), ne = dv.getUint32(sc + 8), rows = []; for (let i = 0; i < ne; i++) rows.push([dv.getUint32(sc + 12 + 12 * i), dv.getUint32(sc + 16 + 12 * i)]);
  const stss = find("stss"), nk = dv.getUint32(stss + 8), keys = []; for (let i = 0; i < nk; i++) keys.push(dv.getUint32(stss + 12 + 4 * i) - 1);
  const ac = find("avcC"), acLen = dv.getUint32(ac - 4) - 8, avcC = buf.slice(ac + 4, ac + 4 + acLen);
  const starts = []; let si = 0;
  for (let ch = 0; ch < nc; ch++) { const per = rows.filter(r => r[0] <= ch + 1).pop()[1]; let p = chunkOff[ch]; for (let j = 0; j < per && si < n; j++, si++) { starts.push(p); p += sizes[si]; } }
  const key = Math.max(...keys.filter(k => k <= ${want}));
  let got = null;
  const dec = new VideoDecoder({ output: (f) => { if (f.timestamp === ${want} * 1000) { got = f; } else f.close(); }, error: (e) => { throw e; } });
  const profile = Array.from(avcC.slice(1, 4)).map(b => b.toString(16).padStart(2, "0")).join("");
  dec.configure({ codec: "avc1." + profile, description: avcC });
  for (let i = key; i <= ${want}; i++)
    dec.decode(new EncodedVideoChunk({ type: i === key ? "key" : "delta", timestamp: i * 1000, data: buf.slice(starts[i], starts[i] + sizes[i]) }));
  await dec.flush();
  const cv = document.createElement("canvas"); cv.width = 1600; cv.height = 900;
  cv.getContext("2d").drawImage(got, ${process.env.CROP || '0,0,3840,2160'}, 0, 0, 1600, 900); got.close();
  return { n, key, png: cv.toDataURL("image/png") };
})()`);
writeFileSync("out/verify.png", Buffer.from(r.png.split(",")[1], "base64"));
console.log({ frames: r.n, decodedFrom: r.key, frame: want });
c.close(); srv.close();
