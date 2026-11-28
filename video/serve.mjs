// Tiny static server for the composition (WebCodecs needs a secure context: localhost counts).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createWriteStream, mkdirSync } from "node:fs";
import { extname, join, normalize } from "node:path";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".png": "image/png",
  ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".json": "application/json", ".css": "text/css", ".woff2": "font/woff2", ".mp4": "video/mp4" };
export function serve(root, port = 8765) {
  mkdirSync(join(root, "out"), { recursive: true });
  const srv = createServer(async (req, res) => {
    if (req.method === "POST") {                    // the page saves a rendered file next to the composition
      const name = new URL(req.url, "http://x").searchParams.get("name") || "out.bin";
      if (!/^[\w.-]+$/.test(name)) { res.writeHead(400).end(); return; }
      const out = createWriteStream(join(root, "out", name));
      req.pipe(out); out.on("finish", () => res.writeHead(200).end("ok")); return;
    }
    try {
      const p = normalize(join(root, decodeURIComponent(new URL(req.url, "http://x").pathname)));
      if (!p.startsWith(normalize(root))) { res.writeHead(403).end(); return; }
      const data = await readFile(p.endsWith("\\") || p.endsWith("/") ? join(p, "index.html") : p);
      res.writeHead(200, { "content-type": TYPES[extname(p)] || "application/octet-stream" }).end(data);
    } catch { res.writeHead(404).end(); }
  });
  return new Promise((r) => srv.listen(port, "127.0.0.1", () => r(srv)));
}
