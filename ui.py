"""Look and feel: theme-aware colours, the workflow step bar and the 3D stock map."""
import json
import math

import pandas as pd
import streamlit as st
import streamlit.components.v1 as components

LIGHT = {"page": "#f4f0fa", "panel": "#e5dcee", "active": "#d9c9eb", "drawing": "#e9e1f2", "text": "#2f2342",
         "muted": "#60506f", "border": "#c7b9d4", "accent": "#70478f",
         "status": {"CRITICAL": "#c62f35", "REORDER": "#b7791f", "OK": "#a99bb8", "OVERSTOCK": "#70478f",
                    "NO DATA": "#d9c9eb"}}
DARK = {"page": "#17181c", "panel": "#25272d", "active": "#30323a", "drawing": "#202229", "text": "#f0f0f2",
        "muted": "#b9bbc5", "border": "#454750", "accent": "#c4a3ee",
        "status": {"CRITICAL": "#e5484d", "REORDER": "#e8a33d", "OK": "#8f929e", "OVERSTOCK": "#c4a3ee",
                   "NO DATA": "#454750"}}
STATUS_TEXT = {"CRITICAL": "Runs out before delivery", "REORDER": "Reorder", "OK": "Healthy",
               "OVERSTOCK": "Overstocked", "NO DATA": "No forecast"}

# the workflow, in order: (page, short name, what happens)
STEPS = [("Upload & match", "Match fields", "Read the workbook"),
         ("Plan & alerts", "Plan", "Stock-outs, orders, transfers"),
         ("Review drafts", "Review", "Operator checks every email"),
         ("Approvals", "Approve", "Line manager signs off"),
         ("Supplier inbox", "Replies", "Answers come back as drafts")]


def pal() -> dict:
    try:
        return DARK if st.context.theme.type == "dark" else LIGHT
    except Exception:
        return DARK


def css():
    p = pal()
    st.markdown(f"""<style>
h1, h2, h3 {{ letter-spacing: -0.01em; }}
[data-testid="stMetricValue"] {{ font-weight: 400; }}
.st-key-steps [data-testid="stHorizontalBlock"] {{ gap: 0; border-bottom: 1px solid {p['border']}; }}
.st-key-steps [data-testid="stButton"], .st-key-steps .stButton {{ width: 100%; }}
.st-key-steps button {{ width: 100%; min-height: 64px; border: none !important; border-radius: 0 !important;
  background: transparent; justify-content: flex-start; text-align: left; padding: 10px 14px;
  border-bottom: 2px solid transparent !important; box-shadow: none !important; }}
.st-key-steps button p {{ font-size: 0.95rem; }}
.st-key-steps button:hover:not(:disabled) {{ background: {p['panel']}; }}
.st-key-steps [class*="st-key-step_on"] button {{ background: {p['active']};
  border-bottom: 2px solid {p['accent']} !important; }}
.st-key-steps button:disabled {{ opacity: 0.45; }}
.step-note {{ color: {p['muted']}; font-size: 0.8rem; margin: -6px 0 0 14px; }}
.hero {{ font-size: clamp(36px, 4.6vw, 64px); line-height: 1.08; font-weight: 400; letter-spacing: -0.02em;
  margin: 8vh 0 12px 0; }}
.hero-sub {{ color: {p['muted']}; font-size: 1.1rem; max-width: 44rem; margin-bottom: 28px; }}
</style>""", unsafe_allow_html=True)


def steps(current: str, allowed: list[str], go):
    """Clickable step bar; steps another role owns are shown but disabled."""
    with st.container(key="steps"):
        cols = st.columns(len(STEPS))
        for i, (col, (page, name, note)) in enumerate(zip(cols, STEPS)):
            on = page == current
            with col:
                st.button(f"**{i + 1:02d}**  {name}", key=f"step_on_{i}" if on else f"step_{i}",
                          disabled=page not in allowed, on_click=go, args=(page,),
                          help=None if page in allowed else "Done by another role")
                st.markdown(f"<div class='step-note'>{note}</div>", unsafe_allow_html=True)


