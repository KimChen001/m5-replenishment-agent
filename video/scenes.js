// Scenes of the Replenish video. Logical canvas 1920x1080 (drawn at 2x = 3840x2160); every frame comes from t alone.
(function () {
  const C = {
    ink: "#10231a", inkSoft: "#3c5047", paper: "#f4f7f4", green: "#148a52", greenSoft: "#d9efe2", greenDeep: "#0b5c37",
    mint: "#9fd8b6", amber: "#d08a1c", amberSoft: "#f8e7c4", red: "#c2412d", redSoft: "#f6d9d2", grey: "#9aa8a0",
    line: "#dbe3de", night: "#0d1a14", wall: "#e8eee9", wallDark: "#d3ddd6", desk: "#b9875a", deskDark: "#8f6440",
    navy: "#24365a", skin: "#e8b48f", hair: "#22201f", sky1: "#a7c8e6", sky2: "#f3d6b4", ware: "#efe6d6", box: "#c99a62",
  };
  const FONT = "'Inter', system-ui, sans-serif", HEAD = "'Space Grotesk', 'Inter', sans-serif";
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const seg = (t, a, b) => clamp((t - a) / (b - a));
  const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const easeOut = (x) => 1 - Math.pow(1 - clamp(x), 3);
  const back = (x) => { x = clamp(x); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
  const lerp = (a, b, k) => a + (b - a) * k;
  const rnd = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const fadeIO = (t, a, b, d = 0.5) => Math.min(easeOut(seg(t, a, a + d)), 1 - easeOut(seg(t, b - d, b)));

  // ---------- drawing helpers ----------
  function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
  function box(ctx, x, y, w, h, r, fill, stroke, lw = 2) { rr(ctx, x, y, w, h, r); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); } }
  function text(ctx, s, x, y, { size = 32, weight = 500, color = C.ink, font = FONT, align = "left", alpha = 1 } = {}) {
    if (alpha <= 0) return;
    ctx.save(); ctx.globalAlpha *= alpha; ctx.font = `${weight} ${size}px ${font}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = "alphabetic"; ctx.fillText(s, x, y); ctx.restore();
  }
  function shadow(ctx, blur = 30, y = 10, a = 0.12) { ctx.shadowColor = `rgba(16,35,26,${a})`; ctx.shadowBlur = blur; ctx.shadowOffsetY = y; }
  function noShadow(ctx) { ctx.shadowColor = "transparent"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0; }
  function dot(ctx, x, y, r, fill) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); }
  function check(ctx, x, y, s = 1, color = "#fff") { ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 6 * s; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.beginPath(); ctx.moveTo(x - 12 * s, y); ctx.lineTo(x - 3 * s, y + 9 * s); ctx.lineTo(x + 13 * s, y - 9 * s); ctx.stroke(); ctx.restore(); }
  function chip(ctx, s, x, y, { fill = "rgba(13,26,20,0.72)", color = "#fff", size = 24, alpha = 1 } = {}) {
    if (alpha <= 0) return;
    ctx.save(); ctx.globalAlpha *= alpha; ctx.font = `600 ${size}px ${FONT}`; const w = ctx.measureText(s).width + 36;
    box(ctx, x, y - size - 8, w, size + 22, (size + 22) / 2, fill); text(ctx, s, x + 18, y + 4, { size, weight: 600, color }); ctx.restore();
  }
  function sceneLabel(ctx, s, t, a, b) {                 // the day and time, top left
    const k = fadeIO(t, a, b, 0.6); if (k <= 0) return;
    text(ctx, s, 96, 128 - (1 - k) * 14, { size: 60, weight: 700, font: HEAD, alpha: k });
  }
  function cursor(ctx, x, y, click = 0) {
    if (click > 0 && click < 1) { ctx.save(); ctx.globalAlpha = 1 - click; ctx.strokeStyle = C.green; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(x, y, 14 + 50 * click, 0, Math.PI * 2); ctx.stroke(); ctx.restore(); }
    ctx.save(); ctx.translate(x, y); ctx.scale(1.7, 1.7); shadow(ctx, 10, 3, 0.35);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, 22); ctx.lineTo(6, 17); ctx.lineTo(10, 26); ctx.lineTo(14, 24); ctx.lineTo(10, 15.5); ctx.lineTo(17, 15.5); ctx.closePath();
    ctx.fillStyle = "#fff"; ctx.fill(); noShadow(ctx); ctx.strokeStyle = C.ink; ctx.lineWidth = 1.4; ctx.stroke(); ctx.restore();
  }
  function envelope(ctx, x, y, s, { stroke = C.green, rot = 0, alpha = 1, fill = "#fff" } = {}) {
    ctx.save(); ctx.globalAlpha *= alpha; ctx.translate(x, y); ctx.rotate(rot); ctx.scale(s, s); shadow(ctx, 16, 6, 0.18);
    box(ctx, -40, -27, 80, 54, 8, fill); noShadow(ctx); rr(ctx, -40, -27, 80, 54, 8); ctx.strokeStyle = stroke; ctx.lineWidth = 3; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-38, -24); ctx.lineTo(0, 4); ctx.lineTo(38, -24); ctx.stroke(); ctx.restore();
  }
  const bez = (p0, p1, p2, k) => [lerp(lerp(p0[0], p1[0], k), lerp(p1[0], p2[0], k), k), lerp(lerp(p0[1], p1[1], k), lerp(p1[1], p2[1], k), k)];
  function fly(ctx, from, to, k, opts = {}) {
    if (k <= 0 || k >= 1) return;
    const mid = [(from[0] + to[0]) / 2, Math.min(from[1], to[1]) - (opts.lift ?? 150)], e = ease(k);
    ctx.save(); ctx.setLineDash([6, 10]); ctx.strokeStyle = opts.trail || "rgba(20,138,82,0.35)"; ctx.lineWidth = 3; ctx.beginPath();
    for (let j = 0; j <= 30; j++) { const q = bez(from, mid, to, e * j / 30); j ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }
    ctx.stroke(); ctx.restore();
    const [x, y] = bez(from, mid, to, e);
    envelope(ctx, x, y, opts.s ?? 1, { ...opts, rot: Math.sin(k * Math.PI) * -0.14 });
  }

  // ---------- people ----------
  function personFront(ctx, x, y, s, { top = C.navy, hair = C.hair, skin = C.skin, t = 0, type = 1, cap = null } = {}) {
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    const bob = Math.sin(t * 2.1) * 2;
    ctx.beginPath(); ctx.moveTo(-95, 0); ctx.quadraticCurveTo(-92, -150 + bob, -40, -165 + bob); ctx.lineTo(40, -165 + bob); ctx.quadraticCurveTo(92, -150 + bob, 95, 0); ctx.closePath(); ctx.fillStyle = top; ctx.fill();
    box(ctx, -16, -195 + bob, 32, 40, 10, skin);
    dot(ctx, 0, -245 + bob, 52, skin);
    if (cap) { ctx.beginPath(); ctx.arc(0, -258 + bob, 55, Math.PI, 0); ctx.fillStyle = cap; ctx.fill(); box(ctx, -12, -266 + bob, 84, 14, 7, cap); }
    else { ctx.beginPath(); ctx.arc(0, -255 + bob, 56, Math.PI * 0.95, Math.PI * 2.05); ctx.quadraticCurveTo(58, -225 + bob, 48, -210 + bob); ctx.lineTo(44, -248 + bob); ctx.quadraticCurveTo(0, -270 + bob, -44, -246 + bob); ctx.lineTo(-50, -205 + bob); ctx.quadraticCurveTo(-60, -225 + bob, -56, -250 + bob); ctx.fillStyle = hair; ctx.fill(); }
    const blink = (t % 4.1) < 0.12 ? 0.15 : 1;
    ctx.fillStyle = C.ink; ctx.beginPath(); ctx.ellipse(-18, -240 + bob, 5, 6 * blink, 0, 0, Math.PI * 2); ctx.ellipse(18, -240 + bob, 5, 6 * blink, 0, 0, Math.PI * 2); ctx.fill();
    const tapL = type * Math.max(0, Math.sin(t * 17)) * 7, tapR = type * Math.max(0, Math.sin(t * 15 + 1.7)) * 7;
    ctx.strokeStyle = top; ctx.lineWidth = 34; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(-78, -120 + bob); ctx.quadraticCurveTo(-110, -40, -60, 10 - tapL); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(78, -120 + bob); ctx.quadraticCurveTo(110, -40, 60, 10 - tapR); ctx.stroke();
    dot(ctx, -58, 14 - tapL, 17, skin); dot(ctx, 58, 14 - tapR, 17, skin);
    ctx.restore();
  }
  function personBack(ctx, x, y, s, t) {                // Olivia seen from behind (over-the-shoulder shot)
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    const sway = Math.sin(t * 0.9) * 3, tilt = Math.sin(t * 0.6) * 0.03;
    ctx.beginPath(); ctx.moveTo(-230, 120); ctx.quadraticCurveTo(-225, -60, -110, -95); ctx.lineTo(110, -95); ctx.quadraticCurveTo(225, -60, 230, 120); ctx.closePath(); ctx.fillStyle = C.navy; ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.08)"; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(0, -90); ctx.lineTo(0, 120); ctx.stroke();
    box(ctx, -34, -150, 68, 70, 24, C.skin);
    ctx.save(); ctx.translate(sway, -215); ctx.rotate(tilt);
    dot(ctx, -86, 10, 18, C.skin); dot(ctx, 86, 10, 18, C.skin);
    ctx.beginPath(); ctx.ellipse(0, 0, 92, 104, 0, 0, Math.PI * 2); ctx.fillStyle = C.hair; ctx.fill();
    ctx.beginPath(); ctx.ellipse(-20, -40, 40, 22, -0.5, 0, Math.PI * 2); ctx.fillStyle = "rgba(255,255,255,0.06)"; ctx.fill();
    ctx.restore(); ctx.restore();
  }
  function plant(ctx, x, y, s, t) {
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s); box(ctx, -38, -10, 76, 70, 10, "#cf7b54");
    for (let i = 0; i < 7; i++) { const a = (i - 3) * 0.32 + Math.sin(t * 0.8 + i) * 0.03; ctx.save(); ctx.rotate(a); ctx.beginPath(); ctx.ellipse(0, -70, 16, 62, 0, 0, Math.PI * 2); ctx.fillStyle = i % 2 ? "#3f9b62" : "#2e7d4f"; ctx.fill(); ctx.restore(); }
    ctx.restore();
  }
  function wallClock(ctx, x, y, r, hh, mm) {
    dot(ctx, x, y, r, "#fff"); ctx.strokeStyle = C.inkSoft; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x + Math.sin(a) * r * 0.8, y - Math.cos(a) * r * 0.8); ctx.lineTo(x + Math.sin(a) * r * 0.9, y - Math.cos(a) * r * 0.9); ctx.stroke(); }
    const ha = ((hh % 12) + mm / 60) / 12 * Math.PI * 2, ma = mm / 60 * Math.PI * 2;
    ctx.lineCap = "round"; ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(ha) * r * 0.5, y - Math.cos(ha) * r * 0.5); ctx.stroke();
    ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(ma) * r * 0.75, y - Math.cos(ma) * r * 0.75); ctx.stroke(); dot(ctx, x, y, 6, C.green);
  }
  function officeRoom(ctx, t, minute, sky = [C.sky1, C.sky2]) {
    ctx.fillStyle = C.wall; ctx.fillRect(0, 0, 1920, 1080);
    const g = ctx.createLinearGradient(0, 90, 0, 650); g.addColorStop(0, sky[0]); g.addColorStop(1, sky[1]);
    box(ctx, 80, 90, 460, 560, 18, g);
    ctx.fillStyle = "rgba(60,86,110,0.32)"; for (let i = 0; i < 7; i++) { const w = 46 + rnd(i) * 40, h = 140 + rnd(i + 20) * 240; ctx.fillRect(92 + i * 64, 650 - h, w, h); }
    ctx.strokeStyle = C.wallDark; ctx.lineWidth = 14; rr(ctx, 80, 90, 460, 560, 18); ctx.stroke();
    ctx.lineWidth = 8; ctx.beginPath(); ctx.moveTo(310, 90); ctx.lineTo(310, 650); ctx.moveTo(80, 370); ctx.lineTo(540, 370); ctx.stroke();
    wallClock(ctx, 1640, 200, 76, 7, minute);
    box(ctx, 1420, 380, 420, 16, 6, C.wallDark);
    ["#2e7d4f", "#d08a1c", "#24365a", "#9fd8b6", "#c2412d"].forEach((c, i) => box(ctx, 1450 + i * 60, 270, 44, 110, 6, c));
    ctx.fillStyle = C.desk; ctx.fillRect(0, 760, 1920, 320); ctx.fillStyle = C.deskDark; ctx.fillRect(0, 760, 1920, 16);
    plant(ctx, 1640, 740, 1.1, t);
  }
  function monitorFrame(ctx, x, y, w, h, draw) {
    shadow(ctx, 40, 18, 0.25); box(ctx, x - 18, y - 18, w + 36, h + 36, 22, "#1d2a24"); noShadow(ctx);
    ctx.save(); rr(ctx, x, y, w, h, 8); ctx.clip(); draw(); ctx.restore();
    box(ctx, x + w / 2 - 50, y + h + 18, 100, 70, 8, "#2a3a33");
  }

  // ---------- real app screenshots ----------
  const IMG = {}, SW = 3840, SH = 2160;
  // draw screenshot `name` into rect (dx,dy,dw,dh) with camera zoom z centred on screenshot point (fx,fy) in screenshot px
  function shotCam(ctx, name, dx, dy, dw, dh, z = 1, fx = SW / 2, fy = SH / 2, alpha = 1) {
    const im = IMG[name]; const sw = SW / z, sh = sw * dh / dw;
    const sx = clamp(fx - sw / 2, 0, SW - sw), sy = clamp(fy - sh / 2, 0, SH - sh);
    if (alpha > 0) {
      ctx.save(); ctx.globalAlpha *= alpha;
      if (im) { ctx.imageSmoothingQuality = "high"; ctx.drawImage(im, sx, sy, sw, sh, dx, dy, dw, dh); } else { box(ctx, dx, dy, dw, dh, 0, "#fff"); text(ctx, `[${name}]`, dx + 40, dy + 80); }
      ctx.restore();
    }
    return (px, py) => [dx + (px - sx) * dw / sw, dy + (py - sy) * dh / sh];   // screenshot px -> screen
  }
  function browser(ctx, x, y, w, h, url) {                // window chrome; returns the content rect
    shadow(ctx, 60, 24, 0.22); box(ctx, x, y, w, h, 22, "#fff"); noShadow(ctx);
    box(ctx, x, y, w, 56, 22, "#eef2ef"); ctx.fillStyle = "#eef2ef"; ctx.fillRect(x, y + 34, w, 22);
    [C.red, C.amber, C.green].forEach((c, i) => dot(ctx, x + 32 + i * 28, y + 28, 9, c));
    box(ctx, x + 140, y + 12, w - 520, 32, 16, "#fff"); text(ctx, url, x + 164, y + 35, { size: 18, color: C.inkSoft });
    box(ctx, x + w - 350, y + 12, 320, 32, 16, C.greenSoft); dot(ctx, x + w - 328, y + 28, 7, C.green);
    text(ctx, "Real app · sample data", x + w - 310, y + 35, { size: 18, weight: 600, color: C.greenDeep });
    return [x, y + 56, w, h - 56];
  }
  // keyframed camera over screenshots: keys = [{t, img, z, fx, fy}], crossfades when the image changes
  function camera(keys, t) {
    let i = 0; while (i < keys.length - 1 && t >= keys[i + 1].t) i++;
    const a = keys[i], b = keys[Math.min(i + 1, keys.length - 1)];
    const k = b === a ? 0 : ease(seg(t, a.t, b.t));
    if (a.img === b.img) return [{ img: a.img, z: lerp(a.z, b.z, k), fx: lerp(a.fx, b.fx, k), fy: lerp(a.fy, b.fy, k), alpha: 1 }];
    const xf = seg(t, b.t - 0.35, b.t);
    return [{ img: a.img, z: a.z, fx: a.fx, fy: a.fy, alpha: 1 }, { img: b.img, z: b.z, fx: b.fx, fy: b.fy, alpha: xf }];
  }
  function pathAt(points, t) {                           // cursor path [[x, y, t], ...] in screen px
    let x = points[0][0], y = points[0][1];
    for (let i = 1; i < points.length; i++) if (t >= points[i - 1][2]) { const k = ease(seg(t, points[i - 1][2], points[i][2])); x = lerp(points[i - 1][0], points[i][0], k); y = lerp(points[i - 1][1], points[i][1], k); }
    return [x, y];
  }
  const clickAt = (t, times) => { for (const c of times) if (t >= c && t < c + 0.6) return (t - c) / 0.6; return 0; };

  // ---------- scene 1 (0-20 s): Monday 7:40, over the shoulder, 300 positions collapse to 13 ----------
  const PICKS = (() => { const s = new Set(); let i = 0; while (s.size < 13) s.add(Math.floor(rnd(i++ + 7) * 300)); return [...s]; })();
  const STORES = ["CA_1", "CA_2", "CA_3", "CA_4", "TX_1", "TX_2", "TX_3", "WI_1", "WI_2", "WI_3"];
  function gridScreen(ctx, x, y, w, h, t, k) {
    ctx.fillStyle = "#fff"; ctx.fillRect(x, y, w, h);
    const head = 1 - ease(seg(k, 0, 0.4));
    ctx.fillStyle = "#eef3ef"; ctx.globalAlpha = head; ctx.fillRect(x, y, w, 56); ctx.globalAlpha = 1;
    text(ctx, "Stock count · 2016-03-31 · 30 items × 10 stores", x + 26, y + 37, { size: 24, weight: 600, alpha: head });
    const cw = (w - 130) / 30, ch = (h - 100) / 10, sweep = seg(t, 0.2, 2.2);
    STORES.forEach((s, j) => text(ctx, s, x + 22, y + 80 + j * ch + ch * 0.55, { size: 17, color: C.inkSoft, alpha: head }));
    for (let i = 0; i < 300; i++) {
      const col = i % 30, row = Math.floor(i / 30), cx = x + 106 + col * cw + cw / 2, cy = y + 74 + row * ch + ch / 2;
      const p = PICKS.indexOf(i), scanned = sweep * 30 > col;
      if (p < 0) { ctx.globalAlpha = 1 - ease(seg(k, 0, 0.5)) * 0.92; box(ctx, cx - cw * 0.38, cy - ch * 0.3, cw * 0.76, ch * 0.6, 4, scanned ? "#e4ece6" : "#cfdcd3"); ctx.globalAlpha = 1; }
      else {
        const m = ease(seg(k, 0.2, 0.85)), tx = x + w / 2 + (p - 6) * 50, ty = y + h * 0.78;
        const px = lerp(cx, tx, m), py = lerp(cy, ty, m), sz = lerp(1, 1.7, m);
        box(ctx, px - cw * 0.38 * sz, py - ch * 0.3 * sz, cw * 0.76 * sz, ch * 0.6 * sz, 5, scanned ? C.green : "#cfdcd3");
      }
    }
    if (scanned(sweep) && sweep < 1) { const sx = x + 106 + sweep * 30 * cw; ctx.fillStyle = "rgba(20,138,82,0.18)"; ctx.fillRect(sx - 30, y + 60, 30, h - 70); }
    const a = ease(seg(k, 0.65, 1));
    text(ctx, "13", x + w / 2, y + h * 0.43, { size: 130, weight: 700, font: HEAD, align: "center", color: C.green, alpha: a });
    text(ctx, "decisions for a person", x + w / 2, y + h * 0.43 + 52, { size: 32, weight: 600, align: "center", alpha: a });
    function scanned(v) { return v > 0; }
  }
  function sceneOffice(ctx, t) {
    const push = ease(seg(t, 6, 11.5)), zoom = lerp(1, 2.05, push), cx = lerp(960, 960, push), cy = lerp(540, 470, push);
    ctx.save(); ctx.translate(960, 540); ctx.scale(zoom, zoom); ctx.translate(-cx, -cy);
    officeRoom(ctx, t, 40 + Math.floor(t / 7));
    monitorFrame(ctx, 560, 245, 800, 450, () => gridScreen(ctx, 560, 245, 800, 450, Math.max(0, t - 11.5), ease(seg(t, 14, 18))));
    box(ctx, 1290, 790, 70, 80, 12, "#fff");
    personBack(ctx, 900, 1100, 1.25, t);
    ctx.restore();
    sceneLabel(ctx, "Monday, 7:40", t, 0.3, 6.2);
  }

  // ---------- scene 2 (20-40 s): forecast is solved; the hard part is after it; emails to three kinds of people ----------
  function avatar(ctx, x, y, kind, label, sub, k, count) {
    ctx.save(); ctx.globalAlpha *= k; ctx.translate(x, y);
    shadow(ctx, 30, 10, 0.12); box(ctx, -170, -70, 340, 150, 24, "#fff", C.line, 2); noShadow(ctx);
    dot(ctx, -112, 5, 40, kind === "supplier" ? C.amberSoft : kind === "store" ? C.greenSoft : "#dfe6f3");
    ctx.fillStyle = kind === "supplier" ? C.amber : kind === "store" ? C.green : C.navy;
    if (kind === "supplier") { ctx.fillRect(-138, -8, 34, 24); ctx.fillRect(-104, 0, 18, 16); dot(ctx, -128, 20, 6, ctx.fillStyle); dot(ctx, -96, 20, 6, ctx.fillStyle); }
    if (kind === "store") { ctx.fillRect(-134, -6, 44, 30); ctx.beginPath(); ctx.moveTo(-140, -6); ctx.lineTo(-112, -24); ctx.lineTo(-84, -6); ctx.fill(); }
    if (kind === "manager") { dot(ctx, -112, -8, 13, ctx.fillStyle); ctx.beginPath(); ctx.ellipse(-112, 22, 22, 13, 0, Math.PI, 0); ctx.fill(); }
    text(ctx, label, -52, -4, { size: 30, weight: 700, font: HEAD });
    text(ctx, sub, -52, 32, { size: 21, color: C.inkSoft });
    if (count > 0) { dot(ctx, 150, -62, 26, C.green); text(ctx, String(count), 150, -53, { size: 24, weight: 700, color: "#fff", align: "center" }); }
    ctx.restore();
  }
  function sceneChain(ctx, t) {
    ctx.fillStyle = C.paper; ctx.fillRect(0, 0, 1920, 1080);
    const nodes = [
      { x: 300, label: "Forecast", sub: "XGBoost · Project 1", done: true },
      { x: 760, label: "Stock projection", sub: "day by day, per store" },
      { x: 1220, label: "Orders & transfers", sub: "EOQ · minimums · cheaper move" },
      { x: 1660, label: "Emails", sub: "written, checked, approved" },
    ];
    const Y = 380;
    nodes.forEach((n, i) => {
      const k = back(seg(t, 0.3 + i * 0.6, 1.1 + i * 0.6)); if (k <= 0) return;
      ctx.save(); ctx.translate(n.x, Y); ctx.scale(k, k);
      shadow(ctx, 30, 12, 0.12); box(ctx, -180, -95, 360, 190, 22, n.done ? C.greenSoft : "#fff", n.done ? C.green : C.line, 3); noShadow(ctx);
      text(ctx, n.label, 0, -4, { size: 36, weight: 700, font: HEAD, align: "center" });
      text(ctx, n.sub, 0, 42, { size: 22, color: C.inkSoft, align: "center" });
      if (n.done) { dot(ctx, 150, -82, 28, C.green); check(ctx, 150, -82, 1); }
      ctx.restore();
      if (i > 0) {
        const a = seg(t, 0.9 + i * 0.6, 1.4 + i * 0.6), x0 = nodes[i - 1].x + 185, x1 = n.x - 185;
        ctx.strokeStyle = C.grey; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(x0, Y); ctx.lineTo(lerp(x0, x1, a), Y); ctx.stroke();
        if (a >= 1) for (let p = 0; p < 3; p++) dot(ctx, lerp(x0, x1, (t * 0.6 + p / 3) % 1), Y, 6, C.green);
      }
    });
    const hard = ease(seg(t, 4.2, 5.2));
    if (hard > 0) {
      ctx.save(); ctx.globalAlpha = hard; ctx.setLineDash([14, 12]); ctx.strokeStyle = C.amber; ctx.lineWidth = 4; rr(ctx, 555, 245, 1310, 275, 30); ctx.stroke(); ctx.restore();
      text(ctx, "the hard part", 1210, 222, { size: 30, weight: 600, color: C.amber, align: "center", alpha: hard });
      text(ctx, "solved", 300, 222, { size: 30, weight: 600, color: C.green, align: "center", alpha: hard });
    }
    const R = [{ x: 560, kind: "supplier", label: "Suppliers", sub: "purchase orders · 5" }, { x: 960, kind: "store", label: "Stores", sub: "delivery notices · 10" },
      { x: 1360, kind: "manager", label: "Line manager", sub: "approvals · run summary" }];
    R.forEach((r, i) => {
      const k = easeOut(seg(t, 6 + i * 0.3, 6.8 + i * 0.3));
      const sent = [0, 1, 2, 3, 4, 5, 6, 7].filter((j) => t > 7.5 + j * 1.1 + i * 0.37 + 1.4).length;
      avatar(ctx, r.x, 820, r.kind, r.label, r.sub, k, Math.min(sent, i === 0 ? 5 : i === 1 ? 10 : 2));
      for (let j = 0; j < 8; j++) { const st = 7.5 + j * 1.1 + i * 0.37; fly(ctx, [1660, Y + 95], [r.x + 150, 760], seg(t, st, st + 1.4), { s: 0.62, lift: 60 }); }
    });
  }

  // ---------- scene 3 (40-65 s): the agent at work in the real app ----------
  const BX = 120, BY = 36, BW = 1680, BH = 1001;
  function sceneApp(ctx, t) {
    ctx.fillStyle = "#dde7e1"; ctx.fillRect(0, 0, 1920, 1080);
    const keys = [
      { t: 0, img: "home", z: 1, fx: 1920, fy: 1080 }, { t: 2.6, img: "home", z: 1, fx: 1920, fy: 1080 },
      { t: 3.0, img: "upload_open", z: 1, fx: 1920, fy: 1080 }, { t: 4.6, img: "upload_open", z: 1, fx: 1920, fy: 1080 },
      { t: 5.0, img: "upload_matched", z: 1, fx: 1920, fy: 1080 }, { t: 6.4, img: "upload_matched", z: 1.6, fx: 1900, fy: 760 },
      { t: 8.6, img: "upload_matched", z: 1, fx: 1920, fy: 1080 }, { t: 10.0, img: "runs", z: 1, fx: 1920, fy: 1080 },
      { t: 11.5, img: "runs", z: 1.55, fx: 2150, fy: 640 }, { t: 15.5, img: "runs", z: 1.55, fx: 2150, fy: 640 },
      { t: 16.0, img: "home", z: 1, fx: 1920, fy: 1080 }, { t: 18.5, img: "home", z: 2.0, fx: 2200, fy: 460 }, { t: 25, img: "home", z: 2.0, fx: 2200, fy: 460 },
    ];
    const url = t < 10 ? "localhost:3000/" : t < 16 ? "localhost:3000/runs" : "localhost:3000/";
    const [cx0, cy0, cw0, ch0] = browser(ctx, BX, BY, BW, BH, url);
    let map = null;
    ctx.save(); rr(ctx, cx0, cy0, cw0, ch0, 0); ctx.clip();
    for (const v of camera(keys, t)) { const m = shotCam(ctx, v.img, cx0, cy0, cw0, ch0, v.z, v.fx, v.fy, v.alpha); if (v.alpha === 1) map = m; }
    // the workbook dropping into the dialog
    if (t > 3.6 && t < 5.1) { const k = ease(seg(t, 3.6, 4.6)); const [x, y] = map(1920, 1000); ctx.save(); ctx.globalAlpha = 1 - seg(t, 4.7, 5.1); shadow(ctx, 20, 8, 0.3); box(ctx, x - 60, lerp(y - 380, y - 70, k), 120, 150, 12, C.greenSoft, C.green, 3); noShadow(ctx); text(ctx, "XLSX", x, lerp(y - 380, y - 70, k) + 86, { size: 26, weight: 700, color: C.green, align: "center" }); ctx.restore(); }
    // highlights on real UI elements (screenshot coordinates)
    if (t > 6.6 && t < 8.4) { const [x, y] = map(2140, 392), [x2, y2] = map(2700, 392); const a = fadeIO(t, 6.6, 8.4, 0.3); ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.green; ctx.lineWidth = 5; rr(ctx, x - 20, y - 34, x2 - x + 40, 68, 16); ctx.stroke(); ctx.restore(); }
    if (t > 19) { const [x, y] = map(1430, 250), [x2, y2] = map(2965, 610); ctx.save(); ctx.globalAlpha = ease(seg(t, 19, 19.6)); ctx.strokeStyle = C.green; ctx.lineWidth = 6; rr(ctx, x - 14, y - 14, x2 - x + 28, y2 - y + 28, 22); ctx.stroke(); ctx.restore(); }
    ctx.restore();
    // virtual cursor: upload button, run the agent, (How it ran), back home
    if (map) {
      const P = [[960, 700, 0], [1330, 141, 1.8], [1330, 141, 2.4], [700, 909, 7.6], [700, 909, 8.4]];
      const [x, y] = pathAt(P, t);
      if (t < 9.6) cursor(ctx, x, y, clickAt(t, [2.0, 8.0]));
    }
  }

  // ---------- scene 4 (65-85 s): the number lock ----------
  function sceneLock(ctx, t) {
    ctx.fillStyle = "#dde7e1"; ctx.fillRect(0, 0, 1920, 1080);
    if (t < 9.5) {
      const keys = [{ t: 0, img: "po_A", z: 1, fx: 1920, fy: 1080 }, { t: 1.6, img: "po_A", z: 1.7, fx: 2560, fy: 950 },
        { t: 2.6, img: "edit_cases", z: 1.7, fx: 2560, fy: 950 }, { t: 4.8, img: "edit_cases", z: 1.7, fx: 2560, fy: 950 },
        { t: 5.3, img: "edit_refused", z: 1.7, fx: 2560, fy: 760 }, { t: 9.5, img: "edit_refused", z: 1.7, fx: 2560, fy: 760 }];
      const [cx0, cy0, cw0, ch0] = browser(ctx, BX, BY, BW, BH, "localhost:3000/inbox");
      let map;
      ctx.save(); rr(ctx, cx0, cy0, cw0, ch0, 0); ctx.clip();
      for (const v of camera(keys, t)) { const m = shotCam(ctx, v.img, cx0, cy0, cw0, ch0, v.z, v.fx, v.fy, v.alpha); if (v.alpha === 1) map = m; }
      if (t > 3 && t < 4.9) { const [x, y] = map(2560, 1000); const a = fadeIO(t, 3, 4.9, 0.3); ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.amber; ctx.lineWidth = 5; rr(ctx, x - 150, y - 34, 300, 66, 14); ctx.stroke(); ctx.restore(); }
      if (t > 5.6) { const [x, y] = map(1910, 580), [x2] = map(3220, 580); ctx.save(); ctx.globalAlpha = ease(seg(t, 5.6, 6.1)); ctx.strokeStyle = C.red; ctx.lineWidth = 5; rr(ctx, x - 16, y - 32, x2 - x + 32, 60, 14); ctx.stroke(); ctx.restore(); }
      ctx.restore();
      return;
    }
    // the rule, drawn: code computes numbers, the model writes words, a changed number bounces off the lock
    const u = t - 9.5, a = easeOut(seg(u, 0, 0.6));
    ctx.fillStyle = C.paper; ctx.fillRect(0, 0, 1920, 1080);
    [[180, "Code", "computes every number", C.green], [1040, "Language model", "writes the words", C.navy]].forEach(([x, h, s, col], i) => {
      ctx.save(); ctx.globalAlpha = a; shadow(ctx, 30, 12, 0.1); box(ctx, x, 190, 700, 560, 28, "#fff", C.line, 2); noShadow(ctx);
      text(ctx, h, x + 48, 270, { size: 46, weight: 700, font: HEAD, color: col }); text(ctx, s, x + 48, 318, { size: 28, color: C.inkSoft }); ctx.restore();
    });
    const rows = [["FOODS_1_085", "CA_1", "288"], ["FOODS_1_162", "CA_1", "126"], ["FOODS_1_067", "CA_2", "216"], ["…", "", ""], ["Total", "", "3,804 units"]];
    rows.forEach((r, i) => { const k = easeOut(seg(u, 0.6 + i * 0.25, 1.1 + i * 0.25)); text(ctx, r[0], 230, 420 + i * 62, { size: 30, alpha: k, weight: i === 4 ? 700 : 500 }); text(ctx, r[1], 520, 420 + i * 62, { size: 30, alpha: k, color: C.inkSoft }); text(ctx, r[2], 830, 420 + i * 62, { size: 30, alpha: k, align: "right", weight: i === 4 ? 700 : 500 }); });
    const line = "Please find purchase order PO-…-SUP-A for", typed = line.slice(0, Math.floor(seg(u, 1.6, 3.2) * line.length));
    text(ctx, typed, 1090, 440, { size: 30 });
    const bad = u > 4.2 && u < 7.4, word = bad ? "3,804 cases." : "3,804 units.";
    if (u > 3.3) text(ctx, word, 1090, 492, { size: 34, weight: 700, color: bad ? C.red : C.green, alpha: easeOut(seg(u, 3.3, 3.7)) });
    if (u > 4.4) {                                        // the lock in the middle
      const k = back(seg(u, 4.4, 5)); ctx.save(); ctx.translate(960, 470); ctx.scale(k, k);
      dot(ctx, 0, 0, 74, bad ? C.red : C.green); ctx.strokeStyle = "#fff"; ctx.lineWidth = 9; ctx.beginPath(); ctx.arc(0, -16, 22, Math.PI, 0); ctx.stroke(); box(ctx, -30, -10, 60, 46, 8, "#fff"); ctx.restore();
    }
    if (u > 5) text(ctx, bad ? "Number check failed → back to the template" : "Every number matches the plan → a person approves", 1390, 620, { size: 28, weight: 600, color: bad ? C.red : C.green, align: "center", alpha: easeOut(seg(u, 5, 5.4)) });
    if (u > 7.4) { dot(ctx, 1540, 482, 24, C.green); check(ctx, 1540, 482, 0.8); }
    text(ctx, "Orders over $1,000 still need the line manager.", 960, 880, { size: 34, weight: 600, align: "center", alpha: easeOut(seg(u, 8, 8.6)) });
  }

  // ---------- scene 5 (85-115 s): Wednesday, the supplier writes back ----------
  function warehouse(ctx, t) {
    ctx.fillStyle = C.ware; ctx.fillRect(0, 0, 1920, 1080);
    for (let r = 0; r < 3; r++) { box(ctx, 1080, 180 + r * 190, 760, 14, 4, "#9a8466"); for (let i = 0; i < 6; i++) box(ctx, 1100 + i * 122, 70 + r * 190 + (i % 2) * 20, 104, 110 - (i % 2) * 20, 6, i % 3 ? C.box : "#b5834e"); }
    ctx.fillStyle = "#cdb995"; ctx.fillRect(0, 760, 1920, 320); ctx.fillStyle = "#b9a37c"; ctx.fillRect(0, 760, 1920, 14);
    monitorFrame(ctx, 200, 250, 760, 420, () => { ctx.fillStyle = "#fff"; ctx.fillRect(200, 250, 760, 420);
      ctx.fillStyle = "#eef3ef"; ctx.fillRect(200, 250, 760, 64); text(ctx, "Re: Purchase order PO-20160331-SUP-B", 230, 293, { size: 26, weight: 600 });
      const l1 = "Hello, we can only ship 220 units of", l2 = "FOODS_2_204 this week; everything else", l3 = "ships as ordered.", k = seg(t, 0.8, 4.2) * (l1.length + l2.length + l3.length);
      text(ctx, l1.slice(0, k), 230, 370, { size: 30 }); text(ctx, l2.slice(0, Math.max(0, k - l1.length)), 230, 418, { size: 30 }); text(ctx, l3.slice(0, Math.max(0, k - l1.length - l2.length)), 230, 466, { size: 30 }); });
    personFront(ctx, 580, 1130, 1.25, { t, type: t < 4.2 ? 1 : 0, top: "#7a4a2b", cap: "#d08a1c" });
    text(ctx, "Supplier B · order desk", 200, 214, { size: 28, weight: 600, color: C.inkSoft });
  }
  function sceneReply(ctx, t) {
    if (t < 7) {
      warehouse(ctx, t);
      fly(ctx, [900, 400], [1980, 260], seg(t, 4.4, 6.6), { s: 1.3, lift: 220 });
      sceneLabel(ctx, "Wednesday, 11:05", t, 0.3, 6.8);
      return;
    }
    if (t < 17) {
      ctx.fillStyle = "#dde7e1"; ctx.fillRect(0, 0, 1920, 1080);
      const u = t - 7, keys = [{ t: 0, img: "reply", z: 1, fx: 1920, fy: 1080 }, { t: 2.2, img: "reply", z: 1.65, fx: 2550, fy: 560 }, { t: 5.2, img: "reply", z: 1.65, fx: 2550, fy: 1380 }, { t: 12, img: "reply", z: 1.65, fx: 2550, fy: 1380 }];
      const [cx0, cy0, cw0, ch0] = browser(ctx, BX, BY, BW, BH, "localhost:3000/inbox");
      let map; ctx.save(); rr(ctx, cx0, cy0, cw0, ch0, 0); ctx.clip();
      for (const v of camera(keys, u)) { const m = shotCam(ctx, v.img, cx0, cy0, cw0, ch0, v.z, v.fx, v.fy, v.alpha); if (v.alpha === 1) map = m; }
      if (u > 6) { const [x, y] = map(1760, 1330), [x2, y2] = map(3110, 1600); ctx.save(); ctx.globalAlpha = ease(seg(u, 6, 6.5)); ctx.strokeStyle = C.amber; ctx.lineWidth = 6; rr(ctx, x - 12, y - 12, x2 - x + 24, y2 - y + 24, 20); ctx.stroke(); ctx.restore(); }
      ctx.restore();
      if (t < 7.6) { ctx.fillStyle = `rgba(221,231,225,${1 - seg(t, 7, 7.6)})`; ctx.fillRect(0, 0, 1920, 1080); }
      return;
    }
    // the split, drawn: 552 ordered for WI_1 and WI_3, the supplier can ship 220
    const u = t - 17;
    ctx.fillStyle = C.paper; ctx.fillRect(0, 0, 1920, 1080);
    text(ctx, "FOODS_2_204 · ordered 552 · supplier can ship 220", 960, 150, { size: 40, weight: 700, font: HEAD, align: "center", alpha: easeOut(seg(u, 0, 0.6)) });
    const stores = [{ x: 560, name: "WI_1", got: 220, note: "runs out first: gets the 220" }, { x: 1360, name: "WI_3", got: 0, note: "nothing coming now" }];
    stores.forEach((s, i) => {
      const k = easeOut(seg(u, 0.6 + i * 0.3, 1.2 + i * 0.3));
      ctx.save(); ctx.globalAlpha = k; shadow(ctx, 30, 10, 0.1); box(ctx, s.x - 260, 260, 520, 300, 26, "#fff", C.line, 2); noShadow(ctx);
      text(ctx, s.name, s.x, 340, { size: 48, weight: 700, font: HEAD, align: "center" });
      text(ctx, `${Math.round(s.got * easeOut(seg(u, 1.6, 3)))} units`, s.x, 420, { size: 40, weight: 700, color: s.got ? C.green : C.red, align: "center" });
      text(ctx, s.note, s.x, 470, { size: 24, color: C.inkSoft, align: "center" }); ctx.restore();
      if (u > 3.4) { const a = back(seg(u, 3.4 + i * 0.2, 3.9 + i * 0.2)); ctx.save(); ctx.translate(s.x + 200, 280); ctx.scale(a, a); box(ctx, -60, -24, 120, 48, 24, C.amberSoft, C.amber, 2); text(ctx, "Held", 0, 9, { size: 24, weight: 700, color: C.amber, align: "center" }); ctx.restore(); }
    });
    if (u > 4.5) {                                         // WI_2 could cover WI_3, but moving costs more than buying
      const k = easeOut(seg(u, 4.5, 5.2)); ctx.save(); ctx.globalAlpha = k;
      box(ctx, 1260, 640, 360, 140, 22, "#fff", C.line, 2); text(ctx, "WI_2", 1440, 700, { size: 40, weight: 700, font: HEAD, align: "center" }); text(ctx, "has spare stock", 1440, 745, { size: 24, color: C.inkSoft, align: "center" });
      ctx.setLineDash([10, 10]); ctx.strokeStyle = C.grey; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(1400, 640); ctx.lineTo(1380, 570); ctx.stroke(); ctx.setLineDash([]);
      ctx.restore();
      text(ctx, "moving it costs more than buying → no transfer", 1440, 830, { size: 26, weight: 600, color: C.red, align: "center", alpha: easeOut(seg(u, 5.6, 6.2)) });
    }
    if (u > 6.8) {                                         // the note to the manager
      const k = easeOut(seg(u, 6.8, 7.4)); fly(ctx, [960, 560], [600, 760], seg(u, 6.8, 8.2), { s: 0.9, lift: 80 });
      ctx.save(); ctx.globalAlpha = seg(u, 8, 8.5); box(ctx, 120, 650, 960, 220, 22, "#fff", C.green, 3);
      text(ctx, "To the line manager", 160, 705, { size: 26, weight: 700, color: C.green });
      text(ctx, "“WI_3 remains uncovered by 66 units of FOODS_2_204.", 160, 760, { size: 26 });
      text(ctx, "WI_2 has spare stock, but moving it would cost more than buying.”", 160, 805, { size: 26 });
      ctx.restore(); if (k) {}
    }
  }

  // ---------- scene 6 (115-140 s): the scorecard ----------
  function sceneScore(ctx, t) {
    ctx.fillStyle = C.paper; ctx.fillRect(0, 0, 1920, 1080);
    text(ctx, "Tested the hard way", 960, 170, { size: 60, weight: 700, font: HEAD, align: "center", alpha: easeOut(seg(t, 0.2, 0.8)) });
    const cards = [
      { big: () => `${Math.round(lerp(300, 13, easeOut(seg(t, 1.2, 3))))}`, unit: "decisions", sub: "instead of 300 rows to read", tail: "Monday's plan, 30 items × 10 stores" },
      { big: () => `${Math.round(lerp(0, 27, easeOut(seg(t, 3.6, 5.2))))}/27`, unit: "replies read right", sub: "by the language model", tail: "fallback rules 85%: never send alone" },
      { big: () => `$${Math.round(lerp(6060, 414, easeOut(seg(t, 6, 8.2)))).toLocaleString("en-US")}`, unit: "sales lost", sub: "with the plan · $6,060 doing nothing", tail: "replay on real sales, April 1–28, 2016" },
    ];
    cards.forEach((c, i) => {
      const k = back(seg(t, 0.8 + i * 2.4, 1.4 + i * 2.4)); if (k <= 0) return;
      const x = 100 + i * 600, m = 260;
      ctx.save(); ctx.translate(x + m, 560); ctx.scale(k, k); ctx.translate(-x - m, -560);
      shadow(ctx, 40, 14, 0.12); box(ctx, x, 290, 520, 540, 30, "#fff", C.line, 2); noShadow(ctx);
      text(ctx, c.big(), x + m, 500, { size: 120, weight: 700, font: HEAD, align: "center", color: C.green });
      text(ctx, c.unit, x + m, 570, { size: 36, weight: 700, align: "center" });
      text(ctx, c.sub, x + m, 620, { size: 23, color: C.inkSoft, align: "center" });
      ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x + 50, 700); ctx.lineTo(x + 470, 700); ctx.stroke();
      text(ctx, c.tail, x + m, 760, { size: 21, color: C.inkSoft, align: "center" });
      ctx.restore();
    });
    text(ctx, "Stock and costs in the sample are invented; the plan is only as good as the count it's given.", 960, 950, { size: 26, color: C.inkSoft, align: "center", alpha: easeOut(seg(t, 10, 11)) });
  }

  // ---------- scene 7 (140-170 s): rollout, then the title ----------
  function sceneRollout(ctx, t) {
    if (t < 20) {
      ctx.fillStyle = C.paper; ctx.fillRect(0, 0, 1920, 1080);
      text(ctx, "Start small, earn trust", 960, 170, { size: 60, weight: 700, font: HEAD, align: "center", alpha: easeOut(seg(t, 0.2, 0.8)) });
      const steps = [["1", "One store per state", "CA_1 · TX_1 · WI_1"], ["2", "Store notices go out alone", "orders still approved by people"], ["3", "Raise the limits", "as the numbers hold up"]];
      steps.forEach((s, i) => {
        const k = easeOut(seg(t, 1 + i * 1.6, 1.8 + i * 1.6)), x = 300 + i * 620;
        ctx.save(); ctx.globalAlpha = k;
        dot(ctx, x + 60, 480, 54, i <= Math.floor(seg(t, 1, 6.5) * 3 - 0.01) ? C.green : C.line); text(ctx, s[0], x + 60, 497, { size: 48, weight: 700, color: "#fff", align: "center", font: HEAD });
        text(ctx, s[1], x + 60, 600, { size: 34, weight: 700, align: "center" }); text(ctx, s[2], x + 60, 645, { size: 24, color: C.inkSoft, align: "center" });
        if (i < 2) { ctx.strokeStyle = C.line; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(x + 130, 480); ctx.lineTo(x + 550, 480); ctx.stroke(); }
        ctx.restore();
      });
      return;
    }
    const u = t - 20;
    ctx.fillStyle = C.night; ctx.fillRect(0, 0, 1920, 1080);
    text(ctx, "The routine runs itself.", 960, 480, { size: 104, weight: 700, font: HEAD, color: "#fff", align: "center", alpha: easeOut(seg(u, 0.3, 1.3)) });
    text(ctx, "You decide the exceptions.", 960, 610, { size: 104, weight: 700, font: HEAD, color: C.mint, align: "center", alpha: easeOut(seg(u, 1.4, 2.4)) });
    text(ctx, "Replenish · 15.071 Project 2 · Kayla · Marco · Zhixin", 960, 760, { size: 30, color: "rgba(255,255,255,0.6)", align: "center", alpha: easeOut(seg(u, 2.6, 3.4)) });
    text(ctx, "Scene footage is animated; app screens are real, on sample data.", 960, 1010, { size: 22, color: "rgba(255,255,255,0.4)", align: "center", alpha: easeOut(seg(u, 3, 3.8)) });
  }

  const LIST = [
    { name: "office", from: 0, to: 20, draw: sceneOffice },
    { name: "chain", from: 20, to: 40, draw: sceneChain },
    { name: "app", from: 40, to: 65, draw: sceneApp },
    { name: "lock", from: 65, to: 85, draw: sceneLock },
    { name: "reply", from: 85, to: 115, draw: sceneReply },
    { name: "score", from: 115, to: 140, draw: sceneScore },
    { name: "rollout", from: 140, to: 170, draw: sceneRollout },
  ];
  const XF = 0.4;                                        // crossfade between scenes
  window.SCENES = {
    C, LIST, duration: 170,
    async load() {
      const names = ["home", "upload_open", "upload_matched", "runs", "po_A", "edit_cases", "edit_refused", "reply", "order_thread", "forecast", "inbox"];
      await Promise.all(names.map((n) => new Promise((ok) => { const im = new Image(); im.onload = () => { IMG[n] = im; ok(); }; im.onerror = () => ok(); im.src = `shots/${n}.png`; })));
    },
    render(ctx, t, W, H) {
      ctx.save(); ctx.scale(W / 1920, H / 1080);
      const i = Math.max(0, LIST.findIndex((x) => t >= x.from && t < x.to)), s = LIST[i === -1 ? LIST.length - 1 : i];
      s.draw(ctx, t - s.from);
      const nxt = LIST[i + 1];
      if (nxt && t > s.to - XF) { ctx.save(); ctx.globalAlpha = seg(t, s.to - XF, s.to); nxt.draw(ctx, 0); ctx.restore(); }
      ctx.restore();
    },
  };
})();
