// Scenes of the Replenish video, dark "launch film" look: night stage, glass panels, glow, monospace labels.
// Logical canvas 1920x1080 (drawn at 2x = 3840x2160); every frame comes from t alone (deterministic).
(function () {
  const C = {
    bg: "#04070a", ink: "#f2f6f4", soft: "rgba(222,234,229,0.68)", faint: "rgba(222,234,229,0.40)", line: "rgba(255,255,255,0.12)",
    em: "#34d399", emDeep: "#059669", cyan: "#22d3ee", teal: "#0e7490", violet: "#a78bfa", amber: "#fbbf24", red: "#fb7185",
    hair: "#121111",
  };
  const FONT = "'Inter', system-ui, sans-serif", MONO = "'JetBrains Mono', ui-monospace, monospace";
  const GRAD = [C.em, C.cyan];
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const seg = (t, a, b) => clamp((t - a) / (b - a));
  const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const easeOut = (x) => 1 - Math.pow(1 - clamp(x), 3);
  const back = (x) => { x = clamp(x); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
  const lerp = (a, b, k) => a + (b - a) * k;
  const rnd = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const fadeIO = (t, a, b, d = 0.5) => Math.min(easeOut(seg(t, a, a + d)), 1 - easeOut(seg(t, b - d, b)));
  const HEX = {}; const rgba = (hex, a) => { if (!HEX[hex]) { const n = parseInt(hex.slice(1), 16); HEX[hex] = [(n >> 16) & 255, (n >> 8) & 255, n & 255]; } const [r, g, b] = HEX[hex]; return `rgba(${r},${g},${b},${a})`; };

  // ---------- drawing helpers ----------
  function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
  function text(ctx, s, x, y, o = {}) {
    const { size = 32, weight = 500, color = C.ink, font = FONT, align = "left", alpha = 1, ls = 0, grad = null, glow = 0 } = o;
    if (alpha <= 0 || !s) return 0;
    ctx.save(); ctx.globalAlpha *= alpha; ctx.font = `${weight} ${size}px ${font}`; ctx.letterSpacing = `${ls}px`; ctx.textAlign = align; ctx.textBaseline = "alphabetic";
    const w = ctx.measureText(s).width;
    if (grad) { const x0 = align === "center" ? x - w / 2 : align === "right" ? x - w : x; const g = ctx.createLinearGradient(x0, 0, x0 + w, 0); grad.forEach((c, i) => g.addColorStop(i / (grad.length - 1), c)); ctx.fillStyle = g; }
    else ctx.fillStyle = color;
    if (glow) { ctx.shadowColor = glow; ctx.shadowBlur = 30; }
    ctx.fillText(s, x, y); ctx.restore(); return w;
  }
  const mono = (ctx, s, x, y, o = {}) => text(ctx, s, x, y, { size: 16, weight: 500, font: MONO, color: C.soft, ls: 2.4, ...o });
  function glow(ctx, x, y, r, hex, a) { if (a <= 0) return; const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, rgba(hex, a)); g.addColorStop(0.45, rgba(hex, a * 0.4)); g.addColorStop(1, rgba(hex, 0)); ctx.fillStyle = g; ctx.fillRect(x - r, y - r, 2 * r, 2 * r); }
  function dot(ctx, x, y, r, fill) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); }
  function check(ctx, x, y, s = 1, color = "#04130c") { ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 5 * s; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.beginPath(); ctx.moveTo(x - 11 * s, y); ctx.lineTo(x - 3 * s, y + 8 * s); ctx.lineTo(x + 12 * s, y - 8 * s); ctx.stroke(); ctx.restore(); }
  function glass(ctx, x, y, w, h, r = 22, o = {}) {
    const a = o.alpha ?? 1; if (a <= 0) return;
    ctx.save(); ctx.globalAlpha *= a;
    rr(ctx, x, y, w, h, r);
    if (o.glow) { ctx.save(); ctx.shadowColor = o.glow; ctx.shadowBlur = o.blur ?? 60; ctx.fillStyle = "rgba(7,12,15,0.94)"; ctx.fill(); ctx.restore(); }
    ctx.fillStyle = o.base || "rgba(9,14,18,0.86)"; ctx.fill();
    const g = ctx.createLinearGradient(x, y, x, y + h); g.addColorStop(0, o.tint || "rgba(255,255,255,0.07)"); g.addColorStop(1, "rgba(255,255,255,0.015)"); ctx.fillStyle = g; ctx.fill();
    const b = ctx.createLinearGradient(x, y, x + w * 0.7, y + h); b.addColorStop(0, o.edge || "rgba(255,255,255,0.32)"); b.addColorStop(0.5, "rgba(255,255,255,0.07)"); b.addColorStop(1, o.edge2 || "rgba(255,255,255,0.14)");
    ctx.strokeStyle = b; ctx.lineWidth = o.lw ?? 1.5; ctx.stroke(); ctx.restore();
  }
  function pill(ctx, s, x, y, color, { alpha = 1, size = 15, align = "left", solid = false } = {}) {   // small mono tag; y = centre line
    if (alpha <= 0) return 0;
    ctx.save(); ctx.globalAlpha *= alpha; ctx.font = `600 ${size}px ${MONO}`; ctx.letterSpacing = "2px";
    const w = ctx.measureText(s).width + 48, x0 = align === "right" ? x - w : align === "center" ? x - w / 2 : x, h = size + 22;
    rr(ctx, x0, y - h / 2, w, h, h / 2); ctx.fillStyle = solid ? rgba(color, 0.16) : "rgba(6,10,13,0.92)"; ctx.fill(); ctx.strokeStyle = rgba(color, 0.55); ctx.lineWidth = 1.5; ctx.stroke();
    ctx.shadowColor = color; ctx.shadowBlur = 10; dot(ctx, x0 + 20, y, 4.5, color); ctx.shadowBlur = 0;
    ctx.fillStyle = color; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(s, x0 + 33, y + 1); ctx.restore(); return w;
  }
  function brackets(ctx, x, y, w, h, color, k = 1, L = 26) {      // HUD corners around a real UI element
    if (k <= 0) return; const p = (1 - easeOut(k)) * 22; x -= p; y -= p; w += 2 * p; h += 2 * p;
    ctx.save(); ctx.globalAlpha *= clamp(k * 1.6);
    ctx.fillStyle = rgba(color, 0.07); ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = color; ctx.lineWidth = 4; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.shadowColor = color; ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.moveTo(x, y + L); ctx.lineTo(x, y); ctx.lineTo(x + L, y); ctx.moveTo(x + w - L, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + L);
    ctx.moveTo(x + w, y + h - L); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - L, y + h); ctx.moveTo(x + L, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - L);
    ctx.stroke(); ctx.restore();
  }
  function cursor(ctx, x, y, click = 0) {
    if (click > 0 && click < 1) {
      ctx.save(); ctx.strokeStyle = C.cyan; ctx.shadowColor = C.cyan; ctx.shadowBlur = 12;
      [0, 0.25].forEach((d) => { const k = clamp((click - d) / (1 - d)); if (k <= 0) return; ctx.globalAlpha = 1 - k; ctx.lineWidth = 4 * (1 - k) + 1; ctx.beginPath(); ctx.arc(x, y, 10 + 46 * easeOut(k), 0, Math.PI * 2); ctx.stroke(); });
      ctx.restore();
    }
    ctx.save(); ctx.translate(x, y); ctx.scale(1.6, 1.6); ctx.shadowColor = "rgba(0,0,0,0.5)"; ctx.shadowBlur = 10; ctx.shadowOffsetY = 3;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, 22); ctx.lineTo(6, 17); ctx.lineTo(10, 26); ctx.lineTo(14, 24); ctx.lineTo(10, 15.5); ctx.lineTo(17, 15.5); ctx.closePath();
    ctx.fillStyle = "#fff"; ctx.fill(); ctx.shadowColor = "transparent"; ctx.strokeStyle = "#0a0f12"; ctx.lineWidth = 1.3; ctx.stroke(); ctx.restore();
  }
  function envelope(ctx, x, y, s, { color = C.em, rot = 0, alpha = 1 } = {}) {
    ctx.save(); ctx.globalAlpha *= alpha; ctx.translate(x, y); ctx.rotate(rot); ctx.scale(s, s);
    ctx.shadowColor = color; ctx.shadowBlur = 20; rr(ctx, -34, -23, 68, 46, 7); ctx.fillStyle = "#0a1316"; ctx.fill(); ctx.strokeStyle = color; ctx.lineWidth = 2.6; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-31, -19); ctx.lineTo(0, 5); ctx.lineTo(31, -19); ctx.stroke(); ctx.restore();
  }
  const bez = (p0, p1, p2, k) => [lerp(lerp(p0[0], p1[0], k), lerp(p1[0], p2[0], k), k), lerp(lerp(p0[1], p1[1], k), lerp(p1[1], p2[1], k), k)];
  function fly(ctx, from, to, k, o = {}) {                        // an email in flight, with a comet trail
    if (k <= 0 || k >= 1) return;
    const mid = [(from[0] + to[0]) / 2, Math.min(from[1], to[1]) - (o.lift ?? 150)], e = ease(k), col = o.color || C.em, s = o.s ?? 1;
    ctx.save(); ctx.globalCompositeOperation = "lighter";
    for (let j = 1; j < 26; j++) { const q = bez(from, mid, to, Math.max(0, e - j * 0.011)); dot(ctx, q[0], q[1], s * (10 - j * 0.34), rgba(col, 0.22 * (1 - j / 26))); }
    ctx.restore();
    const [x, y] = bez(from, mid, to, e);
    envelope(ctx, x, y, s, { color: col, rot: Math.sin(k * Math.PI) * -0.12 });
  }
  function logoMark(ctx, x, y, s = 1) {                          // rounded square with a circular arrow ("replenish")
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    const g = ctx.createLinearGradient(-20, -20, 20, 20); g.addColorStop(0, C.em); g.addColorStop(1, C.cyan);
    ctx.shadowColor = rgba(C.em, 0.6); ctx.shadowBlur = 18; rr(ctx, -20, -20, 40, 40, 11); ctx.fillStyle = g; ctx.fill(); ctx.shadowBlur = 0;
    ctx.strokeStyle = "#03120c"; ctx.lineWidth = 3.6; ctx.lineCap = "round"; ctx.beginPath(); ctx.arc(0, 0, 9.5, -Math.PI * 0.15, Math.PI * 1.45); ctx.stroke();
    ctx.fillStyle = "#03120c"; ctx.beginPath(); const ax = Math.cos(-Math.PI * 0.15) * 9.5, ay = Math.sin(-Math.PI * 0.15) * 9.5; ctx.moveTo(ax + 6, ay - 1); ctx.lineTo(ax - 3, ay - 6); ctx.lineTo(ax - 1, ay + 4); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  // ---------- the stage: dark, drifting light, a faint grid with travelling beams ----------
  function stage(ctx, t, o = {}) {
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, 1920, 1080);
    const k = o.k ?? 1;
    glow(ctx, 430 + Math.sin(t * 0.21) * 150, 250 + Math.cos(t * 0.17) * 70, 900, o.c1 || C.emDeep, 0.30 * k);
    glow(ctx, 1560 + Math.cos(t * 0.15) * 170, 860 + Math.sin(t * 0.19) * 70, 950, o.c2 || C.teal, 0.30 * k);
    glow(ctx, 1260 + Math.sin(t * 0.1) * 110, 100, 620, o.c3 || "#6d28d9", 0.14 * k);
    if (o.grid === false) return;
    ctx.save(); ctx.strokeStyle = "rgba(255,255,255,0.045)"; ctx.lineWidth = 1; ctx.beginPath();
    for (let x = 0; x <= 1920; x += 80) { ctx.moveTo(x, 0); ctx.lineTo(x, 1080); }
    for (let y = 20; y <= 1080; y += 80) { ctx.moveTo(0, y); ctx.lineTo(1920, y); }
    ctx.stroke();
    ctx.globalCompositeOperation = "lighter"; ctx.lineWidth = 2;
    for (let i = 0; i < 7; i++) {
      const horiz = i % 2 === 0, speed = 170 + rnd(i + 3) * 170, len = 260, li = Math.floor(rnd(i + 11) * (horiz ? 13 : 24));
      const span = horiz ? 2400 : 1600, p = ((t * speed + rnd(i + 5) * 3000) % span) - 250, col = i % 3 === 2 ? C.cyan : C.em;
      if (horiz) { const y = 20 + li * 80; const g = ctx.createLinearGradient(p - len, 0, p, 0); g.addColorStop(0, rgba(col, 0)); g.addColorStop(1, rgba(col, 0.6)); ctx.strokeStyle = g; ctx.beginPath(); ctx.moveTo(p - len, y); ctx.lineTo(p, y); ctx.stroke(); }
      else { const x = li * 80; const g = ctx.createLinearGradient(0, p - len, 0, p); g.addColorStop(0, rgba(col, 0)); g.addColorStop(1, rgba(col, 0.6)); ctx.strokeStyle = g; ctx.beginPath(); ctx.moveTo(x, p - len); ctx.lineTo(x, p); ctx.stroke(); }
    }
    ctx.restore();
    const v = ctx.createRadialGradient(960, 540, 260, 960, 540, 1150); v.addColorStop(0, "rgba(4,7,10,0)"); v.addColorStop(1, "rgba(4,7,10,0.9)"); ctx.fillStyle = v; ctx.fillRect(0, 0, 1920, 1080);
  }
  function chapter(ctx, t, num, title, a = 0.3, b = 4.8) {
    const k = fadeIO(t, a, b, 0.5); if (k <= 0) return;
    const lw = 48 * easeOut(seg(t, a, a + 0.7));
    mono(ctx, num, 96, 58, { size: 17, color: C.em, weight: 600, alpha: k });
    ctx.save(); ctx.globalAlpha *= k; ctx.strokeStyle = "rgba(255,255,255,0.4)"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(132, 52); ctx.lineTo(132 + lw, 52); ctx.stroke(); ctx.restore();
    mono(ctx, title, 196, 58, { size: 17, color: C.ink, weight: 500, alpha: k * easeOut(seg(t, a + 0.2, a + 0.8)) });
  }

  // ---------- people (silhouettes lit from the screen in front of them) ----------
  function personBack(ctx, x, y, s, t, { top = "#151d2b", cap = null, rim = C.cyan } = {}) {
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    const sway = Math.sin(t * 0.9) * 3, tilt = Math.sin(t * 0.6) * 0.03;
    ctx.beginPath(); ctx.moveTo(-230, 120); ctx.quadraticCurveTo(-225, -60, -110, -95); ctx.lineTo(110, -95); ctx.quadraticCurveTo(225, -60, 230, 120); ctx.closePath(); ctx.fillStyle = top; ctx.fill();
    ctx.save(); ctx.shadowColor = rim; ctx.shadowBlur = 16; ctx.strokeStyle = rgba(rim, 0.55); ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(-226, 40); ctx.quadraticCurveTo(-225, -60, -110, -95); ctx.lineTo(110, -95); ctx.quadraticCurveTo(225, -60, 226, 40); ctx.stroke(); ctx.restore();
    rr(ctx, -34, -150, 68, 70, 24); ctx.fillStyle = "#3a2b24"; ctx.fill();
    ctx.save(); ctx.translate(sway, -215); ctx.rotate(tilt);
    dot(ctx, -86, 10, 18, "#4a372d"); dot(ctx, 86, 10, 18, "#4a372d");
    ctx.beginPath(); ctx.ellipse(0, 0, 92, 104, 0, 0, Math.PI * 2); ctx.fillStyle = cap ? "#2a2018" : C.hair; ctx.fill();
    if (cap) { ctx.beginPath(); ctx.arc(0, -14, 96, Math.PI * 1.02, Math.PI * 1.98); ctx.closePath(); ctx.fillStyle = cap; ctx.fill(); }
    ctx.shadowColor = rim; ctx.shadowBlur = 18; ctx.strokeStyle = rgba(rim, 0.6); ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.ellipse(0, 0, 92, 104, 0, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke();
    ctx.restore(); ctx.restore();
  }
  function steam(ctx, x, y, t) {
    ctx.save(); ctx.lineCap = "round";
    for (let i = 0; i < 3; i++) {
      const ph = (t * 0.35 + i / 3) % 1; ctx.globalAlpha = Math.sin(ph * Math.PI) * 0.22; ctx.strokeStyle = "#cfe9e0"; ctx.lineWidth = 4;
      ctx.beginPath(); for (let j = 0; j <= 12; j++) { const yy = y - ph * 70 - j * 6; const xx = x + (i - 1) * 14 + Math.sin(j * 0.6 + t * 2 + i) * 6; j ? ctx.lineTo(xx, yy) : ctx.moveTo(xx, yy); } ctx.stroke();
    }
    ctx.restore();
  }
  function skyline(ctx, base, seed, color, winA, t, scale = 1) {
    let x = 60, i = 0;
    while (x < 1860) {
      const w = (60 + rnd(seed + i) * 90) * scale, h = (90 + rnd(seed + i + 50) * 300) * scale;
      ctx.fillStyle = color; ctx.fillRect(x, base - h, w, h);
      if (winA > 0) for (let wy = base - h + 14; wy < base - 10; wy += 16 * scale) for (let wx = x + 8; wx < x + w - 8; wx += 13 * scale) {
        const id = Math.floor(wx * 7 + wy * 13 + seed); if (rnd(id) < 0.62) continue;
        const tw = rnd(id + 3) > 0.96 ? (Math.sin(t * 2 + id) > 0 ? 1 : 0.2) : 1;
        ctx.fillStyle = rnd(id + 1) > 0.5 ? `rgba(255,214,150,${winA * tw})` : `rgba(160,225,255,${winA * 0.8 * tw})`; ctx.fillRect(wx, wy, 5 * scale, 7 * scale);
      }
      x += w + 6 * scale; i++;
    }
  }
  function officeNight(ctx, t) {
    ctx.fillStyle = "#05080b"; ctx.fillRect(0, 0, 1920, 1080);
    const sky = ctx.createLinearGradient(0, 60, 0, 720); sky.addColorStop(0, "#050b16"); sky.addColorStop(0.55, "#0b2335"); sky.addColorStop(1, "#1d4a55");
    ctx.fillStyle = sky; ctx.fillRect(60, 50, 1800, 670);
    ctx.save(); ctx.beginPath(); ctx.rect(60, 50, 1800, 670); ctx.clip();
    glow(ctx, 1350, 760, 760, "#f59e0b", 0.22); glow(ctx, 500, 740, 600, C.teal, 0.25);
    skyline(ctx, 720, 3, "#10283a", 0, t, 1.05); skyline(ctx, 722, 41, "#08131c", 0.55, t, 0.9);
    ctx.globalCompositeOperation = "lighter"; ctx.fillStyle = "rgba(255,255,255,0.025)";
    ctx.beginPath(); ctx.moveTo(300, 50); ctx.lineTo(520, 50); ctx.lineTo(220, 720); ctx.lineTo(0, 720); ctx.fill();
    ctx.beginPath(); ctx.moveTo(1180, 50); ctx.lineTo(1260, 50); ctx.lineTo(960, 720); ctx.lineTo(880, 720); ctx.fill();
    ctx.restore();
    ctx.fillStyle = "#030507"; [60, 510, 960, 1410, 1860].forEach((x) => ctx.fillRect(x - 7, 50, 14, 670)); ctx.fillRect(60, 44, 1800, 12); ctx.fillRect(60, 714, 1800, 12);
    const desk = ctx.createLinearGradient(0, 760, 0, 1080); desk.addColorStop(0, "#111a1f"); desk.addColorStop(1, "#05080a"); ctx.fillStyle = desk; ctx.fillRect(0, 760, 1920, 320);
    ctx.fillStyle = "rgba(255,255,255,0.07)"; ctx.fillRect(0, 760, 1920, 2);
    glow(ctx, 960, 790, 620, C.cyan, 0.16);
    ctx.save(); ctx.translate(1700, 760);                          // plant silhouette
    for (let i = 0; i < 8; i++) { const a = (i - 3.5) * 0.3 + Math.sin(t * 0.8 + i) * 0.03; ctx.save(); ctx.rotate(a); ctx.beginPath(); ctx.ellipse(0, -80, 18, 74, 0, 0, Math.PI * 2); ctx.fillStyle = i % 2 ? "#0c1d16" : "#0a1712"; ctx.fill(); ctx.restore(); }
    rr(ctx, -42, -14, 84, 76, 10); ctx.fillStyle = "#151b20"; ctx.fill(); ctx.restore();
    rr(ctx, 1290, 790, 64, 74, 10); ctx.fillStyle = "#1b2329"; ctx.fill(); ctx.strokeStyle = "rgba(255,255,255,0.12)"; ctx.lineWidth = 2; ctx.stroke();   // mug
    ctx.beginPath(); ctx.arc(1356, 826, 15, -Math.PI / 2, Math.PI / 2); ctx.strokeStyle = "#1b2329"; ctx.lineWidth = 7; ctx.stroke(); dot(ctx, 1322, 822, 6, C.em);
    steam(ctx, 1322, 786, t);
  }
  function monitorFrame(ctx, x, y, w, h, draw) {
    glow(ctx, x + w / 2, y + h / 2, w * 0.85, C.cyan, 0.14);
    rr(ctx, x - 14, y - 14, w + 28, h + 28, 18); ctx.fillStyle = "#020405"; ctx.fill(); ctx.strokeStyle = "rgba(255,255,255,0.10)"; ctx.lineWidth = 2; ctx.stroke();
    ctx.save(); rr(ctx, x, y, w, h, 6); ctx.clip(); draw(); ctx.restore();
    rr(ctx, x + w / 2 - 40, y + h + 14, 80, 60, 6); ctx.fillStyle = "#0b1013"; ctx.fill(); rr(ctx, x + w / 2 - 120, y + h + 70, 240, 12, 6); ctx.fill();
  }

  // ---------- real app screenshots in a floating browser window ----------
  const IMG = {}, SW = 3840, SH = 2160;
  const BX = 260, BY = 82, BW = 1400, BHD = 42, BH = BHD + 787.5;
  function shotCam(ctx, name, dx, dy, dw, dh, z = 1, fx = SW / 2, fy = SH / 2, alpha = 1) {
    const im = IMG[name]; const sw = SW / z, sh = sw * dh / dw;
    const sx = clamp(fx - sw / 2, 0, SW - sw), sy = clamp(fy - sh / 2, 0, SH - sh);
    if (alpha > 0) {
      ctx.save(); ctx.globalAlpha *= alpha;
      if (im) { ctx.imageSmoothingQuality = "high"; ctx.drawImage(im, sx, sy, sw, sh, dx, dy, dw, dh); } else { ctx.fillStyle = "#fff"; ctx.fillRect(dx, dy, dw, dh); text(ctx, `[${name}]`, dx + 40, dy + 80, { color: "#000" }); }
      ctx.restore();
    }
    return (px, py) => [dx + (px - sx) * dw / sw, dy + (py - sy) * dh / sh];   // screenshot px -> screen
  }
  function browser(ctx, url) {                                    // dark window chrome; returns the content rect
    const x = BX, y = BY, w = BW, h = BH;
    ctx.save(); ctx.shadowColor = rgba(C.em, 0.30); ctx.shadowBlur = 110; rr(ctx, x, y, w, h, 18); ctx.fillStyle = "#0c1317"; ctx.fill(); ctx.restore();
    ctx.save(); rr(ctx, x, y, w, h, 18); ctx.clip(); ctx.fillStyle = "#11191e"; ctx.fillRect(x, y, w, BHD); ctx.restore();
    ["#ff5f57", "#febc2e", "#28c840"].forEach((c, i) => dot(ctx, x + 26 + i * 22, y + 21, 6.5, rgba(c, 0.9)));
    rr(ctx, x + 120, y + 8, w - 470, 26, 13); ctx.fillStyle = "rgba(255,255,255,0.06)"; ctx.fill();
    text(ctx, url, x + 142, y + 26, { size: 14, font: MONO, color: C.faint, ls: 0.5 });
    pill(ctx, "LIVE APP · SAMPLE DATA", x + w - 24, y + 21, C.em, { size: 12, align: "right", solid: true });
    rr(ctx, x, y, w, h, 18); ctx.strokeStyle = "rgba(255,255,255,0.14)"; ctx.lineWidth = 1.5; ctx.stroke();
    return [x, y + BHD, w, h - BHD];
  }
  function camera(keys, t) {                                      // keyframed camera; crossfade when the image changes
    let i = 0; while (i < keys.length - 1 && t >= keys[i + 1].t) i++;
    const a = keys[i], b = keys[Math.min(i + 1, keys.length - 1)];
    const k = b === a ? 0 : ease(seg(t, a.t, b.t));
    if (a.img === b.img) return [{ img: a.img, z: lerp(a.z, b.z, k), fx: lerp(a.fx, b.fx, k), fy: lerp(a.fy, b.fy, k), alpha: 1 }];
    const xf = seg(t, b.t - 0.35, b.t);
    return [{ img: a.img, z: a.z, fx: a.fx, fy: a.fy, alpha: 1 }, { img: b.img, z: b.z, fx: b.fx, fy: b.fy, alpha: xf }];
  }
  function appWindow(ctx, t, url, keys, overlay) {               // browser + screenshots + overlays (screen coords)
    const [cx0, cy0, cw0, ch0] = browser(ctx, url);
    let map = null;
    ctx.save(); rr(ctx, cx0, cy0, cw0, ch0, [0, 0, 18, 18]); ctx.clip();
    for (const v of camera(keys, t)) { const m = shotCam(ctx, v.img, cx0, cy0, cw0, ch0, v.z, v.fx, v.fy, v.alpha); if (v.alpha === 1) map = m; }
    if (overlay) overlay(map);
    ctx.restore();
    return map;
  }
  let OFF = null;
  function tilted(ctx, ry, scale, alpha, draw) {                  // draw the window offscreen, then turn it in 3D (about the vertical axis)
    if (Math.abs(ry) < 1e-3 && Math.abs(scale - 1) < 1e-3) { ctx.save(); ctx.globalAlpha *= alpha; draw(ctx); ctx.restore(); return; }
    if (alpha <= 0) return;
    const M = 140, ox = BX - M, oy = BY - M, ow = BW + 2 * M, oh = BH + 2 * M;
    if (!OFF) { OFF = document.createElement("canvas"); OFF.width = ow * 2; OFF.height = Math.ceil(oh * 2); }
    const o = OFF.getContext("2d"); o.setTransform(1, 0, 0, 1, 0, 0); o.clearRect(0, 0, OFF.width, OFF.height); o.setTransform(2, 0, 0, 2, -ox * 2, -oy * 2); draw(o);
    const f = 2400, N = 140, cx = 960, cy = oy + oh / 2, dw = ow * scale, dh = oh * scale;
    const proj = (u) => { const X = (u - 0.5) * dw * Math.cos(ry), Z = (u - 0.5) * dw * Math.sin(ry), s = f / (f + Z); return [cx + X * s, s]; };
    ctx.save(); ctx.globalAlpha *= alpha;
    for (let i = 0; i < N; i++) {
      const [x0, s0] = proj(i / N), [x1, s1] = proj((i + 1) / N), h = dh * (s0 + s1) / 2;
      ctx.drawImage(OFF, (i / N) * OFF.width, 0, OFF.width / N + 1, OFF.height, x0, cy - h / 2, x1 - x0 + 0.7, h);
    }
    ctx.restore();
  }
  function pathAt(points, t, map) {                              // cursor path in screenshot px [[px, py, t], ...] -> screen
    let x = points[0][0], y = points[0][1];
    for (let i = 1; i < points.length; i++) if (t >= points[i - 1][2]) { const k = ease(seg(t, points[i - 1][2], points[i][2])); x = lerp(points[i - 1][0], points[i][0], k); y = lerp(points[i - 1][1], points[i][1], k); }
    return map(x, y);
  }
  const clickAt = (t, times) => { for (const c of times) if (t >= c && t < c + 0.6) return (t - c) / 0.6; return 0; };
  const boxOn = (map, x1, y1, x2, y2) => { const [a, b] = map(x1, y1), [c, d] = map(x2, y2); return [a, b, c - a, d - b]; };

  // ---------- scene 1 (0-20 s): Monday 7:40, over the shoulder, 300 positions collapse to 13 ----------
  const PICKS = (() => { const s = new Set(); let i = 0; while (s.size < 13) s.add(Math.floor(rnd(i++ + 7) * 300)); return [...s]; })();
  const STORES = ["CA_1", "CA_2", "CA_3", "CA_4", "TX_1", "TX_2", "TX_3", "WI_1", "WI_2", "WI_3"];
  function gridScreen(ctx, x, y, w, h, t, k) {
    ctx.fillStyle = "#081015"; ctx.fillRect(x, y, w, h);
    const head = 1 - ease(seg(k, 0, 0.4));
    ctx.fillStyle = `rgba(255,255,255,${0.05 * head})`; ctx.fillRect(x, y, w, 40);
    mono(ctx, "STOCK COUNT · 2016-03-31 · 30 ITEMS × 10 STORES", x + 18, y + 26, { size: 12, ls: 1.6, alpha: head });
    mono(ctx, "07:40", x + w - 18, y + 26, { size: 12, ls: 1.6, align: "right", color: C.em, alpha: head });
    const cw = (w - 100) / 30, ch = (h - 72) / 10, sweep = seg(t, 0.2, 2.2);
    STORES.forEach((s, j) => mono(ctx, s, x + 16, y + 60 + j * ch + ch * 0.55, { size: 10, ls: 1, color: C.faint, alpha: head }));
    for (let i = 0; i < 300; i++) {
      const col = i % 30, row = Math.floor(i / 30), cx = x + 86 + col * cw + cw / 2, cy = y + 54 + row * ch + ch / 2;
      const p = PICKS.indexOf(i), scanned = sweep * 30 > col;
      if (p < 0) { const a = (scanned ? 0.13 : 0.06) * (1 - ease(seg(k, 0, 0.5)) * 0.9); rr(ctx, cx - cw * 0.36, cy - ch * 0.28, cw * 0.72, ch * 0.56, 3); ctx.fillStyle = `rgba(255,255,255,${a})`; ctx.fill(); }
      else {
        const m = ease(seg(k, 0.2, 0.85)), tx = x + w / 2 + (p - 6) * 42, ty = y + h * 0.78;
        const px = lerp(cx, tx, m), py = lerp(cy, ty, m), sz = lerp(1, 1.6, m);
        ctx.save(); if (scanned) { ctx.shadowColor = C.em; ctx.shadowBlur = 12; }
        rr(ctx, px - cw * 0.36 * sz, py - ch * 0.28 * sz, cw * 0.72 * sz, ch * 0.56 * sz, 3.5); ctx.fillStyle = scanned ? C.em : "rgba(255,255,255,0.06)"; ctx.fill(); ctx.restore();
      }
    }
    if (sweep > 0 && sweep < 1) { const sx = x + 86 + sweep * 30 * cw; ctx.save(); ctx.globalCompositeOperation = "lighter"; const g = ctx.createLinearGradient(sx - 60, 0, sx, 0); g.addColorStop(0, rgba(C.cyan, 0)); g.addColorStop(1, rgba(C.cyan, 0.35)); ctx.fillStyle = g; ctx.fillRect(sx - 60, y + 44, 60, h - 50); ctx.fillStyle = rgba(C.cyan, 0.9); ctx.fillRect(sx - 1, y + 44, 2, h - 50); ctx.restore(); }
    const a = ease(seg(k, 0.65, 1));
    text(ctx, "13", x + w / 2, y + h * 0.47, { size: 124, weight: 700, align: "center", grad: GRAD, alpha: a, ls: -4, glow: rgba(C.em, 0.5) });
    text(ctx, "decisions for a person", x + w / 2, y + h * 0.47 + 48, { size: 28, weight: 600, align: "center", alpha: a, ls: -0.5 });
  }
  function sceneOffice(ctx, t) {                                  // 0-12 s
    const push = ease(seg(t, 2.5, 6.5)), zoom = lerp(1, 2.05, push), cy = lerp(540, 470, push);
    ctx.save(); ctx.translate(960, 540); ctx.scale(zoom, zoom); ctx.translate(-960, -cy);
    officeNight(ctx, t);
    monitorFrame(ctx, 560, 245, 800, 450, () => gridScreen(ctx, 560, 245, 800, 450, Math.max(0, t - 6.5), ease(seg(t, 8.6, 11.4))));
    rr(ctx, 760, 830, 400, 36, 8); ctx.fillStyle = "#0b1114"; ctx.fill(); ctx.strokeStyle = "rgba(255,255,255,0.06)"; ctx.lineWidth = 1.5; ctx.stroke();
    personBack(ctx, 900, 1012, 1.1, t);
    ctx.restore();
    chapter(ctx, t, "01", "MONDAY · 07:40", 0.4, 4.4);
  }

  // ---------- scene 2 (20-40 s): forecast is solved; the hard part is after it; one envelope per email ----------
  function recipient(ctx, x, y, kind, label, sub, k, count, color) {
    if (k <= 0) return;
    ctx.save(); ctx.globalAlpha *= k; ctx.translate(x, y + (1 - k) * 20);
    glass(ctx, -175, -66, 350, 132, 22);
    ctx.save(); ctx.shadowColor = color; ctx.shadowBlur = 24; dot(ctx, -118, 0, 34, rgba(color, 0.16)); ctx.restore();
    ctx.strokeStyle = rgba(color, 0.6); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(-118, 0, 34, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = color;
    if (kind === "supplier") { ctx.fillRect(-140, -10, 30, 20); ctx.fillRect(-110, -3, 15, 13); dot(ctx, -132, 14, 5, color); dot(ctx, -104, 14, 5, color); }
    if (kind === "store") { ctx.fillRect(-136, -6, 36, 24); ctx.beginPath(); ctx.moveTo(-142, -6); ctx.lineTo(-118, -22); ctx.lineTo(-94, -6); ctx.fill(); }
    if (kind === "manager") { dot(ctx, -118, -9, 11, color); ctx.beginPath(); ctx.ellipse(-118, 18, 19, 12, 0, Math.PI, 0); ctx.fill(); }
    text(ctx, label, -64, -4, { size: 28, weight: 700, ls: -0.5 });
    mono(ctx, sub, -64, 28, { size: 14, ls: 1.4, color: C.faint });
    if (count > 0) { ctx.save(); ctx.shadowColor = color; ctx.shadowBlur = 16; dot(ctx, 158, -60, 24, color); ctx.restore(); text(ctx, String(count), 158, -51, { size: 23, weight: 700, color: "#04110b", align: "center" }); }
    ctx.restore();
  }
  function sceneChain(ctx, t) {                                   // 12-26 s
    stage(ctx, t + 12);
    chapter(ctx, t, "02", "AFTER THE FORECAST", 0.3, 4.0);
    const nodes = [
      { x: 300, kick: "01", label: "Forecast", sub: "our own ML model", done: true },
      { x: 760, kick: "02", label: "Stock projection", sub: "day by day, per store" },
      { x: 1220, kick: "03", label: "Orders & transfers", sub: "EOQ · minimums · cheaper move" },
      { x: 1660, kick: "04", label: "Emails", sub: "written, checked, approved" },
    ];
    const Y = 380;
    nodes.forEach((n, i) => {
      if (i > 0) {
        const a = seg(t, 0.8 + i * 0.5, 1.3 + i * 0.5), x0 = nodes[i - 1].x + 180, x1 = n.x - 180;
        ctx.strokeStyle = "rgba(255,255,255,0.16)"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x0, Y); ctx.lineTo(lerp(x0, x1, a), Y); ctx.stroke();
        if (a >= 1) { ctx.save(); ctx.globalCompositeOperation = "lighter"; for (let p = 0; p < 2; p++) { const q = (t * 0.7 + p / 2 + i * 0.13) % 1, px = lerp(x0, x1, q); const g = ctx.createLinearGradient(px - 60, 0, px, 0); g.addColorStop(0, rgba(C.em, 0)); g.addColorStop(1, rgba(C.em, 0.9)); ctx.strokeStyle = g; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(Math.max(x0, px - 60), Y); ctx.lineTo(px, Y); ctx.stroke(); dot(ctx, px, Y, 4, rgba(C.em, 0.9)); } ctx.restore(); }
      }
      const k = back(seg(t, 0.3 + i * 0.5, 1.1 + i * 0.5)); if (k <= 0) return;
      ctx.save(); ctx.translate(n.x, Y); ctx.scale(k, k);
      glass(ctx, -180, -92, 360, 184, 24, n.done ? { glow: rgba(C.em, 0.45), edge: rgba(C.em, 0.8), edge2: rgba(C.em, 0.35) } : {});
      mono(ctx, n.kick, -150, -46, { size: 15, color: n.done ? C.em : C.faint, weight: 600 });
      text(ctx, n.label, -150, 6, { size: 32, weight: 700, ls: -0.6 });
      text(ctx, n.sub, -150, 44, { size: 19, color: C.soft });
      if (n.done) { ctx.save(); ctx.shadowColor = C.em; ctx.shadowBlur = 16; dot(ctx, 146, -58, 20, C.em); ctx.restore(); check(ctx, 146, -58, 0.75); }
      ctx.restore();
    });
    pill(ctx, "SOLVED", 300, Y - 128, C.em, { alpha: ease(seg(t, 3.0, 3.6)), align: "center" });
    const hard = ease(seg(t, 7.9, 8.7));
    if (hard > 0) {
      ctx.save(); ctx.globalAlpha *= hard; ctx.setLineDash([12, 10]); ctx.strokeStyle = C.amber; ctx.shadowColor = C.amber; ctx.shadowBlur = 14; ctx.lineWidth = 2.5; rr(ctx, 555, Y - 128, 1310, 256, 32); ctx.stroke(); ctx.restore();
      pill(ctx, "THE HARD PART", 1210, Y - 128, C.amber, { alpha: hard, align: "center" });
    }
    const R = [{ x: 560, kind: "supplier", label: "Suppliers", sub: "PURCHASE ORDERS · 5", cap: 5, col: C.amber },
      { x: 960, kind: "store", label: "Stores", sub: "DELIVERY NOTICES · 10", cap: 10, col: C.em },
      { x: 1360, kind: "manager", label: "Line manager", sub: "APPROVALS · SUMMARY · 2", cap: 2, col: C.violet }];
    R.forEach((r, i) => {
      const k = easeOut(seg(t, 9.0 + i * 0.3, 9.8 + i * 0.3));
      let arrived = 0;
      for (let j = 0; j < r.cap; j++) { const st = 9.6 + j * (2.6 / r.cap) + i * 0.15; if (t > st + 0.9) arrived++; fly(ctx, [1660, Y + 92], [r.x + 130, 750], seg(t, st, st + 0.9), { s: 0.6, lift: 70, color: r.col }); }
      recipient(ctx, r.x, 820, r.kind, r.label, r.sub, k, arrived, r.col);
    });
  }

  // ---------- scene 3 (40-65 s): the agent at work in the real app ----------
  function sceneApp(ctx, t) {                                     // 26-50 s: how it is used, on the real app
    stage(ctx, t + 26, { k: 0.8 });
    chapter(ctx, t, "03", "HOW IT'S USED", 1.4, 5.2);
    const keys = [
      { t: 0, img: "home", z: 1, fx: 1920, fy: 1080 }, { t: 1.8, img: "home", z: 1, fx: 1920, fy: 1080 },
      { t: 2.2, img: "upload_open", z: 1, fx: 1920, fy: 1080 }, { t: 3.6, img: "upload_open", z: 1, fx: 1920, fy: 1080 },
      { t: 4.0, img: "upload_layout", z: 1, fx: 1920, fy: 1080 }, { t: 4.8, img: "upload_layout", z: 1.9, fx: 1930, fy: 560 },
      { t: 7.4, img: "upload_layout", z: 1.9, fx: 1930, fy: 560 }, { t: 8.0, img: "upload_layout", z: 1, fx: 1920, fy: 1080 },
      { t: 10.2, img: "upload_layout", z: 1, fx: 1920, fy: 1080 }, { t: 10.6, img: "runs", z: 1, fx: 1920, fy: 1080 },
      { t: 11.6, img: "runs", z: 1.55, fx: 2150, fy: 640 }, { t: 17.6, img: "runs", z: 1.55, fx: 2150, fy: 640 },
      { t: 18.0, img: "inbox", z: 1, fx: 1920, fy: 1080 }, { t: 19.2, img: "inbox", z: 1.5, fx: 1300, fy: 760 }, { t: 24, img: "inbox", z: 1.5, fx: 1300, fy: 760 },
    ];
    const url = t < 10.6 ? "localhost:3000/" : t < 18.0 ? "localhost:3000/runs" : "localhost:3000/inbox";
    const ry = lerp(0.55, 0, easeOut(seg(t, 0, 1.4))), sc = lerp(0.86, 1, easeOut(seg(t, 0, 1.4)));
    let map = null;
    tilted(ctx, ry, sc, clamp(t / 0.5), (c) => {
      map = appWindow(c, t, url, keys, (m) => {
        if (t > 2.6 && t < 4.1) {                               // the company's own workbook dropping into the dialog
          const k = ease(seg(t, 2.6, 3.6)); const [x, y] = m(1920, 1000), yy = lerp(y - 330, y - 60, k);
          c.save(); c.globalAlpha = 1 - seg(t, 3.7, 4.1); c.shadowColor = rgba(C.em, 0.6); c.shadowBlur = 30; rr(c, x - 56, yy, 112, 140, 12); c.fillStyle = "#0b1a14"; c.fill(); c.shadowBlur = 0; c.strokeStyle = C.em; c.lineWidth = 2.5; c.stroke();
          text(c, "XLSX", x, yy + 82, { size: 24, weight: 700, color: C.em, align: "center", font: MONO });
          mono(c, "WEEK13_STOCK_COUNT.XLSX", x, yy + 172, { size: 13, align: "center", color: C.soft }); c.restore();
        }
        if (t > 5.1 && t < 7.6) {                               // your sheet -> its table, your column -> its field
          [[1215, 455, 1712, 525, 5.2], [1220, 542, 1430, 600, 5.8], [1928, 542, 2250, 600, 6.4]].forEach(([x1, y1, x2, y2, at]) => {
            const [x, y, w, h] = boxOn(m, x1, y1, x2, y2); brackets(c, x, y, w, h, C.cyan, fadeIO(t, at, 7.6, 0.25), 14); });
        }
        if (t > 8.0 && t < 10.2) { const a = fadeIO(t, 8.0, 10.2, 0.3), [x, y, w, h] = boxOn(m, 2360, 360, 2655, 420); brackets(c, x, y, w, h, C.em, a); }
        if (t > 11.8 && t < 17.6) {                             // the five sub-agents light up in turn
          [1232, 1680, 2180, 2664, 3104].forEach((px, i) => { const a = fadeIO(t, 12.0 + i * 0.6, 17.6, 0.25); const [x, y, w, h] = boxOn(m, px - 160, 272, px + 160, 588); brackets(c, x, y, w, h, i === 4 ? C.cyan : C.em, a, 20); });
        }
        if (t > 19.6) { let [x, y, w, h] = boxOn(m, 500, 130, 724, 206); brackets(c, x, y, w, h, C.em, easeOut(seg(t, 19.6, 20.2)), 14);   // "Needs you 13" and the list
          [x, y, w, h] = boxOn(m, 468, 290, 1300, 1460); brackets(c, x, y, w, h, C.em, easeOut(seg(t, 20.0, 20.6))); }
      });
    });
    if (!map || ry > 0.01) return;
    pill(ctx, "YOUR SHEET → ITS TABLE · YOUR COLUMN → ITS FIELD", 960, 960, C.cyan, { alpha: fadeIO(t, 5.3, 7.6, 0.3), align: "center" });
    pill(ctx, "35 / 35 MATCHED · LAYOUT REMEMBERED FOR NEXT WEEK", 960, 960, C.em, { alpha: fadeIO(t, 8.1, 10.2, 0.3), align: "center" });
    pill(ctx, "INTAKE → STOCK → PLANNER → WRITER → RULES", 960, 960, C.em, { alpha: fadeIO(t, 12.2, 17.6, 0.3), align: "center" });
    pill(ctx, "13 DECISIONS NEED YOU · NOT 300", 960, 960, C.em, { alpha: easeOut(seg(t, 19.8, 20.4)) * (1 - seg(t, 23.6, 24)), align: "center" });
    // virtual cursor (screenshot coordinates, so it stays on the button while the camera moves)
    const P = [[1920, 1500, 0], [2756, 108, 1.3], [2756, 108, 8.6], [1308, 1868, 9.6]];
    if (t < 10.4) { const [x, y] = pathAt(P, t, map); cursor(ctx, x, y, clickAt(t, [1.5, 9.9])); }
  }

  // ---------- scene 4 (50-62 s): the number lock: the rule drawn, then a real edit refused ----------
  function sceneLock(ctx, t) {
    if (t < 5.4) {
      const u = t, a = easeOut(seg(u, 0, 0.5));
      stage(ctx, t + 50, { c3: "#7c3aed" });
      [[150, "CODE", "computes every number", C.em], [1050, "LANGUAGE MODEL", "writes the words", C.violet]].forEach(([x, h, s, col]) => {
        glass(ctx, x, 190, 720, 560, 28, { alpha: a, edge: rgba(col, 0.7), edge2: rgba(col, 0.25) });
        mono(ctx, h, x + 48, 258, { size: 16, color: col, weight: 600, alpha: a });
        text(ctx, s, x + 48, 312, { size: 38, weight: 700, alpha: a, ls: -0.8 });
      });
      const rows = [["FOODS_1_085", "CA_1", "288"], ["FOODS_1_162", "CA_1", "126"], ["FOODS_1_067", "CA_2", "216"], ["…", "", ""], ["TOTAL", "", "3,804 units"]];
      rows.forEach((r, i) => {
        const k = easeOut(seg(u, 0.3 + i * 0.15, 0.7 + i * 0.15)), yy = 420 + i * 62, bold = i === 4;
        if (bold) { ctx.save(); ctx.globalAlpha *= k; ctx.strokeStyle = "rgba(255,255,255,0.12)"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(198, yy - 40); ctx.lineTo(822, yy - 40); ctx.stroke(); ctx.restore(); }
        text(ctx, r[0], 198, yy, { size: 24, font: MONO, alpha: k, color: bold ? C.ink : C.soft, weight: bold ? 600 : 500 });
        text(ctx, r[1], 520, yy, { size: 24, font: MONO, alpha: k, color: C.faint });
        text(ctx, r[2], 822, yy, { size: 24, font: MONO, alpha: k, align: "right", color: bold ? C.em : C.ink, weight: bold ? 600 : 500 });
      });
      const line = "Please find purchase order PO-…-SUP-A for", typed = line.slice(0, Math.floor(seg(u, 1.4, 2.8) * line.length));
      text(ctx, typed, 1098, 430, { size: 28, color: C.soft });
      if (u > 1.4 && u < 2.9 && Math.floor(u * 3) % 2 === 0) { ctx.save(); ctx.font = `500 28px ${FONT}`; ctx.letterSpacing = "0px"; ctx.fillStyle = C.violet; ctx.fillRect(1098 + ctx.measureText(typed).width + 3, 404, 3, 32); ctx.restore(); }
      const bad = u > 4.2, word = bad ? "3,804 cases." : "3,804 units.";
      if (u > 2.9) {
        const al = easeOut(seg(u, 2.9, 3.2)), col = bad ? C.red : C.em;
        if (bad && u < 4.9) {                                     // glitch while the change is caught
          const j = Math.floor(t * 60), dx = (rnd(j) * 2 - 1) * 7, dy = (rnd(j + 9) * 2 - 1) * 3;
          ctx.save(); ctx.globalCompositeOperation = "lighter";
          text(ctx, word, 1098 + dx, 488 + dy, { size: 34, weight: 700, color: "rgba(255,40,80,0.8)" }); text(ctx, word, 1098 - dx, 488 - dy, { size: 34, weight: 700, color: "rgba(40,220,255,0.7)" }); ctx.restore();
        }
        text(ctx, word, 1098, 488, { size: 34, weight: 700, color: col, alpha: al, glow: rgba(col, 0.6) });
      }
      if (u > 3.3) {                                              // the lock in the middle
        const k = back(seg(u, 3.3, 3.8)), col = bad ? C.red : C.em;
        ctx.save(); ctx.translate(960, 470); ctx.scale(k, k);
        ctx.shadowColor = col; ctx.shadowBlur = 50; dot(ctx, 0, 0, 72, "#081014"); ctx.shadowBlur = 0;
        ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, 0, 72, 0, Math.PI * 2); ctx.stroke();
        ctx.lineWidth = 8; ctx.beginPath(); ctx.arc(0, -14, 20, Math.PI, 0); ctx.stroke(); rr(ctx, -27, -10, 54, 42, 8); ctx.fillStyle = col; ctx.fill();
        ctx.restore();
      }
      if (u > 3.6) mono(ctx, bad ? "NUMBER CHECK FAILED → BACK TO THE TEMPLATE" : "EVERY NUMBER MATCHES THE PLAN", 1410, 640, { size: 16, weight: 600, color: bad ? C.red : C.em, align: "center", alpha: easeOut(seg(u, 3.6, 4.0)) });
      chapter(ctx, t, "04", "THE NUMBER LOCK", 0.3, 4.2);
      return;
    }
    // ... and in the real app: the operator's own edit to "cases" is refused
    const u = t - 5.4;
    stage(ctx, t + 50, { k: 0.8 });
    const keys = [{ t: 0, img: "po_A", z: 1.7, fx: 2560, fy: 950 }, { t: 0.5, img: "edit_cases", z: 1.7, fx: 2560, fy: 950 }, { t: 2.7, img: "edit_cases", z: 1.7, fx: 2560, fy: 950 },
      { t: 3.1, img: "edit_refused", z: 1.7, fx: 2560, fy: 760 }, { t: 6.6, img: "edit_refused", z: 1.7, fx: 2560, fy: 760 }];
    const map = appWindow(ctx, u, "localhost:3000/inbox", keys, (m) => {
      if (u > 0.8 && u < 2.8) { const a = fadeIO(u, 0.8, 2.8, 0.3), [x, y, w, h] = boxOn(m, 2950, 900, 3160, 972); brackets(ctx, x, y, w, h, C.amber, a, 16); pill(ctx, "MY EDIT: UNITS → CASES", x + w, y + h + 44, C.amber, { alpha: a, align: "right" }); }
      if (u > 3.3) { const [x, y, w, h] = boxOn(m, 1905, 548, 2930, 606); brackets(ctx, x, y, w, h, C.red, easeOut(seg(u, 3.3, 3.8)), 18); }
    });
    pill(ctx, "NUMBER CHECK · EDIT REFUSED", 960, 960, C.red, { alpha: easeOut(seg(u, 3.4, 3.9)) * (1 - seg(u, 6.2, 6.6)), align: "center" });
    if (u > 1.6 && u < 3.3) { const P = [[3000, 1300, 1.6], [2116, 496, 2.4]]; const [x, y] = pathAt(P, u, map); cursor(ctx, x, y, clickAt(u, [2.6])); }
    if (u < 0.4) { ctx.fillStyle = `rgba(4,7,10,${1 - seg(u, 0, 0.4)})`; ctx.fillRect(0, 0, 1920, 1080); }
  }

  // ---------- scene 5 (62-84 s): sign-off and send: Olivia -> Max (line manager) -> Supplier A and the stores ----------
  function sceneApproval(ctx, t) {
    stage(ctx, t + 62, { k: 0.8 });
    chapter(ctx, t, "05", "SIGN-OFF & SEND", 0.3, 4.0);
    // A (0-5.4): Olivia's view: over $1,000, so the operator approves first, then the line manager
    if (t < 5.4) {
      const ry = t < 4.6 ? lerp(0.55, 0, easeOut(seg(t, 0, 1.2))) : lerp(0, -0.7, ease(seg(t, 4.6, 5.4)));
      const sc = t < 4.6 ? lerp(0.86, 1, easeOut(seg(t, 0, 1.2))) : lerp(1, 0.88, ease(seg(t, 4.6, 5.4)));
      const keys = [{ t: 0, img: "op_po_A", z: 1, fx: 1920, fy: 1080 }, { t: 0.9, img: "op_po_A", z: 1, fx: 1920, fy: 1080 }, { t: 1.7, img: "op_po_A", z: 1.6, fx: 2560, fy: 560 }, { t: 6, img: "op_po_A", z: 1.6, fx: 2560, fy: 560 }];
      let map = null;
      tilted(ctx, ry, sc, t < 4.6 ? clamp(t / 0.5) : 1 - seg(t, 4.9, 5.4), (c) => {
        map = appWindow(c, t, "localhost:3000/inbox", keys, (m) => {
          if (t > 1.9 && t < 4.6) { const [x, y, w, h] = boxOn(m, 1880, 316, 3263, 566); brackets(c, x, y, w, h, C.amber, fadeIO(t, 1.9, 4.6, 0.3)); }
        });
      });
      pill(ctx, "OLIVIA · OPERATOR", 960, 46, C.em, { alpha: fadeIO(t, 0.6, 5.2, 0.3), align: "center" });
      if (map && Math.abs(ry) < 0.01) {
        pill(ctx, "OVER $1,000 → OPERATOR, THEN LINE MANAGER", 960, 960, C.amber, { alpha: fadeIO(t, 2.0, 4.6, 0.3), align: "center" });
        if (t > 2.4) { const P = [[2700, 1200, 2.4], [2116, 496, 3.6]]; const [x, y] = pathAt(P, t, map); cursor(ctx, x, y, clickAt(t, [3.9])); }
      }
    }
    // the hand-off: the order travels to Max
    fly(ctx, [700, 520], [1220, 520], seg(t, 4.8, 6.0), { s: 1.0, lift: 120, color: C.violet });
    // C (5.6-14.4): Max's view: why it waits, the numbers and the exact email, then approve or return with a comment
    if (t > 5.6 && t < 14.4) {
      const v = t - 5.6, ry = v < 7.8 ? lerp(0.7, 0, easeOut(seg(v, 0, 1.0))) : 0, sc = lerp(0.88, 1, easeOut(seg(v, 0, 1.0)));
      const keys = [{ t: 0, img: "mgr_po_A", z: 1, fx: 1920, fy: 1080 }, { t: 0.4, img: "mgr_po_A", z: 1, fx: 1920, fy: 1080 }, { t: 1.0, img: "mgr_po_A", z: 1.6, fx: 2560, fy: 560 },
        { t: 2.6, img: "mgr_po_A", z: 1.6, fx: 2560, fy: 560 }, { t: 3.2, img: "mgr_po_A", z: 1.6, fx: 2560, fy: 1150 }, { t: 4.6, img: "mgr_po_A", z: 1.6, fx: 2560, fy: 1150 },
        { t: 5.2, img: "mgr_po_A", z: 1.6, fx: 2560, fy: 560 }, { t: 9.0, img: "mgr_po_A", z: 1.6, fx: 2560, fy: 560 }];
      let map = null;
      tilted(ctx, ry, sc, clamp(v / 0.4) * (1 - seg(v, 8.4, 8.8)), (c) => {
        map = appWindow(c, v, "localhost:3000/inbox", keys, (m) => {
          if (v > 1.1 && v < 2.8) { const [x, y, w, h] = boxOn(m, 1880, 316, 3263, 566); brackets(c, x, y, w, h, C.cyan, fadeIO(v, 1.1, 2.8, 0.3)); }
          if (v > 3.3 && v < 4.8) { const [x, y, w, h] = boxOn(m, 1918, 633, 3218, 715); brackets(c, x, y, w, h, C.cyan, fadeIO(v, 3.3, 4.8, 0.3), 16); }
          if (v > 5.4) {
            const a = fadeIO(v, 5.4, 8.8, 0.3); let [x, y, w, h] = boxOn(m, 1919, 459, 2210, 533); brackets(c, x, y, w, h, C.em, a, 14);
            [x, y, w, h] = boxOn(m, 2228, 459, 2582, 533); brackets(c, x, y, w, h, C.amber, a, 14);
          }
        });
      });
      pill(ctx, "MAX · LINE MANAGER", 960, 46, C.violet, { alpha: fadeIO(v, 0.3, 8.8, 0.3), align: "center" });
      if (map && Math.abs(ry) < 0.01) {
        pill(ctx, "SIGNED OFF BY OLIVIA · NEEDS THE LINE MANAGER", 960, 960, C.cyan, { alpha: fadeIO(v, 1.2, 2.8, 0.3), align: "center" });
        pill(ctx, "THE NUMBERS · THE EXACT EMAIL SUPPLIER A WILL GET", 960, 960, C.cyan, { alpha: fadeIO(v, 3.4, 4.8, 0.3), align: "center" });
        pill(ctx, "APPROVE AND SEND · OR RETURN WITH A COMMENT", 960, 960, C.em, { alpha: fadeIO(v, 5.5, 8.6, 0.3), align: "center" });
        if (v > 6.0 && v < 8.6) { const P = [[2700, 1000, 6.0], [2064, 496, 7.6]]; const [x, y] = pathAt(P, v, map); cursor(ctx, x, y, clickAt(v, [7.9])); }
      }
    }
    // D (14.4-22): sent: the purchase order to Supplier A, a delivery notice to each of the eight stores, all filed on the order
    if (t > 14.0) {
      const w = t - 14.0, e = ease(seg(w, 0, 0.9)), s = lerp(1, 0.74, e), tx = lerp(260, 70, e);
      const T = ([x, y]) => [tx + (x - 260) * s, 540 + (y - 540) * s];
      const keys = [{ t: 0, img: "order_A_thread", z: 1, fx: 1920, fy: 1080 }, { t: 0.4, img: "order_A_thread", z: 1, fx: 1920, fy: 1080 }, { t: 1.2, img: "order_A_thread", z: 1.35, fx: 2580, fy: 820 }, { t: 9, img: "order_A_thread", z: 1.35, fx: 2580, fy: 820 }];
      let map = null;
      ctx.save(); ctx.globalAlpha *= clamp(w / 0.4); ctx.translate(tx, 540); ctx.scale(s, s); ctx.translate(-260, -540);
      map = appWindow(ctx, w, "localhost:3000/inbox", keys, (m) => {
        if (w > 1.2 && w < 2.9) { const [x, y, ww, h] = boxOn(m, 1937, 688, 3285, 906); brackets(ctx, x, y, ww, h, C.amber, fadeIO(w, 1.4, 3.6, 0.3), 18); }
        if (w > 2.8) { const [x, y, ww, h] = boxOn(m, 1937, 940, 3285, 2160); brackets(ctx, x, y, ww, h, C.em, easeOut(seg(w, 2.8, 3.3)), 18); }
      });
      ctx.restore();
      const po = map ? T(map(2600, 790)) : [700, 400], notes = map ? T(map(2600, 1300)) : [700, 700];
      const R = [{ y: 300, kind: "supplier", label: "Supplier A", sub: "ORDER DESK · PO", at: 0.9, col: C.amber, n: 1, st: (j) => 1.2, from: po },
        { y: 560, kind: "store", label: "Stores", sub: "DELIVERY NOTICES", at: 2.6, col: C.em, n: 8, st: (j) => 3.0 + j * 0.3, from: notes },
        { y: 820, kind: "manager", label: "Max", sub: "APPROVED · ON FILE", at: 0.9, col: C.violet, n: 0 }];
      R.forEach((r) => {
        let arrived = 0;
        for (let j = 0; j < r.n; j++) { const st = r.st(j); if (w > st + 0.8) arrived++; fly(ctx, r.from, [1520, r.y - 40], seg(w, st, st + 0.8), { s: 0.6, lift: 60, color: r.col }); }
        recipient(ctx, 1655, r.y, r.kind, r.label, r.sub, easeOut(seg(w, r.at, r.at + 0.6)), arrived, r.col);
      });
      const em = easeOut(seg(w, 2.0, 2.6));                       // what the supplier receives: the real subject line
      if (em > 0) { mono(ctx, "PURCHASE ORDER PO-20160331-SUP-A", 1495, 404, { size: 13, color: C.amber, alpha: em, weight: 600 }); text(ctx, "3804 units, delivery by 2016-04-05", 1495, 436, { size: 19, color: C.soft, alpha: em }); }
      pill(ctx, "EVERY EMAIL AND FILE KEPT ON THE ORDER", 960, 960, C.em, { alpha: easeOut(seg(w, 5.6, 6.2)) * (1 - seg(w, 7.6, 8.0)), align: "center" });
    }
  }

  // ---------- scene 6 (84-106 s): Wednesday, the supplier writes back ----------
  function warehouseNight(ctx, t) {
    ctx.fillStyle = "#06090c"; ctx.fillRect(0, 0, 1920, 1080);
    for (let r = 0; r < 4; r++) {                               // racks
      const y0 = 120 + r * 160;
      ctx.fillStyle = rgba("#b45309", 0.55); ctx.fillRect(1020, y0 + 120, 860, 10);
      for (let i = 0; i < 7; i++) { const bh = 96 - (i % 2) * 22; ctx.fillStyle = i % 3 ? "#2a2119" : "#33281d"; ctx.fillRect(1040 + i * 120, y0 + 120 - bh, 100, bh); ctx.fillStyle = "rgba(255,220,170,0.06)"; ctx.fillRect(1040 + i * 120, y0 + 120 - bh, 100, 4); }
    }
    ctx.fillStyle = "#12181d"; [1010, 1440, 1880].forEach((x) => ctx.fillRect(x, 80, 14, 700));
    ctx.save(); ctx.globalCompositeOperation = "lighter";              // overhead lamps
    [1240, 1660].forEach((x) => { const g = ctx.createLinearGradient(0, 40, 0, 760); g.addColorStop(0, "rgba(255,226,180,0.16)"); g.addColorStop(1, "rgba(255,226,180,0)"); ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(x - 30, 40); ctx.lineTo(x + 30, 40); ctx.lineTo(x + 230, 760); ctx.lineTo(x - 230, 760); ctx.fill(); dot(ctx, x, 40, 10, "rgba(255,235,200,0.9)"); });
    ctx.restore();
    const fl = ctx.createLinearGradient(0, 760, 0, 1080); fl.addColorStop(0, "#10161a"); fl.addColorStop(1, "#05080a"); ctx.fillStyle = fl; ctx.fillRect(0, 760, 1920, 320); ctx.fillStyle = "rgba(255,255,255,0.06)"; ctx.fillRect(0, 760, 1920, 2);
    monitorFrame(ctx, 170, 230, 780, 430, () => {
      ctx.fillStyle = "#0a1115"; ctx.fillRect(170, 230, 780, 430); ctx.fillStyle = "rgba(255,255,255,0.05)"; ctx.fillRect(170, 230, 780, 58);
      mono(ctx, "RE: PURCHASE ORDER PO-20160331-SUP-B", 196, 266, { size: 15, ls: 1.6, color: C.soft });
      const l1 = "Hello, we can only ship 220 units of", l2 = "FOODS_2_204 this week; everything else", l3 = "ships as ordered.", k = seg(t, 0.6, 3.4) * (l1.length + l2.length + l3.length);
      text(ctx, l1.slice(0, k), 200, 348, { size: 30 }); text(ctx, l2.slice(0, Math.max(0, k - l1.length)), 200, 396, { size: 30 }); text(ctx, l3.slice(0, Math.max(0, k - l1.length - l2.length)), 200, 444, { size: 30 });
      if (t > 3.4) pill(ctx, "SENT", 920, 620, C.em, { alpha: easeOut(seg(t, 3.4, 3.8)), align: "right" });
    });
    pill(ctx, "SUPPLIER B · ORDER DESK", 156, 180, C.amber, { alpha: fadeIO(t, 0.6, 5.2, 0.5) });
    rr(ctx, 360, 820, 380, 34, 8); ctx.fillStyle = "#0b1114"; ctx.fill();
    personBack(ctx, 600, 1040, 1.05, t, { top: "#2b2016", cap: "#8a5a12", rim: "#7dd3fc" });
  }
  function sceneReply(ctx, t) {
    if (t < 5.4) {
      warehouseNight(ctx, t);
      fly(ctx, [880, 380], [2000, 240], seg(t, 3.6, 5.2), { s: 1.3, lift: 220, color: C.amber });
      chapter(ctx, t, "06", "WEDNESDAY · 11:05", 0.3, 5.0);
      return;
    }
    if (t < 12.2) {
      const u = t - 5.4;
      stage(ctx, t + 84, { k: 0.8 });
      const keys = [{ t: 0, img: "reply", z: 1, fx: 1920, fy: 1080 }, { t: 1.0, img: "reply", z: 1.65, fx: 2550, fy: 560 }, { t: 3.2, img: "reply", z: 1.65, fx: 2550, fy: 1380 }, { t: 8, img: "reply", z: 1.65, fx: 2550, fy: 1380 }];
      appWindow(ctx, u, "localhost:3000/inbox", keys, (m) => {
        if (u > 1.2 && u < 3.4) { const [x, y, w, h] = boxOn(m, 1878, 410, 3264, 664); brackets(ctx, x, y, w, h, C.cyan, fadeIO(u, 1.2, 3.4, 0.3)); }
        if (u > 3.8) { const [x, y, w, h] = boxOn(m, 1880, 1334, 3264, 1610); brackets(ctx, x, y, w, h, C.amber, easeOut(seg(u, 3.8, 4.3))); }
      });
      pill(ctx, "READ BY THE LLM · CHECKED BY CODE", 960, 960, C.cyan, { alpha: fadeIO(u, 1.3, 3.4, 0.3), align: "center" });
      pill(ctx, "2 STORE NOTICES · HELD FOR A PERSON", 960, 960, C.amber, { alpha: easeOut(seg(u, 4.0, 4.5)) * (1 - seg(u, 6.4, 6.8)), align: "center" });
      if (u < 0.6) { ctx.fillStyle = `rgba(4,7,10,${1 - seg(u, 0, 0.6)})`; ctx.fillRect(0, 0, 1920, 1080); }
      return;
    }
    // the split, drawn: 552 ordered for WI_1 and WI_3, the supplier can ship 220
    const u = t - 12.2;
    stage(ctx, t + 84, { c1: "#92400e" });
    mono(ctx, "SUPPLIER B · PARTIAL SHIPMENT", 960, 120, { size: 16, color: C.amber, weight: 600, align: "center", alpha: easeOut(seg(u, 0, 0.5)) });
    text(ctx, "FOODS_2_204: ordered 552 · can ship 220", 960, 178, { size: 44, weight: 700, align: "center", alpha: easeOut(seg(u, 0.1, 0.7)), ls: -1 });
    const stores = [{ x: 560, name: "WI_1", got: 220, note: "runs out first: gets the 220" }, { x: 1360, name: "WI_3", got: 0, note: "nothing coming now" }];
    stores.forEach((s, i) => {
      const k = easeOut(seg(u, 0.3 + i * 0.3, 0.9 + i * 0.3));
      glass(ctx, s.x - 260, 250, 520, 300, 26, { alpha: k, edge: s.got ? rgba(C.em, 0.6) : rgba(C.red, 0.6) });
      mono(ctx, s.name, s.x, 318, { size: 20, align: "center", alpha: k, color: C.ink, weight: 600 });
      text(ctx, `${Math.round(s.got * easeOut(seg(u, 0.8, 2.0)))}`, s.x, 430, { size: 96, weight: 700, align: "center", alpha: k, grad: s.got ? GRAD : [C.red, "#f97316"], ls: -3 });
      mono(ctx, "UNITS", s.x, 470, { size: 14, align: "center", alpha: k, color: C.faint });
      text(ctx, s.note, s.x, 515, { size: 22, color: C.soft, align: "center", alpha: k });
      if (u > 2.0) { const a = back(seg(u, 2.0 + i * 0.2, 2.5 + i * 0.2)); ctx.save(); ctx.translate(s.x + 196, 286); ctx.scale(a, a); pill(ctx, "HELD", 0, 0, C.amber, { align: "center", solid: true }); ctx.restore(); }
    });
    if (u > 1.2) {                                              // WI_2 could cover WI_3, but moving costs more than buying
      const k = easeOut(seg(u, 1.2, 1.9));
      glass(ctx, 1260, 640, 360, 140, 22, { alpha: k });
      mono(ctx, "WI_2", 1440, 694, { size: 20, align: "center", alpha: k, color: C.ink, weight: 600 });
      text(ctx, "has spare stock", 1440, 740, { size: 22, color: C.soft, align: "center", alpha: k });
      ctx.save(); ctx.globalAlpha *= k; ctx.setLineDash([8, 9]); ctx.strokeStyle = "rgba(255,255,255,0.3)"; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(1400, 640); ctx.lineTo(1380, 552); ctx.stroke(); ctx.setLineDash([]); ctx.restore();
      if (u > 2.4) { const kk = back(seg(u, 2.4, 2.8)); ctx.save(); ctx.translate(1391, 596); ctx.scale(kk, kk); ctx.shadowColor = C.red; ctx.shadowBlur = 14; dot(ctx, 0, 0, 16, "#1a0a0e"); ctx.shadowBlur = 0; ctx.strokeStyle = C.red; ctx.lineWidth = 3.5; ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(-6, -6); ctx.lineTo(6, 6); ctx.moveTo(6, -6); ctx.lineTo(-6, 6); ctx.stroke(); ctx.restore(); }
      mono(ctx, "MOVING IT COSTS MORE THAN BUYING → NO TRANSFER", 1440, 830, { size: 15, weight: 600, color: C.red, align: "center", alpha: easeOut(seg(u, 2.4, 3.0)) });
    }
    if (u > 4.0) {                                              // the note to the manager
      fly(ctx, [960, 560], [600, 760], seg(u, 4.0, 5.2), { s: 0.9, lift: 80, color: C.violet });
      const a = easeOut(seg(u, 5.0, 5.5));
      glass(ctx, 120, 646, 980, 224, 22, { alpha: a, glow: rgba(C.violet, 0.35), edge: rgba(C.violet, 0.8) });
      mono(ctx, "TO THE LINE MANAGER", 160, 700, { size: 15, color: C.violet, weight: 600, alpha: a });
      text(ctx, "“WI_3 remains uncovered by 66 units of FOODS_2_204.", 160, 758, { size: 27, alpha: a });
      text(ctx, "WI_2 has spare stock, but moving it would cost more than buying.”", 160, 802, { size: 27, alpha: a });
    }
  }

  // ---------- scene 7 (106-128 s): the scorecard ----------
  function bars(ctx, w, rows, k) {                                // comparison bars: [label, value, fraction, colour]
    rows.forEach(([lab, val, f, col], i) => {
      const yy = i * 54;
      mono(ctx, lab, 0, yy, { size: 14, ls: 1.4, color: C.faint, alpha: Math.max(0.3, k) });
      mono(ctx, val, w, yy, { size: 14, ls: 1.2, color: col, align: "right", alpha: Math.max(0.3, k), weight: 600 });
      rr(ctx, 0, yy + 12, w, 10, 5); ctx.fillStyle = "rgba(255,255,255,0.06)"; ctx.fill();
      ctx.save(); ctx.shadowColor = col; ctx.shadowBlur = 12; rr(ctx, 0, yy + 12, Math.max(10, w * f * k), 10, 5); ctx.fillStyle = col; ctx.fill(); ctx.restore();
    });
  }
  function sceneScore(ctx, t) {
    stage(ctx, t + 106);
    chapter(ctx, t, "07", "RESULTS", 0.3, 4.0);
    text(ctx, "Tested the hard way", 960, 172, { size: 66, weight: 700, align: "center", alpha: easeOut(seg(t, 0.2, 0.8)), ls: -2 });
    const cards = [
      { at: 0.3, c: [0.6, 2.0], big: (e) => `${Math.round(lerp(300, 13, e))}`, unit: "decisions", sub: "instead of 300 rows to read",
        rows: [["THE AGENT LEAVES YOU", "13", 13 / 300, C.em], ["READ BY HAND", "300", 1, "#94a3b8"]], tail: "MONDAY'S PLAN · 30 ITEMS × 10 STORES" },
      { at: 0.8, c: [1.2, 3.0], big: (e) => `${Math.round(lerp(0, 27, e))}/27`, unit: "replies read right", sub: "by the language model",
        rows: [["LANGUAGE MODEL", "27/27", 1, C.em], ["KEYWORD FALLBACK", "85%", 0.85, C.amber]], tail: "FALLBACK NEVER SENDS ON ITS OWN" },
      { at: 9.6, c: [12.4, 15.4], big: (e) => `$${Math.round(lerp(6060, 414, e)).toLocaleString("en-US")}`, unit: "sales lost", sub: "with the agent's plan",
        rows: [["AGENT'S PLAN", "$414", 414 / 6060, C.em], ["DOING NOTHING", "$6,060", 1, C.red]], tail: "REPLAY ON REAL SALES · APR 1–28, 2016" },
    ];
    cards.forEach((c, i) => {
      const k = back(seg(t, c.at, c.at + 0.6)); if (k <= 0) return;
      const x = 110 + i * 580, m = 260, e = easeOut(seg(t, c.c[0], c.c[1]));
      ctx.save(); ctx.translate(x + m, 540); ctx.scale(k, k); ctx.translate(-x - m, -540);
      glass(ctx, x, 260, 520, 580, 30, { glow: rgba(C.em, 0.18), blur: 80 });
      text(ctx, c.big(e), x + m, 440, { size: 112, weight: 700, align: "center", grad: GRAD, ls: -4 });
      text(ctx, c.unit, x + m, 500, { size: 32, weight: 700, align: "center", ls: -0.5 });
      text(ctx, c.sub, x + m, 540, { size: 21, color: C.soft, align: "center" });
      ctx.save(); ctx.translate(x + 50, 640); bars(ctx, 420, c.rows, e); ctx.restore();
      mono(ctx, c.tail, x + m, 800, { size: 13, ls: 1.4, color: C.faint, align: "center" });
      ctx.restore();
    });
    text(ctx, "Stock and costs in the sample are invented; the plan is only as good as the count it's given.", 960, 912, { size: 23, color: C.soft, align: "center", alpha: easeOut(seg(t, 17.6, 18.4)) });
  }

  // ---------- scene 8 (128-150 s): rollout, then the title at 138 s ----------
  function sceneRollout(ctx, t) {
    if (t < 10) {
      stage(ctx, t + 128);
      chapter(ctx, t, "08", "ROLLOUT", 0.3, 4.0);
      text(ctx, "Start small, earn trust", 960, 190, { size: 66, weight: 700, align: "center", alpha: easeOut(seg(t, 0.2, 0.8)), ls: -2 });
      const at = [0.5, 3.0, 5.4], X = [380, 960, 1540], Y = 480;
      const steps = [["01", "One store per state", "CA_1 · TX_1 · WI_1"], ["02", "Store notices go out alone", "orders still approved by people"], ["03", "Raise the limits", "as the numbers hold up"]];
      ctx.strokeStyle = "rgba(255,255,255,0.12)"; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(X[0], Y); ctx.lineTo(X[2], Y); ctx.stroke();
      const p = t < at[2] - 0.6 ? 0.5 * easeOut(seg(t, at[1] - 0.6, at[1])) : 0.5 + 0.5 * easeOut(seg(t, at[2] - 0.6, at[2]));
      if (p > 0) { ctx.save(); ctx.shadowColor = C.em; ctx.shadowBlur = 16; const g = ctx.createLinearGradient(X[0], 0, X[2], 0); g.addColorStop(0, C.em); g.addColorStop(1, C.cyan); ctx.strokeStyle = g; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(X[0], Y); ctx.lineTo(lerp(X[0], X[2], p), Y); ctx.stroke(); ctx.restore(); }
      steps.forEach((s, i) => {
        const k = easeOut(seg(t, at[i] - 0.2, at[i] + 0.5)), on = t >= at[i], x = X[i];
        ctx.save(); ctx.globalAlpha *= Math.max(0.35, k);
        if (on) { ctx.shadowColor = C.em; ctx.shadowBlur = 30; const g = ctx.createLinearGradient(x - 46, Y - 46, x + 46, Y + 46); g.addColorStop(0, C.em); g.addColorStop(1, C.cyan); dot(ctx, x, Y, 46 * lerp(0.8, 1, back(seg(t, at[i], at[i] + 0.5))), g); ctx.shadowBlur = 0; }
        else { dot(ctx, x, Y, 46, "#0a1115"); ctx.strokeStyle = "rgba(255,255,255,0.2)"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, Y, 46, 0, Math.PI * 2); ctx.stroke(); }
        ctx.restore();
        mono(ctx, s[0], x, Y + 7, { size: 20, weight: 700, align: "center", color: on ? "#03120c" : C.faint });
        text(ctx, s[1], x, Y + 120, { size: 32, weight: 700, align: "center", alpha: k, ls: -0.5 });
        text(ctx, s[2], x, Y + 162, { size: 22, color: C.soft, align: "center", alpha: k });
      });
      return;
    }
    const u = t - 10;
    stage(ctx, t + 128, { grid: false, k: lerp(0.4, 1, easeOut(seg(u, 0, 2))) });
    const l1 = easeOut(seg(u, 0.3, 1.3)), l2 = easeOut(seg(u, 1.4, 2.4));
    text(ctx, "The routine runs itself.", 960, 470 + (1 - l1) * 24, { size: 108, weight: 700, align: "center", alpha: l1, ls: -4 });
    text(ctx, "You decide the exceptions.", 960, 604 + (1 - l2) * 24, { size: 108, weight: 700, align: "center", alpha: l2, ls: -4, grad: GRAD, glow: rgba(C.em, 0.35) });
    const sh = seg(u, 2.6, 4.0);                                // a light sweep across the title
    if (sh > 0 && sh < 1) {
      ctx.save(); ctx.globalCompositeOperation = "lighter";
      [["The routine runs itself.", 470], ["You decide the exceptions.", 604]].forEach(([s, y]) => {
        ctx.font = `700 108px ${FONT}`; ctx.letterSpacing = "-4px"; const w = ctx.measureText(s).width, x0 = 960 - w / 2, p = lerp(-0.2, 1.2, sh);
        const g = ctx.createLinearGradient(x0, 0, x0 + w, 0); [[p - 0.12, 0], [p, 0.55], [p + 0.12, 0]].forEach(([q, a]) => g.addColorStop(clamp(q), `rgba(255,255,255,${a})`));
        ctx.fillStyle = g; ctx.textAlign = "center"; ctx.fillText(s, 960, y);
      });
      ctx.restore();
    }
    const lk = easeOut(seg(u, 3.0, 3.8));
    ctx.save(); ctx.globalAlpha *= lk; logoMark(ctx, 824, 742, 1.1); ctx.restore();
    text(ctx, "Replenish", 858, 755, { size: 36, weight: 700, alpha: lk, ls: -1 });
    mono(ctx, "15.071 PROJECT 2 · KAYLA · MARCO · ZHIXIN", 960, 820, { size: 15, align: "center", alpha: easeOut(seg(u, 3.4, 4.2)), color: C.soft });
    mono(ctx, "SCENE FOOTAGE IS ANIMATED · APP SCREENS ARE REAL, ON SAMPLE DATA", 960, 1010, { size: 13, align: "center", alpha: easeOut(seg(u, 3.8, 4.6)) * 0.8, color: C.faint });
    if (u > 10.4) { ctx.fillStyle = `rgba(0,0,0,${seg(u, 10.4, 11.9)})`; ctx.fillRect(0, 0, 1920, 1080); }
  }

  // ---------- captions of the voice-over (audio.js re-times them to the voice when vo/ is loaded) ----------
  const SUBS = [
    [0.5, 2.0, "Monday, 7:40."], [2.2, 4.7, "Ten stores, thirty products, five suppliers —"],
    [4.9, 9.0, "three hundred numbers that decide whether shelves are empty on Friday."], [9.2, 11.0, "Last week I missed one."],
    [12.2, 14.4, "Forecasting isn't the hard part anymore —"], [14.6, 16.6, "our own machine-learning model already forecasts"],
    [16.8, 19.4, "every product in every store, four weeks ahead."], [19.8, 21.4, "The hard part is what comes after:"],
    [21.6, 25.4, "orders, transfers, and the emails to suppliers, stores and my manager."],
    [26.5, 30.2, "So I upload this week's workbook — in the layout we already use."], [30.4, 34.4, "The agent matches every column to what it needs, shows me each match,"],
    [34.6, 37.0, "and remembers the layout for next week."], [37.4, 39.0, "Then its agents get to work:"],
    [39.2, 42.2, "they pick the best forecast, project stock day by day,"], [42.4, 46.0, "move stock between stores when that's cheaper, and size each order."],
    [46.4, 49.4, "Thirteen decisions come to me — not three hundred."],
    [50.4, 54.8, "Every number comes from code; the language model only writes the words."], [55.2, 61.4, "Any draft — even my own edit — that changes a quantity or a unit gets stopped."],
    [62.4, 65.0, "Orders over a thousand dollars need my manager."], [65.2, 68.6, "I approve this one, and it goes straight to Max, my line manager —"],
    [68.8, 73.0, "with the reason it's waiting, the numbers, and the exact email."], [73.4, 76.6, "Max approves it, or sends it back with a comment."],
    [77.0, 79.6, "Only then does the purchase order go to Supplier A,"], [79.8, 83.4, "and each of the eight stores gets its delivery notice."],
    [84.5, 85.6, "Wednesday."], [86.0, 88.4, "Supplier B can only ship part of an order —"], [88.6, 91.0, "and doesn't say which stores lose out."],
    [91.4, 94.0, "The agent reads the reply, drafts the store updates,"], [94.2, 97.6, "and holds them, because it would be guessing."],
    [98.0, 101.0, "Moving stock from another store would cost more than buying,"], [101.2, 105.4, "so it tells my manager exactly what's still uncovered."],
    [106.5, 111.0, "On 27 labelled supplier replies, the language model read every one correctly."], [111.2, 115.4, "Our keyword fallback gets 85%, so it never sends on its own."],
    [115.6, 118.0, "Replaying April 2016 on real sales:"], [118.2, 123.2, "doing nothing loses $6,060 of sales; the agent's plan loses $414."],
    [123.4, 127.4, "The stock and costs are invented — the plan is only as good as the count."],
    [128.5, 131.2, "To roll it out: one store per state,"], [131.4, 133.8, "let the agent send only store notices,"], [134.0, 137.2, "and widen its limits as the numbers earn trust."],
  ];
  function captions(ctx, t) {
    const scrim = 1 - seg(t, 137.6, 138.2);
    if (scrim > 0) { const g = ctx.createLinearGradient(0, 930, 0, 1080); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, `rgba(0,0,0,${0.6 * scrim})`); ctx.fillStyle = g; ctx.fillRect(0, 930, 1920, 150); }
    const c = SUBS.findLast(([a, b]) => t >= a - 0.2 && t < b + 0.3); if (!c) return;   // the newest line wins
    const k = Math.min(easeOut(seg(t, c[0] - 0.2, c[0] + 0.15)), 1 - easeOut(seg(t, c[1], c[1] + 0.3)));
    let size = 34; ctx.font = `500 ${size}px ${FONT}`; ctx.letterSpacing = "-0.2px"; while (ctx.measureText(c[2]).width > 1500 && size > 24) { size--; ctx.font = `500 ${size}px ${FONT}`; }
    ctx.save(); ctx.shadowColor = "rgba(0,0,0,0.8)"; ctx.shadowBlur = 12; text(ctx, c[2], 960, 1024 + (1 - k) * 6, { size, weight: 500, align: "center", alpha: k, color: "rgba(255,255,255,0.95)", ls: -0.2 }); ctx.restore();
  }
  function hud(ctx, t) {                                          // the small wordmark, top right
    const k = Math.min(easeOut(seg(t, 1.0, 2.0)), 1 - seg(t, 137.4, 138));
    if (k <= 0) return;
    ctx.save(); ctx.globalAlpha *= k * 0.9; logoMark(ctx, 1700, 52, 0.55); ctx.restore();
    text(ctx, "Replenish", 1720, 59, { size: 19, weight: 600, alpha: k * 0.9, ls: -0.3 });
  }

  const LIST = [
    { name: "office", from: 0, to: 12, draw: sceneOffice },
    { name: "chain", from: 12, to: 26, draw: sceneChain },
    { name: "app", from: 26, to: 50, draw: sceneApp },
    { name: "lock", from: 50, to: 62, draw: sceneLock },
    { name: "approval", from: 62, to: 84, draw: sceneApproval },
    { name: "reply", from: 84, to: 106, draw: sceneReply },
    { name: "score", from: 106, to: 128, draw: sceneScore },
    { name: "rollout", from: 128, to: 150, draw: sceneRollout },
  ];
  const XF = 0.4;                                                 // crossfade between scenes
  let NOISE = null;
  window.SCENES = {
    C, LIST, SUBS, duration: 150, voiceEnd: 137.6, subs: true,   // voiceEnd: the title starts at 138 s
    async load() {
      const names = ["home", "upload_open", "upload_layout", "runs", "po_A", "edit_cases", "edit_refused", "op_po_A", "mgr_po_A", "order_A_thread", "reply", "inbox"];
      await Promise.all(names.map((n) => new Promise((ok) => { const im = new Image(); im.onload = () => { IMG[n] = im; ok(); }; im.onerror = () => ok(); im.src = `shots/${n}.png`; })));
      const nc = document.createElement("canvas"); nc.width = nc.height = 512; const nx = nc.getContext("2d"), id = nx.createImageData(512, 512);
      let s = 12345; for (let i = 0; i < id.data.length; i += 4) { s = (s * 1103515245 + 12345) & 0x7fffffff; const v = 128 + ((s >> 8) % 41) - 20; id.data[i] = id.data[i + 1] = id.data[i + 2] = v; id.data[i + 3] = 255; }
      nx.putImageData(id, 0, 0); NOISE = nc;
    },
    render(ctx, t, W, H) {
      ctx.save(); ctx.scale(W / 1920, H / 1080);
      const i = Math.max(0, LIST.findIndex((x) => t >= x.from && t < x.to)), s = LIST[i === -1 ? LIST.length - 1 : i];
      s.draw(ctx, t - s.from);
      const nxt = LIST[i + 1];
      if (nxt && t > s.to - XF) { ctx.save(); ctx.globalAlpha *= seg(t, s.to - XF, s.to); nxt.draw(ctx, 0); ctx.restore(); }
      hud(ctx, t);
      if (this.subs) captions(ctx, t);
      ctx.restore();
      if (NOISE) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = "overlay"; ctx.globalAlpha = 0.45; ctx.fillStyle = ctx.createPattern(NOISE, "repeat"); ctx.fillRect(0, 0, W, H); ctx.restore(); }
    },
  };
})();
