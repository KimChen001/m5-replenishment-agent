// Home: the week's outcome, what the agent did, then one alert list (urgency sections) beside the selected alert's working.
(function () {
  const { D, fmt, esc, sep, rich, li, state, shell, salesChart, stockLegend, mountStockChart, name } = window.RP;
  const A = D.alerts, ALL = A.list, S = D.summary, P = D.plan, O = D.outcome;
  const keyOf = (a) => `${a.item}|${a.store}`;
  const byKey = Object.fromEntries(ALL.map((a) => [keyOf(a), a]));
  const SECS = [
    { st: "CRITICAL", label: "Will run out", tone: "risk", range: true },
    { st: "REORDER", label: "Below safety stock", tone: "warn" },
    { st: "OVERSTOCK", label: "Overstocked", tone: "over" },
  ];
  const secOf = (st) => SECS.find((s) => s.st === st);
  // soonest run-out first, then fewest days, so the big number climbs; overstock: the most days first
  const SORTED = Object.fromEntries(SECS.map(({ st }) => [st, ALL.filter((a) => a.status === st).sort(st === "OVERSTOCK"
    ? (p, q) => q.dos - p.dos
    : (p, q) => p.runs_out.localeCompare(q.runs_out) || p.dos - q.dos)]));
  const listOf = (st) => SORTED[st];
  // the urgent section shows every row; the long ones preview five, then "Show all N"
  const LIMIT = { CRITICAL: Infinity, REORDER: 5, OVERSTOCK: 5 };
  const q = new URLSearchParams(location.search);
  let sel = byKey[q.get("alert")] ? q.get("alert") : keyOf(listOf("CRITICAL")[0]);
  const open = new Set([byKey[sel].status]);   // a deep link opens only its own section, so the selected row is on screen
  const showAll = {};
  const narrow = () => matchMedia("(max-width: 1199px)").matches;   // the same width at which the CSS turns the panel into a sheet

  // ---------- band (a): the outcome in one sentence, one quiet facts line, the stock-count line ----------
  function hero() {
    const h = Number(D.run.at.slice(11, 13));
    const hello = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
    const crit = listOf("CRITICAL");
    const lastOut = crit.map((a) => a.runs_out).sort().pop();
    const days = Math.round((Date.parse(lastOut) - Date.parse(A.snapshot)) / 864e5);
    const cover = S.covered === S.critical ? `Store moves cover all ${S.covered}.` : `Store moves cover ${S.covered} of ${S.critical}.`;
    const dot = '<i class="sep" aria-hidden="true">·</i><wbr>';   // the facts may wrap after a dot, never inside a fact
    return `<section class="hero">
      <div class="hero-top">
        <div>
          <p class="eyebrow">${hello}, ${esc(name)}</p>
          <h1 class="headline">${S.critical} stock-outs coming in the next ${days} days. ${cover}</h1>
        </div>
        <button class="btn btn-secondary">${li("upload", 16)}Upload this week’s Excel</button>
      </div>
      <p class="facts"><span class="fact">Sales at risk <b>${fmt.usd(S.risk)} → ${fmt.usd(S.risk_after)}</b></span>${dot}<span class="fact"><b>${P.orders} orders</b> ${esc(P.order_value)}</span>${dot}<span class="fact"><b>${P.transfers} store moves</b> save ${esc(P.transfer_saving)} vs buying</span>${dot}<span class="fact">Forecast <b>${esc(D.forecast.used)}</b></span></p>
    </section>`;
  }

  // ---------- band (b): what the agent did, ending in the page's one primary button ----------
  function runStrip() {
    const nodes = D.pipeline.nodes;
    const steps = [
      ["Read the stock count", nodes[0].headline.split(";")[0]],
      ["Forecast demand", `${D.forecast.used} · ${S.positions} positions`],
      ["Planned the fixes", `${P.orders} orders · ${P.transfers} store moves`],
      [`Wrote ${O.needs} emails`, "Every number checked"],
    ];
    const took = nodes.reduce((t, n) => t + n.ms, 0) / 1000;
    const hop = `<span class="hop" aria-hidden="true">${li("right", 12, 2)}</span>`;
    const dot = '<i class="sep" aria-hidden="true">·</i>';
    // one caption line; the detail (what the agent watches, the file's own date, how long the run took) sits in tooltips
    const fileTip = `${D.run.source} is dated ${fmt.long(D.dates.file)}. Its dates are moved forward so the stock count is today.`;
    return `<section class="run" aria-label="What the agent did">
      <p class="run-cap">
        <span class="live" title="${esc(D.pipeline.reply.headline)}"><span class="dot on"></span><b>Agent on</b></span>${dot}<span title="${esc(fileTip)}">Stock count of ${fmt.day(D.run.snapshot)}<span class="fname"> (${esc(D.run.source)})</span></span>${dot}<span title="The run took ${fmt.n1(took)} s">last run ${fmt.time(D.run.at)}</span><span class="how">${dot}<a class="link" href="#">How it ran</a></span>
      </p>
      <div class="panel strip-wrap">
        <div class="prog" aria-hidden="true">${steps.map(() => "<i></i>").join("")}<i class="now"></i></div>
        <ol class="strip">
          ${steps.map(([t, s], i) => `<li class="st">${i ? hop : ""}<span class="ic">${li("check", 16, 2.25)}</span><span class="tx"><span class="tt">${esc(t)}</span><span class="sb">${esc(s)}</span></span></li>`).join("")}
          <li class="st now">${hop}<span class="ic"><span class="ring"></span></span><span class="tx"><span class="tt">Waiting for you</span><span class="sb">Nothing goes out until you approve</span></span><a class="btn btn-primary btn-md" href="inbox.html">Review ${O.needs}${li("arrow", 16, 2)}</a></li>
        </ol>
      </div>
    </section>`;
  }

  // ---------- the list: urgency sections instead of tabs; every row one height ----------
  // A row keeps the team's alarm + action format, cut to one line each; the details panel has the full sentences.
  // Cuts only (nothing reworded): the overstock line's second clause, per-store breakdowns "(45)", the merchandising
  // note "(discount, promotion or other stores)" and an order's "; arrives …".
  const briefAlarm = (a) => (a.status === "OVERSTOCK" ? a.alarm.replace(/, above the [^.]*\.$/, ".") : a.alarm);
  const briefAction = (t) => t.replace(/ \(\d[\d,]*\)/g, "").replace(/ \([^)]*,[^)]*\)/g, "").replace(/; [^;]*$/, ".");
  function rowHtml(a, tone) {
    const k = keyOf(a), st = a.actions[0] && a.actions[0].status;
    const all = a.actions.map((x) => x.text).join(" ");
    const extra = a.actions.length - 1;
    const act = a.actions[0] ? rich(briefAction(a.actions[0].text), { code: true, nums: true }) : "";
    return `<button class="arow${k === sel ? " sel" : ""}" data-key="${k}" title="${esc(sep(a.alarm))} ${esc(sep(all))}">
      <span class="dot ${tone}"></span>
      <span class="tx"><span class="al">${rich(briefAlarm(a), { code: true })}</span><span class="ac">${act}${extra > 0 ? `<span class="more-n">+${extra} more</span>` : ""}</span><span class="st-m">${st ? state(st.label) : ""}</span></span>
      <span class="rc"><span class="dn">${fmt.days(a.dos)}<small>days</small></span>${st ? state(st.label) : ""}</span>
    </button>`;
  }
  function listHtml() {
    const secs = SECS.map((s) => {
      const rows = listOf(s.st), isOpen = open.has(s.st);
      const lim = showAll[s.st] ? rows.length : LIMIT[s.st];
      const dates = rows.map((a) => a.runs_out).sort();
      const rng = s.range && rows.length ? `<span class="rng">· ${fmt.day(dates[0])} – ${fmt.day(dates[dates.length - 1])}</span>`
        : s.st === "OVERSTOCK" ? `<span class="rng">· most days first</span>` : "";
      return `<div class="sec-wrap${isOpen ? " open" : ""}" data-sec="${s.st}">
        <button class="sec" aria-expanded="${isOpen}"><span class="dot ${s.tone}"></span><span class="lab">${s.label}${rng}</span><span class="n">${rows.length}</span><span class="chev">${li("right", 14, 2)}</span></button>
        <div class="rows"${isOpen ? "" : " hidden"}>${isOpen ? rows.slice(0, lim).map((r) => rowHtml(r, s.tone)).join("") + (rows.length > lim ? `<button class="more-rows" data-more="${s.st}">Show all ${rows.length}</button>` : "") : ""}</div>
      </div>`;
    }).join("");
    return `<div class="alist-head"><h2>Stock alerts</h2><span class="c3 t12">Soonest run-out first</span></div>${secs}`;
  }
  // the chat agent: one quiet box, pinned to the bottom of the list column (above the tab bar on phones)
  function askHtml() {
    const c = D.pipeline.chat;
    return `<form class="askbar" role="search" onsubmit="return false">
      <label class="ask" title="${esc(c.name)}: ${esc(c.about.charAt(0).toLowerCase() + c.about.slice(1))}">
        <input type="text" placeholder="Ask about this week…" aria-label="Ask the agent about this week" autocomplete="off">
        <button class="ask-go" type="submit" aria-label="Ask">${li("arrow", 16, 2)}</button>
      </label>
    </form>`;
  }

  // ---------- details ----------
  const term = (v, l, res = false, tone = "") => `<div class="term${res ? " res" : ""}${tone ? " " + tone : ""}"><div class="v">${v}</div><div class="l">${l}</div></div>`;
  const op = (s) => `<div class="op" aria-hidden="true">${s}</div>`;
  const givers = (d) => d.stores.filter((x) => x.can_give > 0 && x.cost != null);
  // the plan buys when nothing moves in and the supplier line has units
  const isOrder = (d) => !(d.transfer_in > 0) && d.supplier && d.supplier.units > 0;
  const BASIS = { EOQ: "EOQ", MOQ: "minimum order", gap: "the gap" };

  function chain(a, d) {
    const f = d.forecast, s = d.supplier, buy = s.unit_cost + s.freight, g = givers(d);
    const cheapMove = g.length ? Math.min(...g.map((x) => x.cost)) : null;
    const cells = [
      { k: "Forecast", v: `${fmt.n1(f.weekly)}<small>/wk</small>`, u: esc(f.used) },
      { k: "Days of stock", v: `${fmt.days(d.dos)}<small>days</small>`, u: `runs out ${d.exact ? "" : "around "}${fmt.day(d.runs_out)}`, tone: a.status === "CRITICAL" ? "red" : a.status === "REORDER" ? "amber" : "" },
      { k: "Gap", v: `${fmt.n0(d.gap)}<small>units</small>`, u: "short of safety stock" },
      d.transfer_in > 0
        ? { k: "Cheaper fix", v: `${fmt.usd(cheapMove, 2)}<small>/unit</small>`, u: `to move, vs ${fmt.usd(buy, 2)} to buy` }
        : isOrder(d)
          ? { k: "Order size", v: `${fmt.n0(s.units)}<small>units</small>`, u: `${BASIS[s.basis] || esc(s.basis)}, in cases of ${s.case_pack}` }
          : { k: "Cheaper fix", v: `${fmt.usd(buy, 2)}<small>/unit</small>`, u: g.length ? `to buy, vs ${fmt.usd(cheapMove, 2)} to move` : "to buy" },
    ];
    return `<div class="chain" id="chain">
      <div class="chain-k"><span>How the agent worked it out</span><span>4 steps</span></div>
      <div class="chain-row">${cells.map((c, i) => `<button class="cell${i === 0 ? " on" : ""}${c.tone ? " " + c.tone : ""}" data-go="s${i + 1}">
        <span class="k"><b>${i + 1}</b>${c.k}</span><span class="v">${c.v}</span><span class="u">${c.u}</span>${i < 3 ? `<span class="hop" aria-hidden="true">${li("right", 12, 2)}</span>` : ""}</button>`).join("")}</div>
    </div>`;
  }

  function step1(d) {
    const f = d.forecast;
    const ranked = [...f.scores].sort((p, q) => p.wape - q.wape);
    const maxW = Math.max(...ranked.map((r) => r.wape));
    const weekly = (m) => (m === f.used ? f.weekly : (f.others.find((o) => o.model === m) || {}).weekly);
    const who = f.about.split(": ")[0], trained = (f.about.match(/trained on .*$/) || [""])[0].replace(/(\d{4})-(\d{4})/, "$1–$2");
    return `<section class="step" id="s1">
      <h3 class="s-h"><span class="sn">1</span>Forecast the demand</h3>
      <p class="say"><b>${esc(f.used)}</b> expects <b class="nowrap">${fmt.n1(f.weekly)} units a week</b> at ${d.store}, about <b class="nowrap">${fmt.n1(d.avg_daily)} a day</b>.</p>
      <div class="fig">
        <div class="fig-h"><span class="fig-t">Sales a day, then the forecast for the next ${f.weeks_ahead.length} weeks</span>
          <span class="legend"><span><i class="sw box" style="background:var(--chart-sold)"></i>Sold</span><span><i class="sw dash" style="border-color:var(--chart-fc)"></i>${esc(f.used)} forecast</span></span></div>
        <div class="chart" data-chart="sales"></div>
      </div>
      <table class="models"><caption>Why ${esc(f.used)}: the lowest error over the last ${ranked[0].weeks} weeks of real sales</caption>
        <colgroup><col class="m"><col class="e"><col class="w"></colgroup>
        <thead><tr><th>Model</th><th>WAPE, lower is better</th><th>This item</th></tr></thead>
        <tbody>${ranked.map((s) => `<tr class="${s.used ? "used" : ""}"><td>${esc(s.model)}${s.used ? '<span class="used">used</span>' : ""}</td><td><span class="bar" style="width:${Math.round((s.wape / maxW) * 80)}px"></span>${fmt.pct(s.wape)}</td><td>${fmt.n1(weekly(s.model))}/wk</td></tr>`).join("")}</tbody>
      </table>
      <p class="fine" title="${esc(f.used)} is ${esc(f.about)}">${esc(f.used)} is ${esc(who)}, ${esc(trained)}.</p>
    </section>`;
  }

  function step2(a, d) {
    const tone = a.status === "CRITICAL" ? "red" : a.status === "REORDER" ? "amber" : "";
    return `<section class="step" id="s2">
      <h3 class="s-h"><span class="sn">2</span>Days of stock</h3>
      <div class="eq">${term(fmt.n0(d.on_hand), "on hand")}${op("÷")}${term(fmt.n2(d.avg_daily), "sells a day")}${op("=")}${term(fmt.days(d.dos), "days of stock", true, tone)}</div>
      <p class="say">So it runs out ${d.exact ? "on" : "around"} <b>${fmt.day(d.runs_out)}</b>. ${d.on_order ? `${fmt.n0(d.on_order)} more are already on order.` : "Nothing is on order."}</p>
      <p class="fine">The run-out date comes from the day-by-day forecast, so it can differ from the average.</p>
    </section>`;
  }

  function step3(d) {
    const s = d.supplier;
    const safety = Math.round(d.safety_units), gap = Math.round(d.gap);
    let shelf = Math.round(d.stock_at_delivery);
    if (safety - gap !== shelf && Math.abs(safety - gap - d.stock_at_delivery) < 1) shelf = safety - gap; // whole units, so the line adds up
    const lost = d.short_before_delivery > 0 ? `; by then <b>${fmt.n0(d.short_before_delivery)} units</b> of sales are lost` : `, ${fmt.n0(d.lead_time)} days from now`;
    return `<section class="step" id="s3">
      <h3 class="s-h"><span class="sn">3</span>Gap to safety stock</h3>
      <div class="eq">${term(fmt.n0(safety), `safety stock, ${fmt.n0(d.safety_weeks)} weeks`)}${op(fmt.minus)}${term(fmt.n0(shelf), `on the shelf ${fmt.day(s.arrives)}`)}${op("=")}${term(fmt.n0(gap), "units short", true)}</div>
      <p class="say">An order placed today arrives <b>${fmt.day(s.arrives)}</b>${lost}.</p>
      <div class="fig">
        <div class="fig-h"><span class="fig-t">Projected stock, day by day</span><span class="legend">${stockLegend(d)}</span></div>
        <div class="chart" data-chart="stock" title="Drag across the chart to read a day"></div>
      </div>
    </section>`;
  }

  function step4(d) {
    const s = d.supplier, buy = s.unit_cost + s.freight;
    const g = givers(d).sort((p, q) => q.moved - p.moved || p.cost - q.cost);
    const far = d.stores.filter((x) => x.can_give > 0 && x.cost == null).map((x) => x.store);
    const pick = (n) => `<span class="chosen-tag">${li("check", 14, 2.25)}${fmt.n0(n)} units</span>`;
    const rows = [
      ...g.map((x) => ({ chosen: x.moved > 0, html: `<td>Move from <span class="code">${x.store}</span></td><td>${fmt.n1(x.dos)}</td><td>${fmt.n0(x.can_give)}</td><td>${fmt.usd(x.cost, 2)}</td><td class="pick">${x.moved > 0 ? pick(x.moved) : "–"}</td>` })),
      ...(s.serves ? [{ chosen: s.units > 0, html: `<td>Buy from ${esc(s.name)}<span class="sub">${fmt.usd(s.unit_cost, 2)} + ${fmt.usd(s.freight, 2)} freight</span></td><td>–</td><td>–</td><td>${fmt.usd(buy, 2)}</td><td class="pick">${s.units > 0 ? pick(s.units) : "No order needed"}</td>` }] : []),
    ].sort((p, q) => Number(q.chosen) - Number(p.chosen));
    const g0 = g[0];
    const give = g0 ? `<b>Can give</b> = (days of stock ${fmt.minus} ${fmt.n0(d.keep_days)}) × daily sales, so ${g0.store} gives (${fmt.n1(g0.dos)} ${fmt.minus} ${fmt.n0(d.keep_days)}) × ${g0.daily} = ${fmt.n0(g0.can_give)}. ` : "";
    // an order's size, as a labelled equation like steps 2 and 3: the largest of three sizes, rounded up to whole cases
    const cases = s.units > 0 ? Math.round(s.units / s.case_pack) : 0;
    const size = s.units > 0 ? `<div class="eq-k">Order size: the largest of three, rounded up to whole cases</div>
      <div class="eq eq-sm">${term(fmt.n0(s.eoq), "EOQ")}${op("·")}${term(fmt.n0(s.moq), "min order")}${op("·")}${term(fmt.n0(s.gap), "gap")}${op("→")}${term(fmt.n0(s.units), `${cases} cases of ${s.case_pack}`, true)}</div>` : "";
    const eoq = s.units > 0 && s.yearly && s.holding_cost ? `<b>EOQ</b> = √(2 × ${fmt.n0(s.yearly)} a year ×${fmt.usd(s.order_fee_share)} order fee share ÷ ${fmt.usd(s.holding_cost, 3)} to hold one a year) = ${fmt.n0(s.eoq)}. ` : "";
    const farNote = far.length ? `<span title="${far.join(", ")}">${far.length === 1 ? far[0] + " has" : far.length + " other stores have"} spare stock but no transport route to ${d.store} in the file.</span>` : "";
    return `<section class="step" id="s4">
      <h3 class="s-h"><span class="sn">4</span>Close the gap the cheaper way<span class="aside">other stores first, then the supplier</span></h3>
      <div class="tscroll"><table class="opts">
        <thead><tr><th>Option</th><th>Days of stock</th><th>Can give</th><th>Cost a unit</th><th>This plan</th></tr></thead>
        <tbody>${rows.map((r) => `<tr class="${r.chosen ? "chosen" : ""}">${r.html}</tr>`).join("")}</tbody>
      </table></div>
      ${size}
      <p class="verdict">${li("check", 16, 2.25)}<span><span class="k">Why this plan:</span> ${rich(d.why, { nums: true })}</span></p>
      <p class="fine">${give}${eoq}${farNote}</p>
    </section>`;
  }

  // how many lines the whole email carries: from the message itself when we have it, else the alert actions that point at it
  function linesOf(em) {
    const m = D.messages[em.id];
    if (m && m.explain && m.explain.facts && m.explain.facts.lines) return m.explain.facts.lines;
    return ALL.reduce((n, x) => n + x.actions.filter((y) => y.status && y.status.id === em.id && /^(Move|Order) /.test(y.text)).length, 0);
  }
  function decide(em) {
    if (!em) return "";
    const n = em.kind === "transfer" || em.kind === "supplier_po" ? linesOf(em) - 1 : 0;
    const scope = `Goes out in one email${n > 0 ? ` with ${n} other line${n === 1 ? "" : "s"}` : ""}`;
    return `<div class="decide" id="decide">
      <div class="dc"><span class="dc-k">${scope}</span><p><b>${rich(em.title)}</b>${em.value ? `, ${esc(em.value)}` : ""}.${em.needs_manager ? " Max signs after you." : ""}</p></div>
      <a class="btn btn-secondary" href="inbox.html?msg=${em.id}">Open email</a>
      <button class="btn btn-strong" id="approve">${li("check", 16, 2.25)}Approve</button>
    </div>`;
  }

  function detailHtml(key) {
    const a = byKey[key], d = D.details[key], sec = secOf(a.status);
    const rows = listOf(a.status), pos = rows.indexOf(a) + 1;
    const st = a.actions[0] && a.actions[0].status;
    const em = st && D.inbox.items.find((i) => i.id === st.id);
    let h = `<div class="d-scroll" id="dscroll">
      <div class="d-head">
        <div class="d-kick"><span class="dot ${sec.tone}"></span>${sec.label}<span class="sep" aria-hidden="true">·</span><span class="tnum">${fmt.days(a.dos)} days of stock</span>
          <span class="pager"><span class="pos">${pos} of ${rows.length}</span><button class="icon-btn" data-nav="-1" aria-label="Previous alert">${li("up")}</button><button class="icon-btn" data-nav="1" aria-label="Next alert">${li("down")}</button><button class="icon-btn d-close" data-close aria-label="Close">${li("x")}</button></span>
        </div>
        <h2 class="d-title">${rich(a.alarm)}</h2>
        ${a.actions.map((x) => `<p class="d-action">${rich(x.text, { nums: true })}</p>`).join("")}
      </div>`;
    h += d ? chain(a, d) + step1(d) + step2(a, d) + step3(d) + step4(d)
      : `<p class="nodetail">The four steps behind this alert open here the same way. This mockup carries the full working for FOODS_1_045 at WI_1, FOODS_1_218 at CA_4 and FOODS_3_300 at TX_1.</p>`;
    return h + "</div>" + decide(em);
  }

  // ---------- behaviour ----------
  const $ = (s) => document.querySelector(s);
  function drawCharts() {
    const d = D.details[sel];
    if (!d) return;
    const s = $('[data-chart="sales"]');
    if (s && s.clientWidth) s.innerHTML = salesChart(d, Math.floor(s.clientWidth));
    const k = $('[data-chart="stock"]');
    if (k) mountStockChart(k, d);
  }
  // the panel is sticky; its height follows the window so the decision bar is always on screen
  function fit() {
    const el = $("#detail");
    if (!el) return;
    if (narrow()) { el.style.height = ""; return; }
    const top = Math.max(16, el.getBoundingClientRect().top);
    el.style.height = `${Math.max(360, innerHeight - top - 16)}px`;
    edge();
  }
  // while more of the working sits below, the panel's bottom edge fades and the decision bar casts a hairline shadow,
  // so no line is sliced on the bar's edge
  function edge() {
    const sc = $("#dscroll"), dc = $("#decide");
    if (!sc) return;
    const more = sc.scrollTop + sc.clientHeight < sc.scrollHeight - 2;
    sc.classList.toggle("more", more);
    if (dc) dc.classList.toggle("lift", more);
  }
  function spy() {
    const sc = $("#dscroll"), ch = $("#chain");
    if (sc) { sc.addEventListener("scroll", edge, { passive: true }); edge(); }
    if (!sc || !ch) return;
    const cells = [...ch.querySelectorAll(".cell")];
    // each cell jumps to its step (no animated scrolling: nothing moves except quick fades)
    cells.forEach((b) => b.addEventListener("click", () => {
      const t = document.getElementById(b.dataset.go);
      sc.scrollTop = t.offsetTop - ch.offsetHeight + 1;
    }));
    const on = () => {
      ch.classList.toggle("stuck", sc.scrollTop > 0 && ch.offsetTop - sc.scrollTop <= 0);
      const lim = ch.getBoundingClientRect().bottom + 48;
      let k = 0;
      sc.querySelectorAll(".step").forEach((s, i) => { if (s.getBoundingClientRect().top < lim) k = i; });
      if (sc.scrollTop > 0 && sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4) k = cells.length - 1;
      cells.forEach((b, i) => b.classList.toggle("on", i === k));
    };
    sc.addEventListener("scroll", on, { passive: true });
    on();
  }
  // approving acts on the whole email, so it asks once more
  function wireApprove() {
    const b = $("#approve");
    if (!b) return;
    let t;
    b.addEventListener("click", () => {
      if (!b.classList.contains("confirm")) {
        b.classList.add("confirm");
        b.innerHTML = `${li("check", 16, 2.25)}Confirm: approve the email`;
        t = setTimeout(() => { b.classList.remove("confirm"); b.innerHTML = `${li("check", 16, 2.25)}Approve`; }, 4000);
        return;
      }
      clearTimeout(t);
      const box = $("#decide");
      box.classList.add("done");
      box.querySelector(".dc").innerHTML = `<span class="dc-k">${li("check", 14, 2.25)}Approved by you</span><p>It goes to Max now and is sent once he approves.</p>`;
      b.remove();
    });
  }
  function renderList() { $("#alist").innerHTML = listHtml(); }
  function renderDetail() {
    $("#detail").innerHTML = detailHtml(sel);
    fit(); drawCharts(); spy(); wireApprove();
  }
  function select(key) {
    sel = key;
    if (!open.has(byKey[key].status)) { open.add(byKey[key].status); renderList(); }
    document.querySelectorAll(".arow.sel").forEach((x) => x.classList.remove("sel"));
    const r = document.querySelector(`.arow[data-key="${CSS.escape(key)}"]`);
    if (r) r.classList.add("sel");
    if (narrow()) document.body.classList.add("detail-open");
    renderDetail();
  }
  function step(dir) {
    const rows = listOf(byKey[sel].status), i = rows.indexOf(byKey[sel]);
    const nx = rows[Math.max(0, Math.min(rows.length - 1, i + dir))];
    if (!nx) return;
    if (rows.indexOf(nx) >= LIMIT[nx.status]) showAll[nx.status] = true;
    select(keyOf(nx));
    const r = document.querySelector(`.arow[data-key="${CSS.escape(keyOf(nx))}"]`);
    if (r) r.scrollIntoView({ block: "nearest" });
  }

  const { rail, mtop, tabbar, scrim } = shell("home");
  if (listOf(byKey[sel].status).indexOf(byKey[sel]) >= LIMIT[byKey[sel].status]) showAll[byKey[sel].status] = true;
  document.getElementById("app").innerHTML = `${rail}${mtop}
    <main class="main"><div class="page home">
      ${hero()}${runStrip()}
      <section class="split">
        <div class="alist-col"><div class="alist" id="alist"></div>${askHtml()}</div>
        <aside class="detail panel" id="detail" aria-label="Alert details"></aside>
      </section>
    </div></main>${scrim}${tabbar}`;
  renderList();
  renderDetail();

  document.addEventListener("click", (e) => {
    const row = e.target.closest(".arow");
    if (row) return select(row.dataset.key);
    const sec = e.target.closest(".sec");
    if (sec) { const st = sec.parentElement.dataset.sec; open.has(st) ? open.delete(st) : open.add(st); renderList(); fit(); return; }
    const more = e.target.closest("[data-more]");
    if (more) { showAll[more.dataset.more] = true; renderList(); return; }
    const nav = e.target.closest("[data-nav]");
    if (nav) return step(Number(nav.dataset.nav));
    if (e.target.closest("[data-close]")) document.body.classList.remove("detail-open");
  });
  document.addEventListener("keydown", (e) => {
    if (e.target.closest && e.target.closest("input, svg")) return;
    if (e.key === "j" || e.key === "ArrowDown") { e.preventDefault(); step(1); }
    if (e.key === "k" || e.key === "ArrowUp") { e.preventDefault(); step(-1); }
    if (e.key === "Escape") document.body.classList.remove("detail-open");
  });
  addEventListener("scroll", fit, { passive: true });
  let rt;
  addEventListener("resize", () => { fit(); edge(); clearTimeout(rt); rt = setTimeout(drawCharts, 80); });
  if (document.fonts) document.fonts.ready.then(() => { fit(); drawCharts(); edge(); window.__ready = true; });
  else window.__ready = true;
})();
