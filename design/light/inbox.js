// Inbox: To do grouped by kind (each group's rule said once), the selected email as a clean document,
// A's vertical approval path beside it and the decision bar pinned under it.
(function () {
  const { D, fmt, esc, sep, rich, li, state, shell } = window.RP;
  const items = D.inbox.items, counts = D.inbox.counts, mb = D.inbox.mailbox;
  const supByName = Object.fromEntries(D.suppliers.map((s) => [s.name, s]));
  const q = new URLSearchParams(location.search);
  const GROUPS = [
    { key: "orders", title: "Orders to suppliers", match: (i) => i.kind === "supplier_po", bulk: true },
    { key: "moves", title: "Stock moves between stores", match: (i) => i.kind === "transfer", bulk: true },
    { key: "other", title: "Other emails", match: () => true, bulk: false },
  ];
  // an email the team's own check flagged is never approved in bulk: it has to be opened
  const flagged = (i) => /Forecasts disagree on/.test(i.why);
  const groupOf = (i) => GROUPS.find((g) => g.match(i));
  const ordered = GROUPS.flatMap((g) => items.filter((i) => groupOf(i) === g));
  let sel = Number(q.get("msg")) || ordered[0].id;
  if (!items.some((i) => i.id === sel)) sel = ordered[0].id;

  // what every row in a group shares, said once
  function note(g, rows) {
    if (g.key === "orders") {
      const over = rows.filter((i) => /Over the \$1,000 limit/.test(i.why)).length;
      return over === rows.length ? `All ${rows.length} are over $1,000: you approve, then Max.` : "Orders over $1,000: you approve, then Max.";
    }
    if (g.key === "moves") return "Store moves always need you, then Max. One email per sending store.";
    return "";
  }
  // each row says only what differs
  function second(i) {
    if (i.kind === "supplier_po") {
      const s = supByName[i.title.replace(/^Order \d+ units from /, "")];
      const by = s && s.order ? `<i class="sep">·</i>delivery by ${fmt.day(s.order.delivery)}` : "";
      const dis = i.why.match(/Forecasts disagree on ([^:]+):/);
      if (dis) return `<span class="flagtx">${li("flag", 12, 2)}Forecasts disagree on ${esc(dis[1])}</span>${by}`;
      const b = i.why.match(/Brings (\d+) item-store positions back to (\d+) weeks/);
      return `${b ? `${b[1]} positions back to ${b[2]} weeks of supply` : ""}${by}`;
    }
    if (i.kind === "transfer") {
      const c = i.why.match(/buying the same units would cost (\$[\d,]+)/);
      return c ? `vs <b>${c[1]}</b> to buy the same units` : esc(i.why);
    }
    return esc(i.why);
  }

  function listHtml() {
    return GROUPS.map((g, gi) => {
      const rows = items.filter((i) => groupOf(i) === g);
      if (!rows.length) return "";
      const n = note(g, rows);
      const fl = rows.filter(flagged).length, ok = rows.length - fl;
      const bulk = !g.bulk || ok < 2 ? "<span></span>"
        : fl ? `<button class="btn btn-secondary btn-sm" data-bulk="${ok}" data-label="Approve ${ok}" title="${fl} flagged ${fl === 1 ? "email is" : "emails are"} left out: open ${fl === 1 ? "it" : "them"} to check the quantities">Approve ${ok}<span class="bx">· ${fl} flagged</span></button>`
        : `<button class="btn btn-secondary btn-sm" data-bulk="${ok}" data-label="Approve all ${ok}">Approve all ${ok}</button>`;
      return `<div class="igroup${gi ? " next" : ""}">
          <div class="gt">${g.title}<span class="n">${rows.length}</span></div>
          ${bulk}
          ${n ? `<div class="gn">${n}</div>` : ""}
        </div>${rows.map((i) => `<button class="irow${i.id === sel ? " sel" : ""}" data-id="${i.id}">
          <span class="tt">${rich(i.title, { code: true })}</span><span class="vv">${esc(i.value)}</span>
          <span class="ss">${second(i)}</span></button>`).join("")}`;
    }).join("");
  }

  // the e-mail as a document: To/Subject, body, the line table (flagged line tinted), totals, closing
  function emailDoc(m) {
    const head = m.lines[0], body = m.lines.slice(1);
    const left = new Set(["Ship to", "Item", "Send to"]), code = new Set(["Ship to", "Item", "Send to"]);
    const flagged = new Set((m.explain.steps || []).filter((s) => s.disagree).map((s) => `${s.item}|${s.store}`));
    const iItem = head.indexOf("Item"), iShip = head.indexOf("Ship to");
    const rows = body.map((r) => {
      const isFlag = iItem >= 0 && iShip >= 0 && flagged.has(`${r[iItem]}|${r[iShip]}`);
      const step = isFlag && m.explain.steps.find((s) => s.item === r[iItem] && s.store === r[iShip]);
      return `<tr class="${isFlag ? "flag" : ""}">${r.map((v, k) => {
        const cell = code.has(head[k]) ? `<span class="code">${esc(v)}</span>` : esc(v);
        const fl = isFlag && k === iItem ? `<span class="fl" title="Forecasts disagree: ${step.per_week} vs ${step.others_week} a week">${li("flag", 13, 2)}</span>` : "";
        return `<td class="${left.has(head[k]) ? "l" : ""}">${cell}${fl}</td>`;
      }).join("")}</tr>`;
    }).join("");
    const totals = m.totals.slice(1).map(([k, v]) => `<div class="tr${k === "Total" ? " sum" : ""}"><span>${esc(k)}</span><span>${esc(v)}</span></div>`).join("");
    // ISO dates and PO ids never break at their hyphens
    const keep = (s) => s.replace(/(\d{4}-\d{2}-\d{2}|PO-\d{8}-SUP-[A-Z])/g, '<span class="nowrap">$1</span>');
    const para = (t) => t.split("\n\n").map((p) => `<p>${keep(esc(p)).replace(/\n/g, "<br>")}</p>`).join("");
    return `<div class="doc">
      <div class="e-hd">
        <div class="r"><span class="k">To</span><span>${esc(m.to_name)} <span class="addr">&lt;${esc(m.to_addr)}&gt;</span></span></div>
        <div class="r"><span class="k">Subject</span><span>${keep(esc(m.subject))}</span></div>
        ${m.attachment_name ? `<div class="r"><span class="k">Attached</span><span><span class="attach">${li("sheet", 14)}${esc(m.attachment_name)}</span></span></div>` : ""}
      </div>
      <div class="e-body">
        ${para(m.opening)}
        <div class="tscroll"><table class="etable"><thead><tr>${head.map((h) => `<th class="${left.has(h) ? "l" : ""}">${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>
        ${totals ? `<div class="totals">${totals}</div>` : ""}
        ${para(m.closing)}
      </div>
      <div class="e-foot">${li("shield", 14)}${esc(m.check_note)}. The numbers come from the plan and are locked.</div>
    </div>`;
  }

  function approvalPath(m) {
    const over = /over the \$1,000 limit/i.test(m.gate.why);
    return `<div class="prop"><div class="k">Approval</div><div class="vsteps">
        <div class="vstep now"><span class="pt"></span><div><div class="who">You</div><div class="why">Approve now</div></div></div>
        ${m.needs_manager ? `<div class="vstep"><span class="pt"></span><div><div class="who">Max</div><div class="why">${over ? "Over the $1,000 limit" : m.kind === "transfer" ? "Store moves always need the line manager" : "The line manager signs off"}</div></div></div>` : ""}
        <div class="vstep"><span class="pt"></span><div><div class="who">${esc(m.to_name)}</div><div class="why">Gets the email after that</div></div></div>
      </div></div>`;
  }

  function readerHtml(id) {
    const it = items.find((i) => i.id === id), m = D.messages[id], g = groupOf(it);
    const pos = ordered.indexOf(it) + 1;
    const kick = `<div class="r-kick">${esc(m ? m.kind_label : g.title)}${m && m.explain.facts.po_id ? `<span class="po"><span class="sep" aria-hidden="true">·</span>${esc(m.explain.facts.po_id)}</span>` : ""}
      <span class="pager"><span class="pos">${pos} of ${ordered.length}</span><button class="icon-btn" aria-label="Previous email" data-nav="-1">${li("up")}</button><button class="icon-btn" aria-label="Next email" data-nav="1">${li("down")}</button><button class="icon-btn d-close" data-close aria-label="Close">${li("x")}</button></span></div>`;
    const dis = it.why.match(/(Forecasts disagree on [^.]+\.(?: Check those quantities\.)?)/);
    const rest = it.why.replace(dis ? dis[1] : "", "").replace(/ ?Over the \$1,000 limit, so the line manager signs off\./, "").trim();
    const f = m && m.explain.facts;
    const total = f && f.total ? fmt.usd(f.total, 2) : esc(it.value);
    const by = f && (f.delivery_by || f.arrive_by);
    const deliver = by ? `<i class="sep">·</i>delivery by ${fmt.day(by)}` : "";
    let h = `<div class="r-scroll"><div class="r-head">${kick}
        <div class="r-title"><h2>${rich(it.title)}</h2><span class="val">${total}</span></div>
        ${rest || deliver ? `<p class="r-sub">${rich(rest)}${deliver}</p>` : ""}
        ${dis ? `<p class="r-flag">${li("flag", 16, 2)}<span>${rich(dis[1])}</span></p>` : ""}
      </div>`;
    if (m) {
      // delivery date, lines and the PO number are already in the header and the email: the side column is the approval path alone
      h += `<div class="r-body">${emailDoc(m)}<aside class="props">${approvalPath(m)}</aside></div>`;
    } else {
      h += `<p class="nodetail">This email opens here the same way as the purchase order to Supplier C.</p>`;
    }
    h += `</div>`;
    const approve = it.needs_manager ? "Approve, send to Max" : "Approve and send";
    h += `<div class="decide" id="decide">
        <div class="dc"><span class="dc-k">${state(it.status_label)}</span></div>
        <button class="btn btn-ghost">Reject</button>
        <button class="btn btn-secondary">${li("message", 15)}Tell the agent…</button>
        <button class="btn btn-secondary">${li("pencil", 15)}Edit</button>
        <button class="btn btn-primary" id="approve">${li("check", 16, 2.25)}${approve}</button>
      </div>`;
    return h;
  }

  const $ = (s) => document.querySelector(s);
  // the same scroll edge as Home: a short fade and a lifted decision bar while more of the email sits below
  function edge() {
    const sc = $("#reader .r-scroll"), dc = $("#reader .decide");
    if (!sc) return;
    const more = sc.scrollTop + sc.clientHeight < sc.scrollHeight - 2;
    sc.classList.toggle("more", more);
    if (dc) dc.classList.toggle("lift", more);
  }
  function fit() {
    const el = $("#reader");
    if (!el || matchMedia("(max-width: 1199px)").matches) { edge(); return; }
    const top = Math.max(16, el.getBoundingClientRect().top);
    el.style.height = `${Math.max(360, innerHeight - top - 16)}px`;
    edge();
  }
  function wire() {
    const sc = $("#reader .r-scroll");
    if (sc) sc.addEventListener("scroll", edge, { passive: true });
  }
  function select(id) {
    sel = id;
    document.querySelectorAll(".irow.sel").forEach((x) => x.classList.remove("sel"));
    const r = document.querySelector(`.irow[data-id="${id}"]`);
    if (r) r.classList.add("sel");
    $("#reader").innerHTML = readerHtml(id);
    if (matchMedia("(max-width: 1199px)").matches) document.body.classList.add("detail-open");
    wire(); fit();
  }

  const { rail, mtop, tabbar, scrim } = shell("inbox");
  const tabs = [["To do", counts.needs], ["Waiting on others", counts.waiting], ["Done", counts.done]];
  document.getElementById("app").innerHTML = `${rail}${mtop}
    <main class="main"><div class="page inbox">
      <header class="ihead">
        <div class="ih-top"><h1>Inbox</h1>
          <span class="mailbox"><span class="dot on"></span><span class="addr">${esc(mb.address)}</span><i class="sep" aria-hidden="true">·</i>checked ${fmt.time(mb.checked_at)}<i class="sep" aria-hidden="true">·</i><a class="link" href="#">Check now</a></span>
          <button class="btn btn-secondary btn-sm">${li("plus", 14)}Supplier message</button></div>
      </header>
      <section class="isplit">
        <div class="ilist">
          <div class="tabs" role="tablist">${tabs.map(([l, n], x) => `<button class="tab${x === 0 ? " on" : ""}" role="tab" aria-selected="${x === 0}">${l}<span class="n">${n}</span></button>`).join("")}</div>
          <div id="ilist">${listHtml()}</div>
        </div>
        <article class="reader panel" id="reader" aria-label="Selected email">${readerHtml(sel)}</article>
      </section>
    </div></main>${scrim}${tabbar}`;
  wire(); fit();

  document.addEventListener("click", (e) => {
    const r = e.target.closest(".irow");
    if (r) return select(Number(r.dataset.id));
    if (e.target.closest("[data-close]")) { document.body.classList.remove("detail-open"); return; }
    const nav = e.target.closest("[data-nav]");
    if (nav) {
      const i = ordered.findIndex((x) => x.id === sel) + Number(nav.dataset.nav);
      if (ordered[i]) select(ordered[i].id);
      return;
    }
    const bulk = e.target.closest("[data-bulk]");
    if (bulk) {   // bulk approval asks once more, and still leaves any flagged email out
      if (!bulk.classList.contains("confirm")) {
        const was = bulk.innerHTML;
        bulk.classList.add("confirm", "btn-strong");
        bulk.textContent = `Confirm: approve ${bulk.dataset.bulk}`;
        setTimeout(() => { bulk.classList.remove("confirm", "btn-strong"); bulk.innerHTML = was; }, 4000);
      }
    }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") document.body.classList.remove("detail-open"); });
  addEventListener("scroll", fit, { passive: true });
  addEventListener("resize", fit);
  if (document.fonts) document.fonts.ready.then(() => { fit(); window.__ready = true; });
})();
