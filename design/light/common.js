// Shared helpers for the D mockups: one formatting module, rich text, icons, the rail shell and the two charts.
// Every value shown comes from window.DATA (built from r81/data by build-data.mjs); nothing here invents a number.
(function () {
  const D = window.DATA;
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const NB = " ";
  const asDate = (iso) => { const [y, m, d] = iso.slice(0, 10).split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };

  // one formatting module: "Tue Dec 1", thousands separators, whole dollars in the UI, a real minus sign
  const fmt = {
    day: (iso) => { const t = asDate(iso); return `${WD[t.getUTCDay()]}${NB}${MON[t.getUTCMonth()]}${NB}${t.getUTCDate()}`; },
    short: (iso) => { const t = asDate(iso); return `${MON[t.getUTCMonth()]}${NB}${t.getUTCDate()}`; },
    long: (iso) => { const t = asDate(iso); return `${MON[t.getUTCMonth()]} ${t.getUTCDate()}, ${t.getUTCFullYear()}`; },
    n0: (x) => Math.round(x).toLocaleString("en-US"),
    n1: (x) => (Math.round(x * 10) / 10).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    n2: (x) => x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    usd: (x, d = 0) => "$" + Number(x).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }),
    pct: (x) => `${Math.round(x * 100)}%`,
    time: (s) => { const [h, m] = s.slice(11, 16).split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")}${NB}${h < 12 ? "AM" : "PM"}`; },
    days: (x) => (x == null ? "–" : x < 100 ? (Math.round(x * 10) / 10).toFixed(1) : String(Math.round(x))),
    minus: "−",
  };

  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  // thousands separators inside backend sentences ("Move 1594 units" -> "Move 1,594 units"); codes, ISO dates and PO ids untouched
  const sep = (s) => String(s).replace(/(?<![\w\-.$,])(\d{4,})(?![\w\-.,])/g, (m) => Number(m).toLocaleString("en-US"));
  const keepDates = (s) => s.replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})\b/g, `$1${NB}$2${NB}$3`);
  const CODE = /\b(FOODS_\d_\d{3}|(?:CA|TX|WI)_\d)\b/;

  // rich(text, { code, nums }): code = item/store codes in mono (rows and tables only); nums = quantities and dollars in ink
  function rich(text, { code = false, nums = false } = {}) {
    return keepDates(sep(text)).split(CODE).map((p, i) => {
      if (i % 2) return code ? `<span class="code">${p}</span>` : p;
      let t = esc(p);
      if (nums) t = t.replace(/(\$[\d,]+(?:\.\d+)?|\b\d[\d,]*(?= (?:units|spare units)))/g, "<b>$1</b>");
      return t;
    }).join("");
  }

  // Lucide geometry, for chrome only
  const L = {
    house: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
    database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/>',
    settings: '<path d="M20 7h-9"/><path d="M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/>',
    right: '<path d="m9 18 6-6-6-6"/>', down: '<path d="m6 9 6 6 6-6"/>', up: '<path d="m18 15-6-6-6 6"/>', left: '<path d="m15 18-6-6 6-6"/>',
    arrow: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
    message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>',
    sheet: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M8 13h2"/><path d="M14 13h2"/><path d="M8 17h2"/><path d="M14 17h2"/>',
    shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
    swap: '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
  };
  const li = (name, size = 16, sw = 1.75) =>
    `<svg class="li" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${L[name]}</svg>`;

  // the team's two-tone marks, flat and neutral, never in a tile. The logo is the one tile, and its mark is drawn
  // in one tone: two greys at 20px read as a smudge.
  const TONE = {
    neutral: { d: "var(--icon-d)", l: "var(--icon-l)", w: "var(--icon-w)" },
    logo: { d: "var(--logo-fg)", l: "var(--logo-fg)", w: "var(--logo-bg)" },
  };
  function obj(name, size = 20, tone = "neutral") {
    const t = TONE[tone];
    return `<svg class="bi" width="${size}" height="${size}" viewBox="40 40 432 432" aria-hidden="true">${D.icons[name].map(([k, p]) => `<path fill="${t[k]}" d="${p}"/>`).join("")}</svg>`;
  }

  // workflow states are grey text with a small dashed ring; only problems get colour
  function state(label) {
    const g = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.75" fill="none" stroke="currentColor" stroke-width="1.4" stroke-dasharray="2.1 1.62"/></svg>';
    return `<span class="state">${g}<span>${esc(label)}</span></span>`;
  }

  const name = D.me.user.display_name.split(" (")[0];
  const role = D.me.user.role.charAt(0).toUpperCase() + D.me.user.role.slice(1);

  // shell: a slim icon rail (desktop), a top bar and tab bar (phones); role switch and sign out live in the avatar menu
  function shell(active) {
    const nav = [["home", "Home", "house", "home.html"], ["inbox", "Inbox", "inbox", "inbox.html"], ["data", "Data", "database", "data.html"], ["settings", "Settings", "settings", "#"]];
    const badge = `<span class="count" aria-label="${D.me.needs_you} need you">${D.me.needs_you}</span>`;
    const menu = `<div class="menu" role="menu" hidden>
        <div class="who"><b>${esc(name)}</b><span>${esc(role)}</span></div>
        <div class="mk label">Demo accounts</div>
        <button role="menuitem">${li("swap", 16)}Switch to Max</button>
        <button role="menuitem">${li("swap", 16)}Switch to Ada</button>
        <hr>
        <button role="menuitem">${li("logout", 16)}Sign out</button>
      </div>`;
    const rail = `<aside class="rail" aria-label="Main">
        <a class="rail-mark" href="home.html" aria-label="Replenish" title="Replenish · replenishment agent">${obj("truck", 20, "logo")}</a>
        <nav class="rail-nav">${nav.map(([k, l, i, h]) => `<a class="rail-item${k === active ? " on" : ""}" href="${h}"${k === active ? ' aria-current="page"' : ""}>${li(i, 20)}<span>${l}</span>${k === "inbox" ? badge : ""}</a>`).join("")}</nav>
        <div class="rail-foot"><button class="avatar" aria-haspopup="menu" aria-label="${esc(name)}, ${esc(role)}: account menu" data-menu>${esc(name[0])}</button>${menu}</div>
      </aside>`;
    const mtop = `<header class="mtop"><a class="rail-mark" href="home.html" aria-label="Replenish">${obj("truck", 18, "logo")}</a><b>Replenish</b><button class="icon-btn m-up" aria-label="Upload this week’s Excel" title="Upload this week’s Excel">${li("upload", 20)}</button><button class="avatar" aria-label="Account" data-menu>${esc(name[0])}</button></header>`;
    const tabbar = `<nav class="tabbar" aria-label="Main">${nav.map(([k, l, i, h]) => `<a class="${k === active ? "on" : ""}" href="${h}">${li(i, 20)}${l}${k === "inbox" ? badge : ""}</a>`).join("")}</nav>`;
    const scrim = `<div class="scrim" data-close></div>`;
    return { rail, mtop, tabbar, scrim };
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-menu]");
    const m = document.querySelector(".rail .menu");
    if (!m) return;
    if (b && b.closest(".rail")) { m.hidden = !m.hidden; return; }
    if (!e.target.closest(".menu")) m.hidden = true;
  });

  // ---------- charts: plain SVG, solid hairline grid, 12px tabular ticks, every colour a token ----------
  function niceMax(v) {
    const p = Math.pow(10, Math.floor(Math.log10(Math.max(v, 1e-9))));
    for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v - 1e-9) return m * p;
    return 10 * p;
  }
  const tick = (v) => (v >= 1000 ? Math.round(v).toLocaleString("en-US") : Number.isInteger(v) ? String(v) : v.toFixed(1));
  function yGrid(W, P, y, yMax) {
    return [0, yMax / 2, yMax].map((v) => `<line x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}" stroke="${v === 0 ? "var(--line-strong)" : "var(--grid)"}"/>
      <text class="ax" x="${P.l - 8}" y="${y(v) + 4}" text-anchor="end">${tick(v)}</text>`).join("");
  }
  // a column with a rounded data-end (at most 4px) and a square foot on the baseline
  const barPath = (x, y0, w, h) => { const r = Math.min(4, w / 2, h); return `M${x},${y0}v${-(h - r)}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}v${h - r}z`; };

  // step 1: daily sales for the last 4 weeks (columns), then the forecast (dashed line)
  function salesChart(d, W) {
    const H = 120, P = { l: 32, r: 4, t: 20, b: 24 };
    const rows = d.forecast.demand, n = rows.length;
    const yMax = niceMax(Math.max(...rows.map((r) => r.sold ?? r.forecast)) * 1.08);
    const iw = W - P.l - P.r, ih = H - P.t - P.b, step = iw / n;
    const x = (i) => P.l + step * (i + 0.5), y = (v) => P.t + ih * (1 - v / yMax);
    const cut = rows.findIndex((r) => r.forecast != null), tx = P.l + step * cut;
    let s = `<rect x="${tx}" y="${P.t}" width="${W - P.r - tx}" height="${ih}" fill="var(--subtle)"/>`;
    s += yGrid(W, P, y, yMax);
    const bw = Math.min(6, step * 0.56);
    rows.forEach((r, i) => {
      if (r.sold == null || r.sold <= 0) return;
      s += `<path d="${barPath(x(i) - bw / 2, y(0), bw, Math.max(1.5, y(0) - y(r.sold)))}" fill="var(--chart-sold)"><title>${fmt.day(r.date)}: ${r.sold} sold</title></path>`;
    });
    s += `<line x1="${tx}" x2="${tx}" y1="${P.t - 16}" y2="${y(0)}" stroke="var(--line-strong)"/>`;
    s += `<text class="lbl" x="${tx + 8}" y="${P.t - 6}">Today</text>`;
    const pts = rows.map((r, i) => (r.forecast != null ? `${x(i).toFixed(1)},${y(r.forecast).toFixed(1)}` : null)).filter(Boolean);
    s += `<polyline points="${pts.join(" ")}" fill="none" stroke="var(--chart-fc)" stroke-width="2" stroke-dasharray="4 4" stroke-linecap="round" stroke-linejoin="round"/>`;
    for (const [i, a] of [[0, "start"], [14, "middle"], [cut, "middle"], [cut + 14, "middle"], [n - 1, "end"]]) {
      const xx = a === "start" ? x(i) - step / 2 : a === "end" ? x(i) + step / 2 : x(i);
      s += `<text class="ax" x="${xx}" y="${H - 4}" text-anchor="${a}">${fmt.short(rows[i].date)}</text>`;
    }
    return `<svg width="${W}" height="${H}" role="img" aria-label="Sales a day for the last 4 weeks, then the ${esc(d.forecast.used)} forecast">${s}</svg>`;
  }

  // step 3: projected stock with and without the plan, the safety-stock line, and the days the shelf would be empty.
  // When "if nothing is done" sits on zero, the empty-shelf band is what makes it visible.
  function stockLegend(d) {
    const rows = d.chart;
    const noneVisible = rows.some((r) => r.stock > 0);
    const none = noneVisible
      ? `<span><i class="sw dash" style="border-color:var(--chart-none)"></i>If nothing is done</span>`
      : `<span><i class="sw band" aria-hidden="true"></i>If nothing is done</span>`;
    return `<span><i class="sw" style="border-color:var(--accent)"></i>With the plan</span>${none}`;
  }
  function stockChart(d, W) {
    const H = 160, P = { l: 40, r: 4, t: 32, b: 24 };
    const rows = d.chart, n = rows.length;
    const yMax = niceMax(Math.max(d.safety_units, ...rows.map((r) => Math.max(r.with_plan, r.stock))) * 1.1);
    const iw = W - P.l - P.r, ih = H - P.t - P.b;
    const x = (i) => P.l + (iw * i) / (n - 1), y = (v) => P.t + ih * (1 - v / yMax);
    let s = yGrid(W, P, y, yMax);
    const wp = rows.map((r, i) => `${x(i).toFixed(1)},${y(r.with_plan).toFixed(1)}`).join(" ");
    s += `<polygon points="${x(0)},${y(0)} ${wp} ${x(n - 1)},${y(0)}" fill="var(--accent-wash)"/>`;
    // the shelf is empty if nothing is done: a shaded band on the baseline, labelled directly
    const e0 = rows.findIndex((r) => r.stock <= 0);
    if (e0 >= 0) {
      const bx = x(e0), bw = W - P.r - bx, bh = 20;
      s += `<rect x="${bx}" y="${y(0) - bh}" width="${bw}" height="${bh}" fill="var(--risk-soft)"/>`;
      s += `<line x1="${bx}" x2="${W - P.r}" y1="${y(0) - 1}" y2="${y(0) - 1}" stroke="var(--risk)" stroke-width="2"/>`;
      const label = `Shelf empty from ${fmt.day(rows[e0].date)}`;
      if (bw > label.length * 6.4 + 16) s += `<text class="lbl" x="${W - P.r - 8}" y="${y(0) - 7}" text-anchor="end">${label}</text>`;
    }
    // safety stock, labelled directly
    const sy = y(d.safety_units);
    s += `<line x1="${P.l}" x2="${W - P.r}" y1="${sy}" y2="${sy}" stroke="var(--warn)" stroke-width="1.5" stroke-dasharray="6 4"/>`;
    s += `<text class="lbl" x="${W - P.r}" y="${sy - 8}" text-anchor="end">Safety stock ${fmt.n0(d.safety_units)}</text>`;
    // if nothing is done: dashed, while there is stock
    const last = e0 < 0 ? n - 1 : e0;
    if (last > 0) s += `<polyline points="${rows.slice(0, last + 1).map((r, i) => `${x(i).toFixed(1)},${y(r.stock).toFixed(1)}`).join(" ")}" fill="none" stroke="var(--chart-none)" stroke-width="2" stroke-dasharray="4 4" stroke-linecap="round" stroke-linejoin="round"/>`;
    // with the plan: solid green over its wash
    s += `<polyline points="${wp}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
    for (const [i, a] of [[0, "start"], [7, "middle"], [14, "middle"], [21, "middle"], [n - 1, "end"]]) s += `<text class="ax" x="${x(i)}" y="${H - 4}" text-anchor="${a}">${fmt.short(rows[i].date)}</text>`;
    // the scrub cursor (the one interaction)
    s += `<g class="cursor"><line y1="${P.t - 4}" y2="${y(0)}" stroke="var(--ink)" stroke-width="1"/>
      <circle class="c-none" r="4" fill="var(--chart-none)" stroke="var(--surface)" stroke-width="2"/>
      <circle class="c-plan" r="4" fill="var(--accent)" stroke="var(--surface)" stroke-width="2"/></g>`;
    s += `<rect class="hit" x="${P.l - 8}" y="0" width="${iw + 16}" height="${H}" fill="transparent"/>`;
    const svg = `<svg width="${W}" height="${H}" role="img" tabindex="0" aria-label="Projected stock day by day, with and without the plan. Drag, hover or use the arrow keys to read a day.">${s}</svg><div class="readout" aria-live="polite"></div>`;
    return { svg, x, y, n, rows };
  }

  // drag or hover to read a day; it rests on the day an order placed today would arrive
  function mountStockChart(el, d) {
    const W = Math.floor(el.clientWidth);
    if (!W) return;
    const c = stockChart(d, W);
    el.innerHTML = c.svg;
    el.classList.add("scrub");
    const svg = el.querySelector("svg"), g = svg.querySelector(".cursor"), ro = el.querySelector(".readout");
    const arrive = d.supplier && d.supplier.arrives;
    const rest = Math.max(0, c.rows.findIndex((r) => r.date === arrive));
    let cur = rest;
    const show = (i) => {
      cur = i;
      const r = c.rows[i], px = c.x(i);
      const ln = g.querySelector("line");
      ln.setAttribute("x1", px); ln.setAttribute("x2", px);
      const cn = g.querySelector(".c-none"), cp = g.querySelector(".c-plan");
      cn.setAttribute("cx", px); cn.setAttribute("cy", c.y(r.stock) - (r.stock <= 0 ? 1 : 0)); cn.setAttribute("fill", r.stock <= 0 ? "var(--risk)" : "var(--chart-none)");
      cp.setAttribute("cx", px); cp.setAttribute("cy", c.y(r.with_plan));
      ro.innerHTML = `${fmt.day(r.date)} · with the plan <b>${fmt.n0(r.with_plan)}</b> · without <b>${fmt.n0(r.stock)}</b>`;
      const half = ro.offsetWidth / 2;
      ro.style.left = `${Math.min(Math.max(px, half), W - half)}px`;
    };
    const idx = (e) => {
      const b = svg.getBoundingClientRect(), vx = ((e.clientX - b.left) / b.width) * W;
      let best = 0, bd = Infinity;
      for (let i = 0; i < c.n; i++) { const dd = Math.abs(c.x(i) - vx); if (dd < bd) { bd = dd; best = i; } }
      return best;
    };
    svg.addEventListener("pointermove", (e) => show(idx(e)));
    svg.addEventListener("pointerdown", (e) => { svg.setPointerCapture(e.pointerId); show(idx(e)); });
    svg.addEventListener("pointerleave", () => show(rest));
    svg.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight") { e.preventDefault(); show(Math.min(c.n - 1, cur + 1)); }
      if (e.key === "ArrowLeft") { e.preventDefault(); show(Math.max(0, cur - 1)); }
    });
    show(rest);
  }

  window.RP = { D, fmt, esc, sep, rich, li, obj, state, shell, salesChart, stockLegend, mountStockChart, name, role, NB };
})();
