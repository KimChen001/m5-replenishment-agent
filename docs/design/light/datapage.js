// Data > SKUs: stock health as one segmented bar with the four counts and a small bar per store, then a quiet SKU table.
(function () {
  const { D, fmt, esc, li, shell } = window.RP;
  const items = D.skus.items, stores = D.stores;
  const ORDER = ["CRITICAL", "REORDER", "OK", "OVERSTOCK"];
  const NAME = { CRITICAL: "Will run out", REORDER: "Below safety stock", OK: "Healthy", OVERSTOCK: "Overstocked" };
  const CLS = { CRITICAL: "risk", REORDER: "warn", OK: "ok", OVERSTOCK: "over" };
  const tot = { CRITICAL: 0, REORDER: 0, OK: 0, OVERSTOCK: 0 };
  items.forEach((i) => i.stores.forEach((s) => { tot[s.status] += 1; }));
  const all = ORDER.reduce((a, k) => a + tot[k], 0);

  const bar = (c, label) => `<div class="hbar" role="img" aria-label="${esc(label)}">${ORDER.filter((k) => c[k]).map((k) => `<i class="${CLS[k]}" style="flex:${c[k]}" title="${NAME[k]}: ${c[k]}"></i>`).join("")}</div>`;

  function spark(v) {
    const w = 88, h = 24, max = Math.max(...v), min = Math.min(...v);
    const pts = v.map((x, i) => [(i / (v.length - 1)) * (w - 6) + 3, h - 4 - ((x - min) / Math.max(max - min, 1)) * (h - 8)]);
    const [lx, ly] = pts[pts.length - 1];
    return `<svg width="${w}" height="${h}" aria-hidden="true"><polyline points="${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")}" fill="none" stroke="var(--ink-3)" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="2.5" fill="var(--ink-2)"/></svg>`;
  }
  // ten quiet store dots, grouped by state: colour only for problems, a hollow ring for healthy
  function dots(st) {
    return `<span class="sdots">${["CA", "TX", "WI"].map((g) => `<span class="g">${st.filter((s) => s.store.startsWith(g)).map((s) => `<i class="${CLS[s.status]}" title="${s.store}: ${NAME[s.status]}, ${fmt.n0(s.on_hand)} on hand${s.days != null ? `, ${fmt.days(s.days)} days` : ""}"></i>`).join("")}</span>`).join("")}</span>`;
  }

  const health = `<section class="panel health" aria-label="Stock health">
      <div class="h-top"><h2>Stock health</h2><span class="c3 t14">${all} item-store positions<i class="sep">·</i>stock count of ${fmt.day(D.skus.snapshot)}</span></div>
      ${bar(tot, ORDER.map((k) => `${NAME[k]} ${tot[k]}`).join(", "))}
      <div class="hleg">${ORDER.map((k) => `<div><div class="k"><span class="dot ${CLS[k]}"></span>${NAME[k]}</div><div class="v">${tot[k]}<span>${Math.round((tot[k] / all) * 100)}%</span></div></div>`).join("")}</div>
      <div class="sgrid">${stores.map((s) => {
        const c = { CRITICAL: s.counts.CRITICAL || 0, REORDER: s.counts.REORDER || 0, OK: s.counts.OK || 0, OVERSTOCK: s.counts.OVERSTOCK || 0 };
        // the same words as Home: "will run out" and "below safety stock" together are what needs action
        const need = c.CRITICAL + c.REORDER;
        return `<div class="sg"><div class="top"><span>${s.store}</span><span title="${c.CRITICAL} will run out, ${c.REORDER} below safety stock">${need} need action</span></div>${bar(c, `${s.store}: ${ORDER.map((k) => `${NAME[k]} ${c[k]}`).join(", ")}`)}</div>`;
      }).join("")}</div>
    </section>`;

  const rows = items.map((i) => `<tr>
      <td><span class="code">${i.item_id}</span></td>
      <td class="c2">${esc(i.supplier)}</td>
      <td>${dots(i.stores)}</td>
      <td class="r">${fmt.n0(i.on_hand)}</td>
      <td class="r">${i.sold_per_day == null ? "–" : fmt.n1(i.sold_per_day)}</td>
      <td class="r">${fmt.n1(i.forecast_per_day)}</td>
      <td class="r sp">${spark(i.spark)}</td>
    </tr>`).join("");

  const { rail, mtop, tabbar } = shell("data");
  const tabs = [["SKUs", items.length], ["Stores", stores.length], ["Suppliers", D.suppliers.length], ["Forecast", ""]];
  document.getElementById("app").innerHTML = `${rail}${mtop}
    <main class="main"><div class="page data">
      <header class="dhead"><h1>Data</h1><p>What the agent plans with, from your file: sales, prices, the forecast, stock and suppliers.</p></header>
      <div class="tabs" role="tablist">${tabs.map(([l, n], x) => `<button class="tab${x === 0 ? " on" : ""}" role="tab" aria-selected="${x === 0}">${l}${n !== "" ? `<span class="n">${n}</span>` : ""}</button>`).join("")}</div>
      ${health}
      <div class="trow">
        <span class="c3 t14">${items.length} SKUs, totals across all stores<i class="sep">·</i>sales up to the stock count</span>
        <div class="filters"><label class="search">${li("search", 14)}<input placeholder="Search SKUs or suppliers" aria-label="Search SKUs or suppliers"></label><button class="btn btn-secondary btn-sm">All ${stores.length} stores${li("down", 14)}</button></div>
      </div>
      <div class="tscroll"><table class="dtable">
        <thead><tr><th>SKU</th><th>Supplier</th><th><span class="sdh"><span style="width:56px">CA</span><span style="width:40px">TX</span><span style="width:40px">WI</span></span></th><th class="r">On hand</th><th class="r">Sold a day</th><th class="r">Forecast a day</th><th class="r">12 weeks</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </div></main>${tabbar}`;
  window.__ready = true;
})();