def stock_map(pos: pd.DataFrame, healthy_weeks: float = 6, height: int = 520):
    """Bars = days of supply per item and store, coloured by status. Drag to rotate, scroll to zoom, hover for detail."""
    p = pal()
    d = pos.copy()
    d["dos"] = pd.to_numeric(d.days_of_supply, errors="coerce").replace([math.inf, -math.inf], 999).fillna(0)
    keep = ["store_id", "item_id", "status", "dos", "on_hand", "avg_daily_forecast", "order_units", "transfer_in",
            "stockout_date", "lost_sales_risk"]
    for k in keep:
        if k not in d:
            d[k] = None
    d = d[keep].sort_values(["store_id", "item_id"])
    d["stockout_date"] = d.stockout_date.astype("string").str[:10]
    rows = json.loads(d.to_json(orient="values"))
    data = {"rows": rows, "stores": sorted(d.store_id.unique().tolist()), "items": sorted(d.item_id.unique().tolist()),
            "healthy": healthy_weeks * 7, "pal": p, "label": STATUS_TEXT}
    html = _MAP.replace("__DATA__", json.dumps(data, default=str)).replace("__H__", str(height))
    components.html(html, height=height + 8)


_MAP = r"""
<div id="wrap" style="position:relative;height:__H__px;font-family:'Segoe UI','Microsoft YaHei',sans-serif">
  <div id="tip" style="position:absolute;pointer-events:none;display:none;padding:10px 12px;font-size:13px;
       line-height:1.5;border-radius:2px;min-width:190px;z-index:3"></div>
  <div id="legend" style="position:absolute;left:12px;top:10px;font-size:12px;z-index:2"></div>
  <div id="hint" style="position:absolute;right:12px;top:10px;font-size:12px;z-index:2">Drag to rotate · scroll to zoom · hover a bar</div>
  <div id="mode" style="position:absolute;right:12px;top:34px;z-index:2;display:flex"></div>
</div>
<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js"></script>
<script>
const D = __DATA__, P = D.pal, wrap = document.getElementById('wrap');
document.body.style.margin = '0'; document.body.style.background = 'transparent';
const tip = document.getElementById('tip'), legend = document.getElementById('legend'), hint = document.getElementById('hint');
tip.style.background = P.panel; tip.style.color = P.text; tip.style.border = '1px solid ' + P.border;
hint.style.color = P.muted;
const counts = {}; D.rows.forEach(r => counts[r[2]] = (counts[r[2]] || 0) + 1);
legend.innerHTML = Object.keys(D.label).filter(s => counts[s]).map(s =>
  `<span style="display:inline-flex;align-items:center;margin-right:14px;color:${P.text}">
   <span style="width:10px;height:10px;background:${P.status[s]};margin-right:6px;border-radius:2px"></span>
   ${D.label[s]} <span style="color:${P.muted};margin-left:4px">${counts[s]}</span></span>`).join('');

const W = () => wrap.clientWidth, H = __H__;
const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); renderer.setSize(W(), H); renderer.setClearColor(0, 0);
wrap.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(38, W() / H, 0.1, 2000);

// layout: few items -> one row per store; many items -> a square block per store
const S = D.stores, I = D.items, nI = I.length, cols = nI <= 40 ? nI : Math.ceil(Math.sqrt(nI)),
      rowsPer = Math.ceil(nI / cols), gap = 1.25, block = rowsPer === 1;
const CAP = Math.max(D.healthy * 1.6, 70), HMAX = Math.max(6, cols * gap * 0.28);
const hOf = dos => Math.max(0.06, Math.min(dos, CAP) / CAP * HMAX);
function place(si, ii) {
  const c = ii % cols, r = Math.floor(ii / cols);
  return block ? [c * gap, si * gap * 1.6] : [si * (cols + 2) * gap + c * gap, r * gap];
}
const spanX = block ? (cols - 1) * gap : (S.length * (cols + 2) - 2) * gap - gap,
      spanZ = block ? (S.length - 1) * gap * 1.6 : (rowsPer - 1) * gap;
const cx = spanX / 2, cz = spanZ / 2;

const geo = new THREE.BoxGeometry(0.82, 1, 0.82); geo.translate(0, 0.5, 0);
const mat = new THREE.MeshLambertMaterial({color: 0xffffff});
const mesh = new THREE.InstancedMesh(geo, mat, D.rows.length);
const m4 = new THREE.Matrix4(), col = new THREE.Color(), base = [], pos = [];
const sIdx = Object.fromEntries(S.map((s, i) => [s, i])), iIdx = Object.fromEntries(I.map((s, i) => [s, i]));
// two height modes: days of supply (short = at risk) and sales at risk in $ (tall = at risk)
const maxRisk = Math.max(1, ...D.rows.map(r => +r[9] || 0));
const hDos = D.rows.map(r => hOf(r[3])), hRisk = D.rows.map(r => Math.max(0.06, (+r[9] || 0) / maxRisk * HMAX));
let target = hDos, cur = hDos.slice(), moving = false, mode = 'dos';
function setBar(k) { m4.makeScale(1, cur[k], 1); m4.setPosition(pos[k][0], 0, pos[k][1]); mesh.setMatrixAt(k, m4); }
D.rows.forEach((r, k) => {
  const [x, z] = place(sIdx[r[0]], iIdx[r[1]]); pos.push([x - cx, z - cz]); setBar(k);
  col.set(P.status[r[2]] || P.status.OK); mesh.setColorAt(k, col); base.push(col.clone());
});
scene.add(mesh);

// floor grid and the healthy-stock plane
const size = Math.max(spanX, spanZ) + 4;
const grid = new THREE.GridHelper(size, Math.round(size / gap), new THREE.Color(P.border), new THREE.Color(P.border));
grid.material.transparent = true; grid.material.opacity = 0.45; scene.add(grid);
const yH = hOf(D.healthy);
const plane = new THREE.Mesh(new THREE.PlaneGeometry(spanX + 2, spanZ + 2),
  new THREE.MeshBasicMaterial({color: new THREE.Color(P.accent), transparent: true, opacity: 0.10, side: THREE.DoubleSide, depthWrite: false}));
plane.rotation.x = -Math.PI / 2; plane.position.y = yH; scene.add(plane);
const edge = new THREE.LineSegments(new THREE.EdgesGeometry(plane.geometry), new THREE.LineBasicMaterial({color: new THREE.Color(P.accent)}));
edge.rotation.x = -Math.PI / 2; edge.position.y = yH; scene.add(edge);

function label(text, x, y, z, color, px) {
  const c = document.createElement('canvas'), g = c.getContext('2d'); const f = (px || 40) + 'px Segoe UI, sans-serif';
  g.font = f; c.width = Math.ceil(g.measureText(text).width) + 16; c.height = (px || 40) + 16;
  g.font = f; g.fillStyle = color; g.textBaseline = 'middle'; g.fillText(text, 8, c.height / 2);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, depthTest: false}));
  const k = 0.016 * (px || 40) / 40 * Math.max(1, size / 30); s.scale.set(c.width * k, c.height * k, 1); s.position.set(x, y, z);
  s.center.set(anchor === undefined ? 0.5 : anchor, 0.5); s.renderOrder = 10; scene.add(s); return s;
}
var anchor;
anchor = 0; const planeLabel = label(`${Math.round(D.healthy / 7)} weeks of supply`, -cx - 1, yH + 0.45, cz + 1, P.accent, 34);
anchor = 1;
S.forEach((s, i) => {
  const [x, z] = place(i, 0);
  if (block) label(s, -cx - 0.9, 0.3, z - cz, P.text, 44);
  else { anchor = 0.5; label(s, x - cx + (cols * gap) / 2 - gap / 2, 0.3, spanZ / 2 + 2, P.text, 44); }
});

// height toggle
const modeBox = document.getElementById('mode');
const MODES = {dos: 'Days of supply', risk: 'Sales at risk ($)'};
function drawModes() {
  modeBox.innerHTML = Object.entries(MODES).map(([k, t]) => `<button data-m="${k}" style="font:12px 'Segoe UI',sans-serif;
    padding:6px 10px;cursor:pointer;border:1px solid ${P.border};margin-left:-1px;border-radius:0;
    background:${k === mode ? P.active : 'transparent'};color:${k === mode ? P.text : P.muted};
    border-bottom:2px solid ${k === mode ? P.accent : P.border}">${t}</button>`).join('');
  modeBox.querySelectorAll('button').forEach(b => b.onclick = () => {
    mode = b.dataset.m; target = mode === 'dos' ? hDos : hRisk; moving = true;
    plane.visible = edge.visible = planeLabel.visible = mode === 'dos'; drawModes();
  });
}
drawModes();

scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 0.85));
const sun = new THREE.DirectionalLight(0xffffff, 0.55); sun.position.set(size * 0.4, size, size * 0.6); scene.add(sun);

const dist = Math.max(spanX, spanZ * 2.2, 14);
camera.position.set(dist * 0.15, dist * 0.55, dist * 0.95); camera.lookAt(0, HMAX * 0.3, 0);
const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.target.set(0, HMAX * 0.3, 0); controls.enableDamping = true; controls.autoRotate = true; controls.autoRotateSpeed = 0.5;
controls.maxPolarAngle = Math.PI * 0.49; controls.minDistance = 4; controls.maxDistance = dist * 3;
controls.addEventListener('start', () => { controls.autoRotate = false; });

const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(); let hover = -1;
const fmt = (v, d) => v === null || v === undefined || Number.isNaN(v) ? '–' : Number(v).toLocaleString(undefined, {maximumFractionDigits: d || 0});
renderer.domElement.addEventListener('pointermove', e => {
  const b = renderer.domElement.getBoundingClientRect();
  mouse.set((e.clientX - b.left) / b.width * 2 - 1, -(e.clientY - b.top) / b.height * 2 + 1);
  ray.setFromCamera(mouse, camera); const hit = ray.intersectObject(mesh)[0];
  if (hover >= 0) { mesh.setColorAt(hover, base[hover]); }
  hover = hit ? hit.instanceId : -1;
  if (hover >= 0) {
    const r = D.rows[hover]; mesh.setColorAt(hover, base[hover].clone().lerp(new THREE.Color(P.text), 0.35));
    tip.innerHTML = `<div style="font-weight:600">${r[1]} · ${r[0]}</div>
      <div style="display:flex;align-items:center;gap:6px;margin:2px 0 6px"><span style="width:9px;height:9px;background:${P.status[r[2]]};border-radius:2px"></span>${D.label[r[2]] || r[2]}</div>
      <div>Days of supply <b>${r[3] >= 999 ? 'no demand' : fmt(r[3], 1)}</b></div>
      ${(+r[9] || 0) > 0 ? `<div>Sales at risk <b>$${fmt(r[9])}</b></div>` : ''}
      <div>On hand <b>${fmt(r[4])}</b> · forecast/day <b>${fmt(r[5], 2)}</b></div>
      ${r[8] ? `<div>Runs out <b>${r[8]}</b></div>` : ''}
      ${r[7] > 0 ? `<div>Transfer in <b>${fmt(r[7])}</b></div>` : ''}
      ${r[6] > 0 ? `<div>Order <b>${fmt(r[6])}</b> units</div>` : ''}`;
    tip.style.display = 'block';
    const x = e.clientX - b.left + 14, y = e.clientY - b.top + 14;
    tip.style.left = Math.min(x, b.width - 210) + 'px'; tip.style.top = Math.min(y, H - 150) + 'px';
  } else tip.style.display = 'none';
  mesh.instanceColor.needsUpdate = true;
});
renderer.domElement.addEventListener('pointerleave', () => { tip.style.display = 'none'; });
window.addEventListener('resize', () => { renderer.setSize(W(), H); camera.aspect = W() / H; camera.updateProjectionMatrix(); });
(function loop() {
  requestAnimationFrame(loop);
  if (moving) {
    let left = 0;
    for (let k = 0; k < cur.length; k++) { cur[k] += (target[k] - cur[k]) * 0.12; left += Math.abs(target[k] - cur[k]); setBar(k); }
    mesh.instanceMatrix.needsUpdate = true; if (left < 0.01) moving = false;
  }
  controls.update(); renderer.render(scene, camera);
})();
</script>
"""
