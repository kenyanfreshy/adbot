/* AdBot phone app */
(() => {
  "use strict";
  const APPS = ["Rapid Nursing Review", "CCRN Adult", "NurseBound"];
  const SHORT = {"Rapid Nursing Review": "RNR", "CCRN Adult": "CCRN", "NurseBound": "NurseBound", "VitalSync Health Tracker": "VitalSync", "Unassigned": "Other"};
  const COLOR = {"Rapid Nursing Review": "var(--rnr)", "CCRN Adult": "var(--ccrn)", "NurseBound": "var(--nb)", "Unassigned": "var(--ink-4)"};
  const HEX = {"Rapid Nursing Review": "#ff6a2b", "CCRN Adult": "#2dd4bf", "NurseBound": "#8b5cf6", "VitalSync Health Tracker": "#FACC15", "Unassigned": "#5f5770"};
  const TITLES = {ads: "Ads", revenue: "Revenue", keywords: "Keywords", studio: "Studio", rules: "Bot rules", trading: "Trading", log: "Bot log"};

  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const money = (n, d = 2) => n == null || !isFinite(n) ? "—" : (n < 0 ? "-" : "") + "$" + Math.abs(+n).toLocaleString("en-US", {minimumFractionDigits: d, maximumFractionDigits: d});
  const smoney = n => n == null || !isFinite(n) ? "—" : (n > 0 ? "+" : "") + money(n);
  const num = n => n == null || !isFinite(n) ? "—" : Math.round(+n).toLocaleString("en-US");
  const pct = (n, d = 1) => n == null || !isFinite(n) ? "—" : (n * 100).toFixed(d) + "%";
  const store = {get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
                 set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }};
  const S = Object.assign({tab: "ads", app: "all", channel: "all", days: 14, kwFilter: "all", q: ""}, store.get("adbot-ui", {}));
  const save = () => store.set("adbot-ui", {tab: S.tab, app: S.app, channel: S.channel, days: S.days, kwFilter: S.kwFilter, tTf: S.tTf, tOsc: S.tOsc, tCustom: S.tCustom || []});

  function toast(msg) { const t = $("toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("on"), 3000); }

  async function api(path, opts = {}) {
    // X-AdBot-Request: a custom header a cross-site page can't send without CORS permission (CSRF defence)
    const r = await fetch(path, {credentials: "same-origin", headers: {"Content-Type": "application/json", "X-AdBot-Request": "1"}, ...opts});
    let body = null; try { body = await r.json(); } catch (e) {}
    if (r.status === 401 && body && body.error === "signin") { showLogin(); throw new Error("signin"); }
    if (!r.ok) throw new Error((body && body.error) || `Server error ${r.status}`);
    return body;
  }
  const qs = () => `days=${S.days}&app=${encodeURIComponent(S.app)}&channel=${encodeURIComponent(S.channel)}`;

  /* ---------- login ---------- */
  function showLogin() { $("boot").hidden = true; $("app").hidden = true; $("login").hidden = false; setTimeout(() => $("pw").focus(), 50); }
  $("loginForm").addEventListener("submit", async e => {
    e.preventDefault(); const btn = $("loginBtn"); btn.disabled = true; $("loginErr").textContent = "";
    try { await api("/api/login", {method: "POST", body: JSON.stringify({password: $("pw").value})}); $("pw").value = ""; start(); }
    catch (err) { if (err.message !== "signin") $("loginErr").textContent = err.message; }
    finally { btn.disabled = false; }
  });

  /* ---------- shell ---------- */
  let ME = {dry_run: true};
  async function start() {
    try { ME = await api("/api/me"); } catch (e) { if (e.message !== "signin") { $("boot").hidden = true; showLogin(); $("loginErr").textContent = e.message; } return; }
    $("boot").hidden = true; $("login").hidden = true; $("app").hidden = false;
    setModePill();
    applyTradingVisibility();
    renderChips(); $("channel").value = S.channel; $("days").value = String(S.days);
    go(S.tab);
  }
  function setModePill() {
    const stopped = ME.automation_stopped, live = !ME.dry_run;
    $("modePill").className = "pill " + (stopped ? "stop" : live ? "live" : "dry");
    $("modePill").textContent = stopped ? "STOPPED" : live ? "LIVE" : "DRY RUN";
    $("modePill").title = stopped ? "Automation is stopped" : live ? "Approved changes are sent to the platforms" : "Every change is simulated; nothing is sent to the ad platforms";
  }
  // the Trading tab appears whenever a trading bot (live or demo) reports in
  function applyTradingVisibility() {
    const visible = !!ME.trading_live || !!ME.trading_demo;
    const btn = document.querySelector('.tabs button[data-tab="trading"]');
    if (btn) btn.hidden = !visible;
    document.querySelector(".tabs").style.setProperty("--tabcount", visible ? 7 : 6);
    if (!visible && S.tab === "trading") S.tab = "ads";
  }
  function renderChips() {
    if (S.app === "books" && S.tab !== "ads") S.app = "all";          // Books is an Ads-tab view only
    const books = S.tab === "ads" ? [["books", "📚 Books"]] : [];
    $("appChips").innerHTML = [["all", "All apps"], ...APPS.map(a => [a, SHORT[a]]), ...books].map(([v, l]) =>
      `<button class="chip${v === "books" ? " chip-books" : ""}" data-v="${esc(v)}" aria-pressed="${S.app === v}">${v !== "all" && v !== "books" ? `<i style="background:${COLOR[v]}"></i>` : ""}${esc(l)}</button>`).join("");
    if ($("channel")) $("channel").hidden = S.app === "books";
    $("appChips").querySelectorAll("button").forEach(b => b.onclick = () => { S.app = b.dataset.v; save(); renderChips(); load(); });
  }
  $("channel").onchange = () => { S.channel = $("channel").value; save(); load(); };
  $("days").onchange = () => { S.days = +$("days").value; save(); load(); };
  document.querySelectorAll(".tabs button").forEach(b => b.onclick = () => go(b.dataset.tab));
  $("refresh").onclick = () => load(true);

  let tradingTimer = null;
  function go(tab) {
    S.tab = TITLES[tab] ? tab : "ads"; save(); document.body.dataset.tab = S.tab;
    document.querySelectorAll(".tabs button").forEach(b => { if (b.dataset.tab === S.tab) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
    $("title").textContent = TITLES[S.tab];
    $("filters").hidden = !(S.tab === "ads" || S.tab === "keywords");
    renderChips();
    ($("app") || window).scrollTo({top: 0});   // the app frame is the scroller (keeps the edge scroll bar hidden)
    clearInterval(tradingTimer);
    if (S.tab === "trading") tradingTimer = setInterval(() => { if (document.visibilityState === "visible") load(false, true); }, 60000);
    load();
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && !$("app").hidden) load(false, true); });

  let seq = 0;
  async function load(manual, quiet) {
    const my = ++seq; const v = $("view");
    if (!quiet) v.innerHTML = `<div class="skel"></div><div class="skel" style="margin-top:10px"></div><div class="skel" style="margin-top:10px;height:200px"></div>`;
    if (manual) $("refresh").classList.add("spin");
    try {
      const fn = {ads: viewAds, revenue: viewRevenue, keywords: viewKeywords, studio: viewStudio, rules: viewRules, trading: viewTrading, log: viewLog}[S.tab];
      await fn(my);
    } catch (e) {
      if (e.message !== "signin" && my === seq) v.innerHTML = `<div class="banner bad"><b>Couldn't load.</b> ${esc(e.message)}</div>`;
    } finally { $("refresh").classList.remove("spin"); }
  }

  /* ---------- shared bits ---------- */
  function delta(cur, prev, invert) {
    if (cur == null || prev == null || !isFinite(cur) || !isFinite(prev) || prev === 0) return "";
    const v = (cur - prev) / Math.abs(prev) * 100; const good = invert ? v < 0 : v > 0;
    return `<span class="delta ${Math.abs(v) < .05 ? "flat" : good ? "" : "down"}">${v > 0 ? "▲" : "▼"} ${Math.abs(v).toFixed(Math.abs(v) >= 100 ? 0 : 1)}%</span>`;
  }
  const compact = v => Math.abs(v) >= 1e4 ? (v / 1e3).toFixed(Math.abs(v) >= 1e5 ? 0 : 1) + "K" : Math.abs(v) >= 10 ? Math.round(v).toLocaleString("en-US") : (+v).toFixed(v % 1 ? 1 : 0);
  let chartSeq = 0;
  function lineChart(series, keys, colors, rightKey, opts = {}) {
    const wide = window.innerWidth >= 1024, W = wide ? 900 : 340, H = wide ? 280 : 190, pl = 44, pr = rightKey ? 40 : 8, pt = 10, pb = 22, n = series.length;
    if (!n || !series.some(s => keys.some(k => s[k]))) return `<div class="empty">Nothing to chart yet.</div>`;
    const left = keys.filter(k => k !== rightKey);
    const vals = series.flatMap(s => left.map(k => +s[k] || 0));
    let lo = opts.fit ? Math.min(...vals) : 0, hi = Math.max(1, ...vals);
    if (opts.fit) { const padv = (hi - lo) * .15 || Math.abs(hi) * .01 || 1; lo -= padv; hi += padv; }
    const mL = hi;
    const mR = rightKey ? Math.max(1, ...series.map(s => +s[rightKey] || 0)) : 1;
    const x = i => pl + (n < 2 ? 0 : i / (n - 1)) * (W - pl - pr);
    const y = (v, m) => m === mL ? pt + (H - pt - pb) * (1 - (v - lo) / (hi - lo)) : pt + (H - pt - pb) * (1 - v / m);
    let g = "";
    for (let k = 0; k <= 3; k++) { const yy = pt + (H - pt - pb) * k / 3; g += `<line x1="${pl}" x2="${W - pr}" y1="${yy}" y2="${yy}" stroke="rgba(0,194,255,.09)" stroke-dasharray="2 4"/><text class="axis" x="${pl - 5}" y="${yy + 3.5}" text-anchor="end">${(opts.money ? "$" : "") + compact(hi - (hi - lo) * k / 3)}</text>${rightKey ? `<text class="axis" x="${W - pr + 5}" y="${yy + 3.5}">${money(mR * (1 - k / 3), 0)}</text>` : ""}`; }
    const every = Math.ceil(n / 5); let xl = "";
    for (let i = 0; i < n; i += every) { const d = String(series[i].date || series[i].ts || ""); xl += `<text class="axis" x="${x(i)}" y="${H - 6}" text-anchor="middle">${+d.slice(5, 7)}/${+d.slice(8, 10)}</text>`; }
    const path = k => series.map((s, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(+s[k] || 0, k === rightKey ? mR : mL).toFixed(1)}`).join(" ");
    const id = "c" + (++chartSeq), base = (H - pb).toFixed(1);
    const defs = `<defs><filter id="${id}g" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>${keys.map((k, i) =>
      `<linearGradient id="${id}a${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${colors[i]}" stop-opacity=".28"/><stop offset="1" stop-color="${colors[i]}" stop-opacity="0"/></linearGradient>`).join("")}</defs>`;
    const area = (k, i) => k === rightKey || i > 0 ? "" : `<path d="${path(k)} L${x(n - 1).toFixed(1)},${base} L${x(0).toFixed(1)},${base} Z" fill="url(#${id}a${i})"/>`;
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Chart">${defs}${g}${xl}${keys.map(area).join("")}${keys.map((k, i) => `<path d="${path(k)}" fill="none" stroke="${colors[i]}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" ${k === rightKey ? 'stroke-dasharray="5 4"' : `filter="url(#${id}g)"`} vector-effect="non-scaling-stroke"/>`).join("")}</svg>`;
  }
  function donut(parts) {
    const tot = parts.reduce((s, p) => s + p.v, 0) || 1; let a0 = -Math.PI / 2; const R = 50, r = 34, c = 55;
    const arcs = parts.map(p => { const a1 = a0 + p.v / tot * Math.PI * 2 - .03; const P = (a, rad) => [c + rad * Math.cos(a), c + rad * Math.sin(a)]; const lg = a1 - a0 > Math.PI ? 1 : 0;
      const [x0, y0] = P(a0, R), [x1, y1] = P(a1, R), [x2, y2] = P(a1, r), [x3, y3] = P(a0, r); const d = `M${x0},${y0}A${R},${R} 0 ${lg} 1 ${x1},${y1}L${x2},${y2}A${r},${r} 0 ${lg} 0 ${x3},${y3}Z`; a0 = a1 + .03; return `<path d="${d}" fill="${p.c}"/>`; }).join("");
    return `<svg viewBox="0 0 110 110" aria-hidden="true">${arcs}</svg>`;
  }
  const flag = a2 => /^[A-Z]{2}$/.test(a2) ? String.fromCodePoint(...[...a2].map(ch => 0x1F1E6 + ch.charCodeAt(0) - 65)) : "";
  let regionName = c => c; try { const dn = new Intl.DisplayNames(["en"], {type: "region"}); regionName = c => { try { return dn.of(c) || c; } catch (e) { return c; } }; } catch (e) {}

  /* ---------- Ads: control overview, action needed, decision queue, pacing, performance ---------- */
  const SEV = {critical: "bad", warning: "warn", info: "info"};
  const PSTAT = {proposed: ["info", "Proposed"], blocked: ["nil", "Blocked"], approved: ["warn", "Approved · waiting to run"], executing: ["warn", "Running"],
                 uncertain: ["bad", "Unconfirmed"], applied: ["ok", "Applied (live)"], simulated: ["sim", "Simulated (dry run)"], failed: ["bad", "Failed"],
                 rejected: ["nil", "Rejected"], superseded: ["nil", "Replaced"], expired: ["nil", "Expired"], already_done: ["ok", "Already done"]};
  const ACT = {pause_keyword: "Pause keyword", pause_ad_set: "Pause ad set", pause_campaign: "Pause campaign", set_budget: "Set daily budget"};
  const KIND = {optimization: "Optimization", safeguard: "Spend safeguard", emergency: "Emergency", manual: "Your override"};
  const pchip = st => { const [c, l] = PSTAT[st] || ["nil", st]; return `<span class="schip ${c}">${esc(l)}</span>`; };
  const ts = t => t ? when(t) : "never";
  const mval = v => v == null || v === "" ? "—" : esc(String(v));

  function qCard(p, mode) {
    const m = p.metrics || {}, bl = Array.isArray(p.blockers) ? p.blockers : [];
    const ev = [["Window", p.window_start ? `${p.window_start} → ${p.window_end} (mature days only)` : null],
      [m.click_label ? m.click_label[0].toUpperCase() + m.click_label.slice(1) : "Clicks", m.taps != null ? num(m.taps) : null],
      [m.conversion_label ? m.conversion_label[0].toUpperCase() + m.conversion_label.slice(1) : "Conversions", m.conversions != null ? num(m.conversions) : null],
      ["Spend", m.spend != null ? money(m.spend) + (m.currency ? " " + m.currency : "") : null],
      ["Revenue", m.revenue_known === false ? "Not reported by the platform" : m.revenue != null ? money(m.revenue) + " (platform-attributed)" : null],
      ["Cost per click", m.cpt != null ? money(m.cpt) : null], ["Recent spend", m.spend_7d != null ? money(m.spend_7d) + " in 7 days" : null],
      ["Pacing allowance", m.allowance != null ? money(m.allowance) + "/day" : null],
      ["Data", p.freshness], ["Evidence", p.sufficiency], ["Rule", p.rule_id ? `${p.rule_id} · v${p.rule_version}` : null],
      ["Expected effect", p.expected_effect], ["Next eligible", p.next_eligible_at ? when(p.next_eligible_at) : null],
      ["Decided", p.decided_by ? `${p.decided_by} · ${when(p.decided_at)}` : null], ["Outcome", p.outcome && !String(p.outcome).startsWith("claim:") ? p.outcome : null]].filter(x => x[1] != null && x[1] !== "");
    const change = p.action === "set_budget" ? `${money(+p.current_value)} → ${money(+p.proposed_value)} /day` : "";
    return `<div class="qcard ${p.kind}" data-pid="${esc(p.proposal_id)}">
      <div class="qtop"><div class="qmain"><div class="qname">${esc(ACT[p.action] || p.action)}: ${esc(p.entity_name || p.entity_key)}</div>
        <div class="qsub"><span class="dot" style="background:${COLOR[p.app] || "#666"}"></span>${esc(SHORT[p.app] || p.app || "—")} · ${esc(p.channel)} · ${esc(KIND[p.kind] || p.kind)}${change ? " · " + change : ""}</div></div>${pchip(p.status)}</div>
      <div class="qreason">${esc(p.reason || "")}</div>
      ${bl.length ? `<ul class="qblock">${bl.map(b => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}
      <details class="qev"><summary>Evidence and details</summary><dl>${ev.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl></details>
      ${(p.status === "proposed" || (p.status === "blocked" && p.reapproval_required && bl.every(b => String(b).startsWith("Needs a new approval")))) && mode === "approval" ? `<div class="qbtns"><button class="btn" data-dec="0">Reject</button><button class="btn primary" data-dec="1" data-hash="${esc(p.proposal_hash || "")}">${p.status === "blocked" ? "Approve again" : "Approve"}</button></div>` : ""}
      ${p.status === "approved" && p.approval_expires_at ? `<div class="qnote">Approved; expires ${when(p.approval_expires_at)} if not carried out. The scheduled job (next run ${when(C.next_run)}) re-checks everything before sending.</div>` : ""}
      ${p.status === "proposed" && mode !== "approval" ? `<div class="qnote">${mode === "bounded_auto" ? "Not in your list of automatic actions; switch to Approval mode to approve it." : "Recommend mode: nothing is applied. Switch to Approval mode to approve changes."}</div>` : ""}
    </div>`;
  }

  function booksBody(b, days) {
    const t = b.totals, bud = b.budget;
    if (b.status !== "on") return `<div class="banner ${b.status === "error" ? "bad" : "warn"}">${esc(b.setup || "Amazon Ads isn't connected yet.")}</div>`;
    const tiles = `<div class="kpis">
        <div class="kpi"><div class="k">Spend</div><div class="v">${t ? money(t.spend) : "—"}</div><div class="d">${t ? num(t.clicks) + " clicks" : "no data yet"}</div></div>
        <div class="kpi"><div class="k">Sales</div><div class="v">${t ? money(t.sales) : "—"}</div><div class="d">${t ? num(t.orders) + " orders" : "&nbsp;"}</div></div>
        <div class="kpi"><div class="k">ACoS</div><div class="v">${t && t.acos != null ? pct(t.acos, 0) : "—"}</div><div class="d">spend ÷ sales</div></div>
        <div class="kpi"><div class="k">Month vs budget</div><div class="v">${bud ? money(bud.mtd) : "—"}</div><div class="d">${bud ? `of ${money(bud.budget)} · ${bud.used_pct}%` : "set AMAZON_ADS_MONTHLY_BUDGET"}</div></div></div>`;
    const cards = (b.campaigns || []).map(c => bkCard(c.campaign || "?", SHORT[c.app] || c.app || "Book", COLOR[c.app],
        [["Spend", money(c.spend)], ["Clicks", num(c.clicks)], ["Orders", num(c.orders)], ["Sales", money(c.sales)], ["ACoS", c.acos != null ? pct(c.acos, 0) : "—"]])).join("");
    return tiles + (cards ? `<div class="bk-sec">Campaigns <small>${(b.campaigns || []).length} · last ${days} days</small></div><div class="bk-list">${cards}</div>`
      : `<div class="bk-note">Connected. Amazon prepares reports a few hours after AdBot asks, and new campaigns need a day or two of data.</div>`)
      + `<div class="bk-note"><b>Sales</b> are what readers paid, not your royalty. Book spend is kept out of the app totals and budgets.${b.data_through ? ` <span>Data through ${esc(b.data_through)}</span>` : ""}</div>`;
  }

  // one boxed card per campaign / search term: name + tag on top, a row of labelled stat boxes below
  function bkCard(name, tag, hue, stats) {
    return `<div class="bk-card" style="--hue:${hue || "#F0A04B"}"><div class="bk-top"><span class="dot"></span><b class="bk-name">${esc(name)}</b>${tag ? `<span class="bk-tag">${esc(tag)}</span>` : ""}</div>
      <div class="bk-stats" style="--n:${stats.length}">${stats.map(([k, v]) => `<div class="bk-stat"><span>${k}</span><b>${v}</b></div>`).join("")}</div></div>`;
  }

  async function viewBooks(my) {
    const b = await api(`/api/books?days=${S.days}&app=all`); if (my !== seq) return;
    const sec = (id, title, n, body, def) => `<details class="fold" id="${id}" ${store.get("adbot-bk-" + id, def) ? "open" : ""}><summary class="h">${title} <small>${n}</small><i class="chev" aria-hidden="true"></i></summary>${body}</details>`;
    const st = b.status === "on" ? (b.campaigns && b.campaigns.length ? `<span class="schip ok">CONNECTED</span>` : `<span class="schip info">WAITING FOR REPORTS</span>`)
      : b.status === "error" ? `<span class="schip bad">NOT CONNECTING</span>` : `<span class="schip warn">OFF</span>`;
    const waiting = (b.fetch && b.fetch.waiting) || [];
    const terms = (b.terms || []).map(t => bkCard(t.term, t.campaign || "", null,
        [["Clicks", num(t.clicks)], ["Spend", money(t.spend)], ["Orders", num(t.orders)], ["ACoS", t.acos != null ? pct(t.acos, 0) : "—"]])).join("");
    const list = (o, tone) => Object.entries(o || {}).map(([c, ts]) => `<div class="st-h">${esc(c)}</div><p class="st-p">${ts.map(t => `<em class="sx-term ${tone}">${esc(t)}</em>`).join(" ")}</p>`).join("");
    const nAdd = Object.values(b.harvest || {}).reduce((s, v) => s + v.length, 0), nNeg = Object.values(b.negatives || {}).reduce((s, v) => s + v.length, 0);
    $("view").innerHTML = `
      <div class="card bk-head"><div class="lrow" style="padding:0">📚 Amazon Ads · Sponsored Products ${st}</div>
        <div class="sub" style="margin-top:6px">Read-only: AdBot downloads Amazon's reports and suggests changes; you make them in Amazon Ads. Book spend is kept out of the app ads and budgets.${b.data_through ? ` Data through ${esc(b.data_through)}.` : ""}${waiting.length ? ` Amazon is preparing ${waiting.length} report(s).` : ""}</div></div>
      ${booksBody(b, b.days)}
      ${sec("bkTerms", "Search terms", `${(b.terms || []).length} · last ${b.days} days`, terms ? `<div class="bk-list">${terms}</div>` : `<div class="bk-note">Search terms appear once Amazon's reports include clicks.</div>`, true)}
      ${sec("bkIdeas", "Suggested changes", `${nAdd} to add · ${nNeg} to exclude`, (nAdd || nNeg) ? `${nAdd ? `<div class="st-h">➕ Add as exact keywords (sold a book)</div>${list(b.harvest, "good")}` : ""}${nNeg ? `<div class="st-h">⛔ Add as negatives (many clicks, no sale)</div>${list(b.negatives, "bad")}` : ""}<p class="sx-check-note">The weekly books draft in Studio has a step-by-step checklist with copy buttons.</p>` : `<p class="sx-check-note">Nothing yet. Terms that sell or waste clicks show up here after a week or two of data.</p>`, true)}`;
    document.querySelectorAll("#view details.fold").forEach(f => f.addEventListener("toggle", () => store.set("adbot-bk-" + f.id, f.open)));
  }

  async function viewAds(my) {
    if (S.app === "books") return viewBooks(my);
    const [d, C] = await Promise.all([api("/api/ads?" + qs()), api("/api/control?" + qs())]); if (my !== seq) return;
    ME.mode = C.mode; setModePill();
    const T = d.kpis, P = d.prev;
    const k = (label, v, foot, cls) => `<div class="kpi ${cls || ""}"><div class="k">${label}</div><div class="v">${v}</div><div class="d">${foot || "&nbsp;"}</div></div>`;
    const cur1 = T.currencies && T.currencies.length === 1 ? " " + T.currencies[0] : "";
    const usable = C.sources.filter(s => ["imported_activity", "imported_zero"].includes(s.state)).length;
    const connected = C.sources.filter(s => !["not_configured", "unsupported"].includes(s.state)).length;
    const sm = C.store_money || {};
    // Google's proceeds come only from its monthly earnings report, so a sale can be known before its proceeds are
    const est = (sm.estimated || []).filter(e => e.proceeds != null).concat((sm.finalized || []).filter(e => e.platform === "google_play"));
    const proceeds = est.length ? est.map(e => `${e.proceeds ?? "—"} ${e.currency}`).join(" · ") : null;
    const tot = (C.pacing && C.pacing.total) || null;
    const queueOpen = C.queue.filter(p => ["proposed", "approved", "uncertain", "executing"].includes(p.status));
    const pace = C.pacing || {apps: {}};
    const reb = C.rebalance || {};
    // ---- premium "Ad Command" layout: the Revenue tab's deck styles (.rev), every section foldable ----
    const opened = store.get("adbot-ads-open", {});
    const fold = (id, title, sub, body, def, brief) => `<details class="fold hx-fold" id="${id}" data-fold="${id}" ${(opened[id] ?? def) ? "open" : ""}>
        <summary class="hx-h"><span>${title}</span><small>${sub}</small><i class="chev" aria-hidden="true"></i>${brief ? `<div class="rc-brief">${brief}</div>` : ""}</summary>${body}</details>`;
    const idr = (label, val, cls) => `<div class="idr"><span>${label}</span><b class="${cls || ""}">${val}</b></div>`;
    const has = d.has_data;
    const spark = (key, hue) => {
      const vals = (d.series || []).map(x => +x[key] || 0), mx = Math.max(...vals, 0);
      if (!has || !(mx > 0)) return `<svg class="hx-spark" viewBox="0 0 120 26" preserveAspectRatio="none" aria-hidden="true"><path d="M0 20H120" stroke-dasharray="3 4"/></svg>`;
      const pts = vals.map((v, i) => `${(120 * i / Math.max(1, vals.length - 1)).toFixed(1)},${(23 - 20 * v / mx).toFixed(1)}`);
      return `<svg class="hx-spark" viewBox="0 0 120 26" preserveAspectRatio="none" aria-hidden="true"><path d="M${pts.join("L")}" style="stroke:${hue};stroke-opacity:.9"/></svg>`;
    };
    const tile = (k, hue, val, sub, key) => `<div class="hx-tile ${val == null ? "" : "live"}" style="--hue:${hue}"><div class="hx-k">${k}</div>
        <div class="hx-v">${val == null ? "UNAVAILABLE" : val}</div>${spark(key, hue)}<div class="hx-d">${sub}</div><i class="scan"></i></div>`;
    const anyImported = C.sources.some(s => ["imported_activity", "imported_zero"].includes(s.state));
    const ringSources = C.sources.map(s => ({...s, name: s.source, shared: {state: s.state}}));
    const modeLabel = (C.modes.find(m => m.id === C.mode) || {}).label || C.mode;
    const blocked = C.queue.filter(p => p.status === "blocked").length;
    const revenueVal = T.revenue != null ? money(T.revenue) : null;
    // spend mix by app (from the app x channel rows)
    const byApp = {}; d.by_app.forEach(b => { byApp[b.app] = (byApp[b.app] || 0) + (+b.spend || 0); });
    const mixTotal = Object.values(byApp).reduce((t, v) => t + v, 0);
    const mixApps = Object.keys(byApp).sort((x, y) => byApp[y] - byApp[x]);
    const mix = mixTotal > 0 ? `<div class="mix"><div class="mix-bar" role="img" aria-label="Spend by app">${mixApps.map(a => `<i style="flex-grow:${byApp[a]};background:${COLOR[a] || "var(--ink-4)"}" title="${esc(SHORT[a] || a)} ${money(byApp[a])}"></i>`).join("")}</div>
        <div class="mix-leg">${mixApps.map(a => `<span><i style="background:${COLOR[a] || "var(--ink-4)"}"></i>${esc(SHORT[a] || a)} <b>${money(byApp[a])}</b> <em>${pct(byApp[a] / mixTotal, 0)}</em></span>`).join("")}</div></div>` : "";
    const empty = t => `<div class="xt-empty">${t}</div>`;
    const noAdsWhy = C.sources.every(s => ["not_configured", "unsupported"].includes(s.state)) ? "No ad channel has credentials on the adbot-hourly job yet." : "See Data sources for each channel's state.";

    document.getElementById("view").innerHTML = `<div class="rev ads">
      <section class="hero">
        <div class="hero-txt">
          <div class="eyebrow"><span class="pulse ${anyImported && !C.automation_stopped ? "on" : ""}"></span>AD COMMAND</div>
          <h2>${C.automation_stopped ? "Automation stopped" : C.dry_run ? "Dry run: nothing is sent" : "Live: approved changes are sent"}</h2>
          <p>${esc(modeLabel)}.</p>
          <div class="hero-meta"><span>LAST DECISION <b>${C.last_cycle ? when(C.last_cycle.at) : "NOT YET"}</b></span><span>NEXT RUN <b>${when(C.next_run)}</b></span></div>
        </div>
        ${readinessRing(ringSources)}
      </section>
      <section class="ctl ad-ctl">
        <div class="ctl-row">
          <div class="ctl-mode"><span class="ctl-k">Automation</span>
            <select id="modeSel" aria-label="Operating mode">${C.modes.map(m => `<option value="${m.id}" ${m.id === C.mode ? "selected" : ""}>${esc(m.label.split(":")[0])}</option>`).join("")}</select>
            <span class="schip ${C.dry_run ? "sim" : "bad"}">${C.dry_run ? "Dry run" : "Live"}</span></div>
          ${C.automation_stopped ? `<button class="btn" id="resumeBtn">Resume automation</button>` : `<button class="btn danger" id="stopBtn">Stop automation</button>`}
        </div>
        ${C.automation_stopped ? `<div class="banner bad"><b>Automation is stopped</b> · requested ${when(C.automation_stopped.requested_at || C.automation_stopped.since)} · ${C.automation_stopped.persisted_at ? "saved" : "NOT confirmed saved"} · ${C.automation_stopped.acknowledged_at ? "seen by the scheduled job " + when(C.automation_stopped.acknowledged_at) : "not yet seen by the scheduled job (next run " + when(C.next_run) + ")"}. No advertising change is sent while stopped. <b>Your ads are still running</b>; use Emergency pause to stop them.</div>` : ""}
        ${C.emergency ? (() => { const E = C.emergency_status || {}; return `<div class="banner bad"><b>Emergency pause requested</b> ${when(C.emergency.requested_at || C.emergency.since)} for ${E.campaigns ?? C.emergency.count} campaign${(E.campaigns ?? C.emergency.count) === 1 ? "" : "s"} · ${E.acknowledged_at ? "seen by the scheduled job " + when(E.acknowledged_at) : "waiting for the scheduled job (next run " + when(C.next_run) + "); nothing has been sent yet"}${C.dry_run ? " · <b>DRY RUN: no pause will be sent</b>" : ""}.<br>Sent ${E.remote_requests_sent || 0} · verified paused ${E.verified || 0} · already paused ${E.already_paused || 0} · failed ${E.failed || 0} · unconfirmed ${(E.uncertain || 0) + (E.accepted_unconfirmed || 0)} · simulated ${E.simulated_dry_run || 0} · waiting ${E.waiting || 0}. Nothing is resumed automatically. <button class="btn sm" id="emClear">Clear latch</button></div>`; })() : ""}
      </section>

      <div class="hx-grid">
        ${tile("SPEND", "#FFB020", has ? money(T.spend) : null, has ? `last ${d.days} days${T.mixed_currency ? " · mixed currencies" : cur1}` : "no ad data imported", "spend")}
        ${tile("INSTALLS", "#00E5A3", has ? num(T.installs) : null, has ? (T.conversions_other ? num(T.conversions_other) + " Google conversions" : "reported by platforms") : "no ad data imported", "installs")}
        ${tile("COST / INSTALL", "#00C2FF", has && T.cpi != null ? money(T.cpi) : null, has ? "avg cost per tap " + money(T.cpt) : "needs installs and spend", "taps")}
        ${tile("ATTRIBUTED REVENUE", "#E024C3", revenueVal, T.roas != null ? T.roas.toFixed(2) + "× ROAS" : proceeds ? "store proceeds " + esc(proceeds) : "platforms report none", "spend")}
      </div>

      ${C.action_needed.length ? fold("adNeed", "ACTION NEEDED", `${C.action_needed.length}`,
        `<div class="card list need">${C.action_needed.map(n => `<div class="item sev-${SEV[n.severity]}"><div class="main"><div class="name">${esc(n.title)}</div>${n.text ? `<div class="meta">${esc(n.text)}</div>` : ""}</div></div>`).join("")}</div>`, true,
        idr("Top item", esc(C.action_needed[0].title), "warn") + (C.action_needed.length > 1 ? `<div class="idnote">+ ${C.action_needed.length - 1} more</div>` : "")) : ""}

      ${fold("adQueue", "DECISION QUEUE", `${C.queue.length} open`,
        (C.queue.length ? C.queue.map(p => qCard(p, C.mode)).join("") : `<div class="empty">${C.mode === "observe" ? "Observe mode: AdBot collects and displays data but makes no proposals." : anyImported ? "No open proposals. Rules found nothing to change in the mature data." : "No proposals: no ad data has been imported yet."}</div>`)
        + (C.recent.length ? `<details class="fold" id="recentFold"><summary class="h">Recent outcomes <small>${C.recent.length}</small><i class="chev" aria-hidden="true"></i></summary>${C.recent.map(p => qCard(p, C.mode)).join("")}</details>` : ""), true,
        idr("Waiting", num(queueOpen.length)) + idr("Blocked", num(blocked), blocked ? "warn" : "") + idr("Mode", esc(modeLabel.split(":")[0]).toUpperCase()))}

      ${fold("adPerf", "PERFORMANCE", `last ${d.days} days`,
        `<div class="race perf">${has ? `<div class="legend"><span><i style="background:#00C2FF"></i>Taps</span><span><i style="background:#00E5A3"></i>Installs</span><span><i style="background:#FFB020"></i>Spend (right)</span></div>
          <div class="chart">${lineChart(d.series, ["taps", "installs", "spend"], ["#00C2FF", "#00E5A3", "#FFB020"], "spend")}</div>` : empty(`No ad performance imported yet. ${noAdsWhy}`)}
          <div class="pstats">
            <div><small>Taps / clicks</small><b>${has ? num(T.taps) : "—"}</b><em>${has ? delta(T.taps, P.taps) : ""}</em></div>
            <div><small>Avg cost per tap</small><b>${has ? money(T.cpt) : "—"}</b><em>${has ? delta(T.cpt, P.cpt, true) : ""}</em></div>
            <div><small>ACoS</small><b>${T.acos == null ? "—" : pct(T.acos)}</b><em>${T.acos == null ? "needs reported revenue" : "over spend with revenue"}</em></div>
            <div><small>Prior period spend</small><b>${has ? money(P.spend) : "—"}</b><em>${has ? delta(T.spend, P.spend, true) : ""}</em></div>
          </div></div>`, true,
        has ? idr("Spend", money(T.spend)) + idr("Installs", num(T.installs)) + idr("Cost per tap", money(T.cpt)) : idr("Status", "NO AD DATA YET", "nil"))}

      ${fold("adMix", "SPEND BY APP &amp; CHANNEL", `${d.by_app.length} row${d.by_app.length === 1 ? "" : "s"}`,
        d.by_app.length ? `${mix}<div class="xt-wrap"><table class="xt"><thead><tr><th scope="col">App · channel</th><th scope="col" class="n">Spend</th><th scope="col" class="n">Clicks</th><th scope="col" class="n">Installs</th><th scope="col" class="n">CPT</th><th scope="col" class="n">ACoS</th></tr></thead>
          <tbody>${d.by_app.map(b => `<tr><th scope="row"><span class="dot" style="background:${COLOR[b.app] || "#666"}"></span>${esc(SHORT[b.app] || b.app)}<small>${esc(b.channel)}</small></th>
            <td class="n">${money(b.spend)}</td><td class="n">${num(b.taps)}</td><td class="n">${b.channel === "Google Ads" ? num(b.conversions_other) + "<small>conv.</small>" : num(b.installs)}</td>
            <td class="n">${money(b.cpt)}</td><td class="n">${b.revenue == null ? `<span class="muted">n/a</span>` : b.acos == null ? "—" : pct(b.acos, 0)}</td></tr>`).join("")}</tbody>
          <tfoot><tr><th scope="row">Total</th><td class="n">${money(T.spend)}</td><td class="n">${num(T.taps)}</td><td class="n">${num(T.installs)}</td><td class="n">${money(T.cpt)}</td><td class="n">${T.acos == null ? "—" : pct(T.acos, 0)}</td></tr></tfoot></table></div>`
        : empty(`Nothing to break down yet. ${noAdsWhy}`), has,
        mixApps.length ? idr("Top app", `${esc(SHORT[mixApps[0]] || mixApps[0])} · ${money(byApp[mixApps[0]])}`) : idr("Status", "NO SPEND YET", "nil"))}

      ${fold("adPace", "BUDGET PACING", `${esc(pace.month || "")} · ${pace.days_left || "—"} of ${pace.days_in_month || "—"} days left`,
        `${C.budget_errors.length ? `<div class="banner warn"><b>Budget changes are blocked.</b> ${esc(C.budget_errors[0])}</div>` : ""}
        <div class="xt-wrap"><table class="xt pace"><thead><tr><th scope="col">App</th><th scope="col" class="n">Spent</th><th scope="col" class="n">Budget</th><th scope="col" class="n">Per day left</th></tr></thead><tbody>
          ${tot ? `<tr class="pace-all"><th scope="row">All apps<div class="gauge"><i style="width:${Math.min(100, (tot.used_pct || 0) * 100)}%;${tot.used_pct >= 0.9 ? "background:var(--red);box-shadow:0 0 10px var(--red)" : ""}"></i></div></th><td class="n">${money(tot.spent_mtd)}</td><td class="n">${money(tot.monthly)}</td><td class="n">${money(tot.daily_allowance)}</td></tr>` : ""}
          ${APPS.map(a => { const v = (pace.apps || {})[a] || {}; return `<tr><th scope="row"><span class="dot" style="background:${COLOR[a]}"></span>${esc(SHORT[a])}${v.monthly ? `<div class="gauge"><i style="width:${Math.min(100, (v.used_pct || 0) * 100)}%;background:${COLOR[a]}"></i></div>` : ""}</th>
            <td class="n">${money(v.spent_mtd)}</td><td class="n">${v.monthly != null ? money(v.monthly) : `<span class="muted">no allocation</span>`}</td><td class="n">${v.monthly != null ? money(v.daily_allowance) : "—"}</td></tr>`; }).join("")}
        </tbody></table></div>
        ${pace.unattributed_spend_mtd ? `<p class="sub">${money(pace.unattributed_spend_mtd)} this month in campaigns not mapped to an app.</p>` : ""}
        <p class="sub">${esc(pace.note || C.budget_note || "")} Spend shown is what platforms have reported so far; reserve ${pct(pace.reserve_pct || 0, 0)}.</p>`, false,
        tot ? idr("This month", `${money(tot.spent_mtd)} of ${money(tot.monthly)}`, tot.used_pct >= 0.9 ? "bad" : "") + idr("Per day left", money(tot.daily_allowance)) : idr("Budget", C.budget_errors.length ? "NOT SET" : "NO TOTAL SET", "nil"))}

      ${fold("adReb", "REBALANCING", reb.configured ? "on" : "off",
        `<div class="card"><div class="lrow" style="padding-top:0">Configured<b>${reb.configured ? "On" : "Off"}</b></div>
        <div class="lrow">Right now<b>${reb.eligible ? '<span class="schip ok">Eligible</span>' : '<span class="schip nil">Blocked</span>'}</b></div>
        ${!reb.eligible && reb.blockers && reb.blockers.length ? `<ul class="qblock">${reb.blockers.map(b => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}
        ${reb.eligible ? APPS.map(a => `<div class="lrow">${esc(SHORT[a])}<b>${money(reb.baseline[a])} → ${money(reb.proposed[a])}<small>/month (recommendation)</small></b></div>`).join("") : `<p class="sub">Baseline kept: your monthly allocations stay as set.</p>`}
        <p class="sub">${esc(reb.method || "")} Last evaluation: ${reb.last_evaluation ? when(reb.last_evaluation) : "not yet"}.</p></div>`, false,
        idr("Right now", reb.eligible ? "ELIGIBLE" : "BLOCKED", reb.eligible ? "ok" : "nil") + (!reb.eligible && reb.blockers && reb.blockers.length ? `<div class="idnote">${esc(reb.blockers[0])}</div>` : ""))}

      ${fold("adSrc", "DATA SOURCES", `${C.sources.filter(s => ["imported_activity", "imported_zero"].includes(s.state)).length}/${C.sources.length} importing`,
        `<div class="xt-wrap"><table class="xt src-t"><thead><tr><th scope="col">Source</th><th scope="col">State</th><th scope="col">Last import</th><th scope="col">Data to</th></tr></thead><tbody>
          ${C.sources.concat(C.store_sources).map(s => `<tr title="${esc(s.detail || "")}"><th scope="row">${esc(s.source)}${s.detail ? `<small>${esc(s.detail)}</small>` : ""}</th><td>${stateChip(s)}</td><td class="t">${s.last_success ? when(s.last_success) : "—"}</td><td class="t">${s.latest_date_covered ? esc(String(s.latest_date_covered).slice(0, 10)) : "—"}</td></tr>`).join("")}
        </tbody></table></div>`, false,
        idr("Importing", `${usable} of ${C.sources.filter(s => s.state !== "unsupported").length}`, usable ? "ok" : "nil") + idr("Connected", num(connected)))}

      ${C.unmapped.length ? fold("adMap", "UNMAPPED CAMPAIGNS", `${C.unmapped.length}`,
        `<div class="card list">${C.unmapped.map(u => `<div class="item umap" data-ch="${esc(u.channel)}" data-cid="${esc(u.campaign_id)}"><div class="main"><div class="name">${esc(u.campaign_name || u.campaign_id)}</div><div class="meta">${esc(u.channel)} · seen ${when(u.last_seen)}</div>
          <div class="row2 umap-ctl"><select aria-label="App for ${esc(u.campaign_name || "")}"><option value="">Choose app…</option>${APPS.map(a => `<option>${esc(a)}</option>`).join("")}</select><button class="btn sm" data-map="1">Map</button><button class="btn sm" data-ign="1">Not ours</button></div></div></div>`).join("")}</div>`, true,
        idr("Waiting for an app", num(C.unmapped.length), "warn")) : ""}

      <details class="fold hx-fold emer" id="emFold"><summary class="hx-h"><span>EMERGENCY PAUSE</span><small>next scheduled run</small><i class="chev" aria-hidden="true"></i></summary>
        <div class="card"><p class="sub" style="margin-top:0">Records a pause for every active managed campaign / ad set in scope. Separate from Stop automation. Nothing is paused when you press it: the scheduled job sends the pauses at its next run (${when(C.next_run)}, every ${C.every_hours} h)${C.dry_run ? ", and with DRY RUN on it only simulates them" : ""}, then reports each campaign as verified, failed or unconfirmed. Nothing is resumed automatically.</p>
          <div class="row2"><select id="emApp" aria-label="App"><option value="">All apps</option>${APPS.map(a => `<option>${esc(a)}</option>`).join("")}</select><select id="emCh" aria-label="Channel"><option value="">All channels</option><option>Apple Search Ads</option><option>Meta Ads</option><option>Google Ads</option></select></div>
          <label class="sub" for="emConfirm" style="display:block;margin-top:10px">Type PAUSE to confirm</label><input id="emConfirm" class="txt" autocomplete="off" autocapitalize="characters">
          <button class="btn danger block" id="emGo" style="margin-top:10px">Pause managed campaigns</button></div></details>
    </div>`;
    document.querySelectorAll("#view details[data-fold]").forEach(f => f.addEventListener("toggle", () => { const o = store.get("adbot-ads-open", {}); o[f.dataset.fold] = f.open; store.set("adbot-ads-open", o); }));
    // wiring
    const after = msg => { toast(msg); load(false, true); };
    $("modeSel").onchange = async e => { const risky = ["approval", "bounded_auto"].includes(e.target.value); const pw = risky ? prompt("Enter the AdBot password to allow changes to be applied") : null; if (risky && !pw) { e.target.value = C.mode; return; } try { await api("/api/control/mode", {method: "POST", body: JSON.stringify({mode: e.target.value, password: pw})}); after("Mode saved: " + e.target.selectedOptions[0].text); } catch (err) { if (err.message !== "signin") toast(err.message); } };
    if ($("stopBtn")) $("stopBtn").onclick = async () => { try { const r = await api("/api/control/stop", {method: "POST", body: JSON.stringify({reason: "Stopped from the phone app."})}); after(r.note); } catch (err) { if (err.message !== "signin") toast(err.message); } };
    if ($("resumeBtn")) $("resumeBtn").onclick = async () => { const pw = prompt("Enter the AdBot password to resume automation"); if (!pw) return; try { const r = await api("/api/control/resume", {method: "POST", body: JSON.stringify({password: pw})}); after(r.note); } catch (err) { if (err.message !== "signin") toast(err.message); } };
    if ($("emClear")) $("emClear").onclick = async () => { try { const r = await api("/api/control/emergency-clear", {method: "POST"}); after(r.note); } catch (err) { if (err.message !== "signin") toast(err.message); } };
    $("emGo").onclick = async () => { $("emGo").disabled = true; try { const r = await api("/api/control/emergency-pause", {method: "POST", body: JSON.stringify({app: $("emApp").value, channel: $("emCh").value, confirm: $("emConfirm").value.trim().toUpperCase()})}); after(`${r.requested} pause request(s) recorded. ${r.note}`); } catch (err) { if (err.message !== "signin") toast(err.message); } finally { $("emGo").disabled = false; } };
    document.querySelectorAll("[data-dec]").forEach(b => b.onclick = async () => { const pid = b.closest("[data-pid]").dataset.pid; b.disabled = true;
      const hash = (b.closest("[data-pid]").querySelector("[data-hash]") || {dataset: {}}).dataset.hash;
      try { await api("/api/proposals/decide", {method: "POST", body: JSON.stringify({proposal_id: pid, approve: b.dataset.dec === "1", expected_hash: hash})}); after(b.dataset.dec === "1" ? "Approved. The scheduled job (next run " + when(C.next_run) + ") re-checks it and then " + (C.dry_run ? "simulates it: dry run, nothing is sent." : "sends it.") : "Rejected."); } catch (err) { if (err.message !== "signin") toast(err.message); b.disabled = false; } });
    document.querySelectorAll(".umap").forEach(row => {
      const send = async body => { try { await api("/api/campaigns/map", {method: "POST", body: JSON.stringify({channel: row.dataset.ch, campaign_id: row.dataset.cid, ...body})}); after("Saved. Decisions use it from the next run."); } catch (err) { if (err.message !== "signin") toast(err.message); } };
      row.querySelector("[data-map]").onclick = () => { const a = row.querySelector("select").value; if (!a) { toast("Choose an app first"); return; } send({app: a}); };
      row.querySelector("[data-ign]").onclick = () => send({app: null, ignored: true});
    });
  }

  /* ---------- Keywords ---------- */
  async function viewKeywords(my) {
    const d = await api("/api/keywords?" + qs() + "&q=" + encodeURIComponent(S.q || "")); if (my !== seq) return;
    const hasProp = i => i.proposal && i.override === "auto";
    const counts = {all: d.items.length, pause: d.items.filter(hasProp).length, paused: d.items.filter(i => i.override === "paused").length, protected: d.items.filter(i => i.override === "protected").length};
    const items = d.items.filter(i => S.kwFilter === "all" || (S.kwFilter === "pause" ? hasProp(i) : i.override === S.kwFilter));
    const status = i => i.override === "protected" ? `<span class="badge info">Protected</span>` : i.override === "paused" ? `<span class="badge bad">Paused by you</span>`
      : i.proposal ? pchip(i.proposal.status) : String(i.status || "").toUpperCase().includes("PAUSED") ? `<span class="badge mute">Paused</span>` : i.monitor_only ? `<span class="badge mute">Monitor only</span>` : `<span class="badge good">No change proposed</span>`;
    const acos = i => !i.revenue_known ? "n/a" : i.acos == null ? "—" : pct(i.acos, 0);
    $("view").innerHTML = `
      <label class="search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><span class="sr">Search</span><input id="kwq" type="search" placeholder="Search keywords or campaigns" value="${esc(S.q || "")}"></label>
      <div class="chips static">${[["all", "All"], ["pause", "Has a proposal"], ["paused", "Paused"], ["protected", "Protected"]].map(([v, l]) => `<button class="chip" data-f="${v}" aria-pressed="${S.kwFilter === v}">${l} · ${counts[v]}</button>`).join("")}</div>
      ${items.length ? items.map(i => `<div class="card kw-card" data-key="${esc(i.key)}" style="--app:${HEX[i.app] || "#00C2FF"}"><i class="sx-corner tl"></i><i class="sx-corner br"></i>
        <div style="display:flex;gap:10px;align-items:flex-start"><div style="flex:1;min-width:0"><div class="name" style="font-weight:700">${esc(i.keyword || "—")}</div>
          <div class="sub"><span class="dot" style="display:inline-block;background:${COLOR[i.app] || "#666"};width:7px;height:7px;margin-right:4px"></span>${esc(SHORT[i.app] || i.app || "Other")} · ${esc(i.channel)}${i.country ? " · " + flag(i.country) : (i.countries || []).length > 1 ? ` · <span title="${esc(i.countries.join(", "))}">${i.countries.length} countries</span>` : ""}</div>
          ${i.campaign && i.entity_type !== "campaign" ? `<div class="sub kw-camp">${esc(i.campaign)}</div>` : ""}</div>${status(i)}</div>
        ${hasProp(i) ? `<div class="sub" style="margin-top:6px;color:var(--amber)">${esc(i.proposal.reason)}${i.proposal.blockers.length ? ` · blocked: ${esc(i.proposal.blockers[0])}` : ""}</div>` : ""}
        <div class="stats"><div><small>${esc(i.click_label)}</small><b>${num(i.taps)}</b></div><div><small>${esc(i.channel === "Google Ads" ? "Conversions" : "Installs")}</small><b>${num(i.installs)}</b></div><div><small>Cost / click</small><b style="${i.cpt != null && i.cpt > d.max_cpt ? "color:var(--red)" : ""}">${money(i.cpt)}</b></div><div><small>ACoS</small><b title="${i.revenue_known ? "" : "Revenue not reported for this item"}">${acos(i)}</b></div></div>
        ${i.no_metrics ? `<div class="sub" style="margin-top:8px">No activity in this period yet.</div>` : ""}
        ${i.monitor_only ? `<div class="sub">AdBot can't change this item on ${esc(i.channel)}; reporting only.</div>` : ""}
        <div class="seg" role="group" aria-label="Override" ${i.can_pause ? "" : "hidden"}>${[["auto", "Auto", ""], ["paused", "Pause", "p"], ["protected", "Protect", "s"]].map(([v, l, c]) => `<button class="${c}" data-o="${v}" aria-pressed="${i.override === v}">${l}</button>`).join("")}</div></div>`).join("")
      : `<div class="empty">${d.items.length || S.q ? "Nothing matches." : esc(d.empty || "No keywords or campaigns yet. They appear once an ad channel is connected.")}</div>`}`;
    let t; $("kwq").oninput = e => { clearTimeout(t); t = setTimeout(() => { S.q = e.target.value; load(false, true); }, 350); };
    $("view").querySelectorAll("[data-f]").forEach(b => b.onclick = () => { S.kwFilter = b.dataset.f; save(); load(false, true); });
    $("view").querySelectorAll("[data-o]").forEach(b => b.onclick = async () => {
      const key = b.closest("[data-key]").dataset.key; const o = b.dataset.o;
      try { await api("/api/override", {method: "POST", body: JSON.stringify({key, status: o})}); toast(o === "paused" ? (ME.dry_run ? "Saved. The next run records a simulated pause (dry run): nothing is sent." : "Saved. The next run pauses it.") : o === "protected" ? "Protected: AdBot won't propose changes to it" : "Back to automatic"); load(false, true); }
      catch (e) { if (e.message !== "signin") toast(e.message); }
    });
  }

  /* ---------- Rules ---------- */
  async function viewRules(my) {
    const R = await api("/api/rules"); if (my !== seq) return;
    const n = (id, v, step = "any", label, hint, unit) => `<div class="field"><label for="${id}">${label}${hint ? `<small>${hint}</small>` : ""}</label><input id="${id}" type="number" inputmode="decimal" step="${step}" min="0" value="${v ?? ""}">${unit ? `<span class="unit">${unit}</span>` : ""}</div>`;
    const sw = (id, on, label, hint) => `<div class="field"><label for="${id}">${label}${hint ? `<small>${hint}</small>` : ""}</label><span class="switch"><input id="${id}" type="checkbox" ${on ? "checked" : ""}><i></i></span></div>`;
    const geo = (R.geo_targets && R.geo_targets.NurseBound) || [];
    $("view").innerHTML = `
      <div class="group"><h3>Monthly budget</h3><p class="hint">One policy across Apple Ads, Meta and Google Ads. Leave the monthly budget empty to keep budget changes off. Pacing uses the real calendar month. Platforms report spend late and can overspend a daily budget, so this is a pacing target, not a guaranteed cap.</p>
        ${n("monthly_budget", R.monthly_budget ?? "", "0.01", "Monthly budget", "all apps, all channels", "$")}
        ${APPS.map((a, i) => n("am" + i, (R.app_monthly || {})[a] ?? "", "0.01", esc(a), "monthly allocation", "$")).join("")}
        ${["Apple Search Ads", "Meta Ads", "Google Ads"].map((c, i) => n("cm" + i, (R.channel_monthly || {})[c] ?? "", "0.01", esc(c), "monthly limit (optional)", "$")).join("")}
        ${n("campaign_daily_max", R.campaign_daily_max ?? "", "0.01", "Per campaign / ad set", "daily maximum (optional)", "$")}
        ${n("reserve_pct", Math.round((R.reserve_pct ?? 0.1) * 100), "1", "Reserve for late-reported spend", "", "%")}</div>
      <div class="group"><h3>Daily spend limits</h3><p class="hint">Hard daily ceilings per app, kept from the earlier setup. ${money(R.global_daily_cap * 30.4, 0)} a month at the current cap.</p>
        ${n("global_daily_cap", R.global_daily_cap, "0.01", "All apps", "per day", "$")}
        ${APPS.map((a, i) => n("cap" + i, R.app_caps[a], "0.01", esc(a), "per day", "$")).join("")}</div>
      <div class="group"><h3>Priority</h3><p class="hint">Multiplies each app's score when the budget is split. Higher gets more.</p>
        ${APPS.map((a, i) => n("pri" + i, (R.app_priority || {})[a] ?? 1, "0.05", esc(a))).join("")}</div>
      <div class="group"><h3>Kill switch</h3><p class="hint">Checked against the last ${R.lookback_days} days on every run.</p>
        ${n("max_cpt", R.max_cpt, "0.01", "Pause above this cost per tap", `after ${R.min_taps_for_cpt} taps`, "$")}
        ${n("min_taps_for_cpt", R.min_taps_for_cpt, "1", "Taps before CPT rule applies")}
        ${n("zero_install_taps", R.zero_install_taps, "1", "Pause after taps with 0 installs")}
        ${n("max_acos", Math.round(R.max_acos * 100), "1", "ACoS ceiling", `once spend reaches ${money(R.min_spend_for_acos, 0)}`, "%")}
        ${n("min_spend_for_acos", R.min_spend_for_acos, "1", "Spend before ACoS rule applies", "", "$")}
        ${n("target_acos", Math.round(R.target_acos * 100), "1", "Target ACoS", "green at or below", "%")}</div>
      <div class="group"><h3>Rebalancing</h3>
        ${sw("auto_rebalance", R.auto_rebalance, "Auto-rebalance budget", "move money toward the apps that earn the most per dollar")}
        ${n("min_share", Math.round(R.min_share * 100), "1", "Minimum share per app", "", "%")}
        ${n("max_share", Math.round(R.max_share * 100), "1", "Maximum share per app", "", "%")}
        ${n("max_budget_step", Math.round(R.max_budget_step * 100), "1", "Biggest change per recommendation", "", "%")}
        ${n("exploration_share", Math.round((R.exploration_share ?? 0.1) * 100), "1", "Exploration share per app", "kept while evidence is thin", "%")}
        ${n("min_spend_for_rebalance", R.min_spend_for_rebalance ?? 50, "1", "Mature spend per app before comparing", "", "$")}</div>
      <div class="group"><h3>Change safeguards</h3><p class="hint">Enforced on the server across runs. Emergency and spend-limit pauses aren't held back by these.</p>
        ${n("max_daily_change_pct", Math.round((R.max_daily_change_pct ?? 0.3) * 100), "1", "Total budget change per campaign", "per 24 hours", "%")}
        ${n("cooldown_hours", R.cooldown_hours ?? 24, "1", "Cooldown after a change", "", "h")}
        ${n("max_actions_per_campaign_day", R.max_actions_per_campaign_day ?? 2, "1", "Changes per campaign", "per 24 hours")}
        ${n("max_actions_per_account_day", R.max_actions_per_account_day ?? 10, "1", "Changes per ad account", "per 24 hours")}
        ${n("deadband_pct", Math.round((R.deadband_pct ?? 0.1) * 100), "1", "Ignore budget changes smaller than", "", "%")}
        ${n("min_days_data", R.min_days_data ?? 3, "1", "Mature days before a rule may act")}
        ${n("min_conversions_for_revenue_rules", R.min_conversions_for_revenue_rules ?? 5, "1", "Conversions before revenue rules apply")}
        ${n("stale_after_hours", R.stale_after_hours ?? 36, "1", "Data counts as stale after", "", "h")}
        ${["Apple Search Ads", "Meta Ads", "Google Ads"].map((c, i) => n("mat" + i, (R.maturity_days || {})[c] ?? "", "1", esc(c) + " conversion delay", "days left out (empty = default)", "d")).join("")}</div>
      <div class="group"><h3>Automatic actions</h3><p class="hint">Only used in Bounded automatic mode. Anything not ticked waits for your approval.</p>
        ${[["pause_keyword", "Pause keywords"], ["pause_ad_set", "Pause Meta ad sets"], ["pause_campaign", "Pause campaigns"], ["set_budget_decrease", "Lower budgets"], ["set_budget_increase", "Raise budgets"], ["safeguard_pause", "Pause when a monthly limit is reached"]]
          .map(([id, l]) => sw("aa_" + id, (R.auto_actions || []).includes(id), l)).join("")}</div>
      <div class="group"><h3>Value per install</h3><p class="hint">A labeled estimate shown next to installs. It never drives a decision: revenue rules need revenue a platform reported. Leave at 0 if you don't have a measured value.</p>
        ${APPS.map((a, i) => n("vpi" + i, (R.value_per_install || {})[a] ?? 0, "0.01", esc(a), "", "$")).join("")}</div>
      <details class="group fold-group" id="rulesGeo" ${store.get("adbot-rules-geo-open", false) ? "open" : ""}><summary><h3>NurseBound countries</h3><span class="fold-sum">${geo.filter(g => g.enabled !== false).length} on · ${geo.filter(g => g.enabled !== false).sort((a, b) => b.weight - a.weight).slice(0, 4).map(g => flag(g.code)).join(" ")}</span><i class="chev" aria-hidden="true"></i></summary><p class="hint">Weight is each country's share of NurseBound's budget. Put the code in campaign names, e.g. “NurseBound | PH | Prospecting”.</p>
        ${geo.map((g, i) => `<div class="field"><label for="gw${i}"><span class="flag">${flag(g.code)}</span> ${esc(regionName(g.code))}${g.flag === "who_safeguards" ? "<small>On WHO's 2023 safeguards list: advertise the study app, not recruitment</small>" : g.flag === "china_reach" ? "<small>Meta and Google ads don't serve in mainland China</small>" : ""}</label><input id="gw${i}" type="number" inputmode="decimal" step="1" min="0" value="${g.weight}" style="width:70px"><span class="switch"><input id="ge${i}" type="checkbox" ${g.enabled !== false ? "checked" : ""} aria-label="${esc(regionName(g.code))} on"><i></i></span></div>`).join("")}</details>
      <div class="group"><h3>Telegram alerts</h3><p class="hint">The bot token stays on Render (TELEGRAM_BOT_TOKEN), never in the app.</p>
        <div class="field"><label for="telegram_chat_id">Chat ID</label><input id="telegram_chat_id" type="text" inputmode="numeric" value="${esc(R.telegram_chat_id || "")}" placeholder="123456789"></div>
        ${sw("al_daily_summary", R.alerts.daily_summary, "Daily summary")}${sw("al_morning_page", R.alerts.morning_page !== false, "Morning page")}${sw("al_watchdog", R.alerts.watchdog !== false, "Watchdog")}${sw("al_kill_switch", R.alerts.kill_switch !== false, "Proposed and applied changes")}${sw("al_import_failure", R.alerts.import_failure !== false, "Import failures")}${sw("al_stale_data", R.alerts.stale_data !== false, "Stale data")}${sw("al_unmapped", R.alerts.unmapped !== false, "Unmapped campaigns")}${sw("al_budget", R.alerts.budget !== false, "Budget warnings")}
        <p class="hint">Emergency and execution-failure alerts are always on. Repeats are held back (critical 1 h, warning 6 h, info 24 h).</p></div>
      <div class="actions">
        <button class="btn primary block" id="saveRules">Save rules</button>
        <button class="btn" id="tgTest">Send test notification</button>
        <button class="btn orange" id="runBot">Run a decision cycle now ${ME.dry_run ? "(dry run)" : ""}</button>
        <label class="btn" for="importFile">Import rules.json from the dashboard</label><input id="importFile" type="file" accept=".json,application/json" hidden>
        <button class="btn" id="signOut">Sign out</button>
      </div>`;
    const rg = $("rulesGeo"); if (rg) rg.addEventListener("toggle", () => store.set("adbot-rules-geo-open", rg.open));
    // fold every other rules group into a tappable header with a one-line summary
    const shortName = a => SHORT[a] || a;
    const SUMMARY = {
      "Monthly budget": R.monthly_budget == null ? "not set · budget changes off" : `${money(R.monthly_budget, 0)}/month · reserve ${Math.round((R.reserve_pct ?? .1) * 100)}%`,
      "Change safeguards": `${Math.round((R.max_daily_change_pct ?? .3) * 100)}%/day · cooldown ${R.cooldown_hours ?? 24} h`,
      "Automatic actions": (R.auto_actions || []).length ? `${(R.auto_actions || []).length} allowed` : "none: all need approval",
      "Daily spend limits": `${money(R.global_daily_cap)}/day · ${APPS.map(a => shortName(a) + " " + money(R.app_caps[a], 0)).join(" · ")}`,
      "Priority": APPS.map(a => `${shortName(a)} ${(R.app_priority || {})[a] ?? 1}`).join(" · "),
      "Kill switch": `CPT > ${money(R.max_cpt)} · ACoS > ${Math.round(R.max_acos * 100)}%`,
      "Rebalancing": R.auto_rebalance ? `on when eligible · ${Math.round(R.min_share * 100)}–${Math.round(R.max_share * 100)}%` : "off",
      "Value per install": APPS.map(a => `${shortName(a)} ${(R.value_per_install || {})[a] ? money(R.value_per_install[a]) : "not set"}`).join(" · "),
      "Telegram alerts": R.telegram_chat_id ? "chat set" : "no chat ID",
    };
    const openMap = store.get("adbot-rules-open", {});
    $("view").querySelectorAll("div.group").forEach(g => {
      const h = g.querySelector(":scope > h3"); if (!h) return;
      const title = h.textContent.trim();
      const d = document.createElement("details"); d.className = "group fold-group"; d.open = !!openMap[title];
      const sm = document.createElement("summary");
      sm.innerHTML = `<h3>${esc(title)}</h3><span class="fold-sum">${esc(SUMMARY[title] || "")}</span><i class="chev" aria-hidden="true"></i>`;
      h.remove(); d.appendChild(sm);
      while (g.firstChild) d.appendChild(g.firstChild);
      g.replaceWith(d);
      d.addEventListener("toggle", () => { const m = store.get("adbot-rules-open", {}); m[title] = d.open; store.set("adbot-rules-open", m); });
    });
    const v = id => +$(id).value;
    const opt = id => $(id).value.trim() === "" ? null : +$(id).value;
    $("saveRules").onclick = async () => {
      const body = {global_daily_cap: v("global_daily_cap"), max_cpt: v("max_cpt"), min_taps_for_cpt: v("min_taps_for_cpt"), zero_install_taps: v("zero_install_taps"),
        max_acos: v("max_acos") / 100, min_spend_for_acos: v("min_spend_for_acos"), target_acos: v("target_acos") / 100, auto_rebalance: $("auto_rebalance").checked,
        min_share: v("min_share") / 100, max_share: v("max_share") / 100, max_budget_step: v("max_budget_step") / 100, telegram_chat_id: $("telegram_chat_id").value.trim(),
        app_caps: Object.fromEntries(APPS.map((a, i) => [a, v("cap" + i)])), app_priority: Object.fromEntries(APPS.map((a, i) => [a, v("pri" + i)])),
        value_per_install: Object.fromEntries(APPS.map((a, i) => [a, v("vpi" + i)])),
        alerts: {daily_summary: $("al_daily_summary").checked, morning_page: $("al_morning_page").checked, watchdog: $("al_watchdog").checked, kill_switch: $("al_kill_switch").checked, import_failure: $("al_import_failure").checked,
          stale_data: $("al_stale_data").checked, unmapped: $("al_unmapped").checked, budget: $("al_budget").checked},
        monthly_budget: opt("monthly_budget"), campaign_daily_max: opt("campaign_daily_max"), reserve_pct: v("reserve_pct") / 100,
        app_monthly: Object.fromEntries(APPS.map((a, i) => [a, opt("am" + i)]).filter(x => x[1] != null)),
        channel_monthly: Object.fromEntries(["Apple Search Ads", "Meta Ads", "Google Ads"].map((c, i) => [c, opt("cm" + i)]).filter(x => x[1] != null)),
        maturity_days: Object.fromEntries(["Apple Search Ads", "Meta Ads", "Google Ads"].map((c, i) => [c, opt("mat" + i)]).filter(x => x[1] != null)),
        max_daily_change_pct: v("max_daily_change_pct") / 100, cooldown_hours: v("cooldown_hours"), max_actions_per_campaign_day: v("max_actions_per_campaign_day"),
        max_actions_per_account_day: v("max_actions_per_account_day"), deadband_pct: v("deadband_pct") / 100, min_days_data: v("min_days_data"),
        min_conversions_for_revenue_rules: v("min_conversions_for_revenue_rules"), stale_after_hours: v("stale_after_hours"),
        exploration_share: v("exploration_share") / 100, min_spend_for_rebalance: v("min_spend_for_rebalance"),
        auto_actions: ["pause_keyword", "pause_ad_set", "pause_campaign", "set_budget_decrease", "set_budget_increase", "safeguard_pause"].filter(id => $("aa_" + id).checked),
        geo_targets: {NurseBound: geo.map((g, i) => ({code: g.code, weight: v("gw" + i), enabled: $("ge" + i).checked}))}};
      $("saveRules").disabled = true;
      try { const r = await api("/api/rules", {method: "POST", body: JSON.stringify(body)}); toast(r.changed && r.changed.length ? `Saved ${r.changed.length} change${r.changed.length > 1 ? "s" : ""}. Used from the next decision run.` : "Saved. Nothing changed."); }
      catch (e) { if (e.message !== "signin") toast(e.message); } finally { $("saveRules").disabled = false; }
    };
    $("tgTest").onclick = async () => { try { const r = await api("/api/telegram-test", {method: "POST"}); toast(r.ok ? "Sent. Check Telegram." : r.error); } catch (e) { if (e.message !== "signin") toast(e.message); } };
    $("runBot").onclick = async () => { $("runBot").disabled = true; try { const r = await api("/api/run-bot", {method: "POST"}); const pr = Object.entries(r.proposals).map(([k, n]) => `${n} ${k}`).join(", ") || "no proposals"; const ex = Object.entries(r.executions).map(([k, n]) => `${n} ${k}`).join(", ") || "nothing executed"; toast(`${r.mode}${r.dry_run ? " · dry run" : ""}: ${pr}; ${ex}`); } catch (e) { if (e.message !== "signin") toast(e.message); } finally { $("runBot").disabled = false; } };
    $("importFile").onchange = async () => { const f = $("importFile").files[0]; if (!f) return; try { const data = JSON.parse(await f.text()); await api("/api/rules", {method: "POST", body: JSON.stringify({import: data})}); toast("Imported."); load(false, true); } catch (e) { if (e.message !== "signin") toast("Couldn't import: " + e.message); } };
    $("signOut").onclick = async () => { try { await api("/api/logout", {method: "POST"}); } catch (e) {} showLogin(); };
  }

  /* ---------- Trading ---------- */
  async function viewTrading(my) {
    const d = await api("/api/trading?demo=1"); if (my !== seq) return;
    if (!d.connected) {
      $("view").innerHTML = `<div class="banner"><b>Trading isn't reporting yet.</b> On the trading PC, open the <b>adbot-sidecar</b> folder, run <b>setup-sidecar.bat</b> once, then <b>start-sidecar.bat</b>. This tab updates every minute after that.</div>`;
      return;
    }
    const hb = d.heartbeat || {}, a = d.account || {}, r = d.risk || null;
    const age = hb.ts ? (Date.parse(d.now + "Z") - Date.parse(hb.ts + "Z")) / 60000 : null;
    const st = String(hb.status || "unknown").toLowerCase(); const ok = st === "running" && age != null && age < 10;
    const dayChange = a.equity != null && d.day_start_equity != null ? a.equity - d.day_start_equity : null;
    const limitUsed = r && r.daily_loss_limit ? Math.min(1, (r.daily_loss_used || 0) / r.daily_loss_limit) : null;
    $("view").innerHTML = `
      ${r && r.kill_switch ? `<div class="banner bad" style="margin-top:10px"><b>Trading is halted.</b> ${esc(r.notes || "")}</div>` : ""}
      <details class="fold" id="trAcct" ${store.get("adbot-tr-trAcct", true) ? "open" : ""}><summary class="h">Account <small>${money(a.equity)} · ${smoney(a.day_pnl)} today</small><i class="chev" aria-hidden="true"></i></summary>
      <div class="kpis">
        <div class="kpi"><div class="k">Equity</div><div class="v">${money(a.equity)}</div><div class="d">${dayChange != null ? smoney(dayChange) + " today" : "&nbsp;"}</div></div>
        <div class="kpi"><div class="k">Today's P&amp;L</div><div class="v" style="color:${(a.day_pnl || 0) < 0 ? "var(--red)" : (a.day_pnl || 0) > 0 ? "var(--green)" : "inherit"}">${smoney(a.day_pnl)}</div><div class="d">realised</div></div>
        <div class="kpi"><div class="k">Total P&amp;L</div><div class="v">${smoney(a.total_pnl)}</div><div class="d">realised, all time</div></div>
        <div class="kpi"><div class="k">Margin used</div><div class="v">${money(a.margin_used)}</div><div class="d">balance ${money(a.balance)}</div></div>
      </div>
      ${r ? `<div class="card" style="margin-top:10px">${limitUsed != null ? `<div class="lrow" style="padding-top:0">Daily loss limit<b>${money(r.daily_loss_used)} of ${money(r.daily_loss_limit)}</b></div><div class="bar"><i style="width:${limitUsed * 100}%;background:${limitUsed > .8 ? "var(--red)" : limitUsed > .5 ? "var(--amber)" : "var(--green)"}"></i></div>` : ""}<div class="sub" style="margin-top:8px">${esc(r.notes || "")}</div></div>` : ""}
      </details>
      ${d.equity.length > 1 ? `<details class="fold" id="trEq" ${store.get("adbot-tr-trEq", true) ? "open" : ""}><summary class="h">Equity <small>30 days</small><i class="chev" aria-hidden="true"></i></summary><div class="card"><div class="chart">${lineChart(d.equity.map(e => ({date: e.ts, equity: e.equity})), ["equity"], ["#00E5A3"], null, {fit: true, money: true})}</div></div></details>` : ""}
      <div class="h">Charts <small>moving averages &amp; oscillators</small></div><div class="card tc" id="tchart"></div>
      <div class="h">Open positions <small>${d.positions.length}</small></div>
      <div class="card list">${d.positions.length ? d.positions.map(p => `<div class="item"><div class="main"><div class="name">${esc(p.symbol)} <span class="badge ${p.side === "buy" || p.side === "long" ? "good" : "bad"}">${esc(String(p.side || "").toUpperCase())}</span> ${p.strategy ? `<span class="badge warn">${esc(p.strategy)}</span>` : ""}</div><div class="meta">${p.qty} lots · in ${p.entry} · now ${p.price ?? "—"} · SL ${p.stop ?? "—"} · TP ${p.target ?? "—"}</div></div><div class="right" style="color:${(p.unrealized_pnl || 0) < 0 ? "var(--red)" : "var(--green)"}">${smoney(p.unrealized_pnl)}</div></div>`).join("") : `<div class="empty" style="padding:12px">Flat: no open positions.</div>`}</div>
      <div class="h">Closed trades <small>7 days</small></div>
      <div class="card list">${d.trades.length ? d.trades.map(t => `<div class="item"><div class="main"><div class="name">${esc(t.symbol)} ${esc(String(t.side || "").toUpperCase())}</div><div class="meta">${t.closed_at ? new Date(t.closed_at + "Z").toLocaleString("en-US", {weekday: "short", hour: "numeric", minute: "2-digit"}) : "open"} · ${esc(t.reason || t.strategy || "")}</div></div><div class="right" style="color:${(t.pnl || 0) < 0 ? "var(--red)" : "var(--green)"}">${smoney(t.pnl)}</div></div>`).join("") : `<div class="empty" style="padding:12px">No closed trades this week.</div>`}</div>
      <div class="h">Signals <small>24 hours</small></div>
      <div class="card list">${d.signals.length ? d.signals.map(s => `<div class="item"><div class="main"><div class="name">${esc(s.symbol)} ${s.direction ? esc(String(s.direction).toUpperCase()) : ""} <span class="badge ${s.decision === "taken" ? "good" : s.decision === "blocked" ? "bad" : "mute"}">${esc(s.decision)}</span></div><div class="meta">${esc(s.reason || "")}</div></div><div class="right">${s.confidence != null ? pct(s.confidence, 0) : ""}<small>${new Date(s.ts + "Z").toLocaleTimeString("en-US", {hour: "numeric", minute: "2-digit"})}</small></div></div>`).join("") : `<div class="empty" style="padding:12px">No signals in the last 24 hours.</div>`}</div>
      <p class="sub" style="text-align:center;margin-top:14px">Read-only. AdBot never places, changes or closes trades.</p>`;
    ["trAcct", "trEq"].forEach(id => { const f = $(id); if (f) f.addEventListener("toggle", () => store.set("adbot-tr-" + id, f.open)); });
    tradeChart(d, my);
  }

  /* ---------- Trading charts: candles + EMA 20/50 + SMA 200, with RSI / MACD / Stochastic underneath ---------- */
  const TC_TF = [["15m", "15m"], ["1h", "1H"], ["4h", "4H"], ["1d", "1D"]];
  const TC_OSC = [["rsi", "RSI 14"], ["macd", "MACD"], ["stoch", "Stoch"]];
  const TC_MA = [["ema20", "EMA 20", "#00C2FF"], ["ema50", "EMA 50", "#FFB020"], ["sma200", "SMA 200", "#E024C3"]];
  const TC_DEFAULT = ["EURUSD", "GBPUSD", "USDJPY", "XAUUSD"];
  const tcCache = {};
  const tcTime = t => new Date(String(t).replace(" ", "T") + (String(t).endsWith("Z") ? "" : "Z"));
  const fmtP = v => v == null || !isFinite(v) ? "—" : (+v).toFixed(Math.abs(v) < 10 ? 5 : Math.abs(v) < 1000 ? 3 : 2);

  function tradeSymbols(d) {
    // the trades we're working on first: open positions, then signals the bot took, then recent closes and other signals
    const out = [];
    const add = s => { if (s && !out.includes(s)) out.push(s); };
    d.positions.forEach(p => add(p.symbol));
    d.signals.filter(s => s.decision === "taken").forEach(s => add(s.symbol));
    d.trades.forEach(t => add(t.symbol));
    d.signals.forEach(s => add(s.symbol));
    // symbols you added yourself, then a few common ones so there's always something to chart
    (S.tCustom || []).forEach(add);
    if (out.length < 4) TC_DEFAULT.forEach(add);
    return out.slice(0, 14);
  }

  async function tradeChart(d, my) {
    const host = $("tchart"); if (!host) return;
    const syms = tradeSymbols(d);
    if (!syms.includes(S.tSym)) S.tSym = syms[0];
    S.tTf = TC_TF.some(([v]) => v === S.tTf) ? S.tTf : "1h";
    S.tOsc = TC_OSC.some(([v]) => v === S.tOsc) ? S.tOsc : "rsi";
    const open = new Set(d.positions.map(p => p.symbol));
    const seg = (attr, key, opts) => `<div class="seg tc-seg" role="group" style="grid-template-columns:repeat(${opts.length},1fr)">${opts.map(([v, l]) => `<button type="button" data-${attr}="${v}" aria-pressed="${S[key] === v}">${l}</button>`).join("")}</div>`;
    host.innerHTML = `<div class="chips static tc-syms">${syms.map(s => `<button class="chip" data-sym="${esc(s)}" aria-pressed="${s === S.tSym}">${open.has(s) ? `<i style="background:var(--green)"></i>` : ""}${esc(s)}${(S.tCustom || []).includes(s) ? `<span class="tc-rm" data-rm="${esc(s)}" role="button" aria-label="Remove ${esc(s)}">×</span>` : ""}</button>`).join("")}</div>
      <form class="tc-add" id="tcAdd"><input id="tcSym" placeholder="Add a symbol, e.g. AUDUSD" maxlength="20" autocapitalize="characters" autocomplete="off" spellcheck="false" aria-label="Symbol to chart"><button type="submit">Chart</button></form>
      <div class="tc-ctl">${seg("tf", "tTf", TC_TF)}${seg("osc", "tOsc", TC_OSC)}</div>
      <div id="tcBody"><div class="empty" style="padding:24px 0">Loading ${esc(S.tSym)}…</div></div>`;
    host.querySelectorAll("[data-sym]").forEach(b => b.onclick = ev => {
      const rm = ev.target.closest("[data-rm]");
      if (rm) { S.tCustom = (S.tCustom || []).filter(x => x !== rm.dataset.rm); if (S.tSym === rm.dataset.rm) S.tSym = null; save(); tradeChart(d, my); return; }
      S.tSym = b.dataset.sym; tradeChart(d, my); });
    $("tcAdd").onsubmit = ev => { ev.preventDefault();
      const v = $("tcSym").value.trim().toUpperCase().replace(/\s+/g, "");
      if (!/^[A-Z0-9/._=^-]{2,20}$/.test(v)) { toast("Type a symbol like EURUSD, XAUUSD or AAPL"); return; }
      S.tCustom = [v, ...(S.tCustom || []).filter(x => x !== v)].slice(0, 8); S.tSym = v; save(); tradeChart(d, my); };
    host.querySelectorAll("[data-tf]").forEach(b => b.onclick = () => { S.tTf = b.dataset.tf; save(); tradeChart(d, my); });
    host.querySelectorAll("[data-osc]").forEach(b => b.onclick = () => { S.tOsc = b.dataset.osc; save(); tradeChart(d, my); });
    const key = `${d.bot_id}|${S.tSym}|${S.tTf}`, want = key;
    if (tcCache[key]) drawTradeChart(tcCache[key]);
    try {
      const c = await api(`/api/trading/chart?symbol=${encodeURIComponent(S.tSym)}&tf=${S.tTf}&bot=${encodeURIComponent(d.bot_id)}`);
      if (my !== seq || `${d.bot_id}|${S.tSym}|${S.tTf}` !== want) return;
      tcCache[key] = c; drawTradeChart(c);
    } catch (e) {
      if (e.message !== "signin" && !tcCache[key] && $("tcBody")) $("tcBody").innerHTML = `<div class="empty" style="padding:16px 0">Couldn't load the chart: ${esc(e.message)}</div>`;
    }
  }

  function drawTradeChart(c) {
    const body = $("tcBody"); if (!body) return;
    if (!c.bars || !c.bars.length) { body.innerHTML = `<div class="empty" style="padding:16px 0">${esc(c.error || "No price data for this symbol.")}</div>`; return; }
    const wide = window.innerWidth >= 1024, keep = wide ? 120 : 72, cut = Math.max(0, c.bars.length - keep);
    const B = c.bars.slice(cut), sl = k => (c[k] || []).slice(cut), n = B.length;
    const ma = Object.fromEntries(TC_MA.map(([k]) => [k, sl(k)]));
    const W = wide ? 900 : 340, H1 = wide ? 270 : 190, H2 = wide ? 110 : 84, GAP = 16, pl = 4, pr = wide ? 62 : 52, pt = 8, XB = 18, H = pt + H1 + GAP + H2 + XB;
    const step = (W - pl - pr) / n, x = i => pl + step * (i + .5);
    // levels from the open position(s) on this symbol
    const lv = [];
    (c.positions || []).forEach(p => { if (p.entry != null) lv.push([p.entry, "In", "#E2E8F0"]); if (p.stop != null) lv.push([p.stop, "SL", "#FF5C7A"]); if (p.target != null) lv.push([p.target, "TP", "#00E5A3"]); });
    // scale to candles, EMAs and the position levels; a distant SMA 200 is clipped rather than squashing the candles
    const vals = B.flatMap(b => [b.h, b.l]).concat(...TC_MA.filter(([k]) => k !== "sma200").map(([k]) => ma[k].filter(v => v != null)), lv.map(l => l[0]));
    let lo = Math.min(...vals), hi = Math.max(...vals); const pad = (hi - lo) * .06 || Math.abs(hi) * .001 || 1; lo -= pad; hi += pad;
    const y = v => pt + H1 * (1 - (v - lo) / (hi - lo));
    let g = "";
    for (let k = 0; k <= 4; k++) { const v = hi - (hi - lo) * k / 4, yy = y(v); g += `<line x1="${pl}" x2="${W - pr}" y1="${yy.toFixed(1)}" y2="${yy.toFixed(1)}" class="tc-grid"/><text class="axis" x="${W - pr + 5}" y="${(yy + 3.5).toFixed(1)}">${fmtP(v)}</text>`; }
    const bw = Math.max(1, Math.min(9, step * .62));
    const candles = B.map((b, i) => { const up = b.c >= b.o, col = up ? "#00E5A3" : "#FF5C7A", top = y(Math.max(b.o, b.c)), bot = y(Math.min(b.o, b.c));
      return `<line x1="${x(i).toFixed(1)}" x2="${x(i).toFixed(1)}" y1="${y(b.h).toFixed(1)}" y2="${y(b.l).toFixed(1)}" stroke="${col}" stroke-width="1"/><rect x="${(x(i) - bw / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(.8, bot - top).toFixed(1)}" fill="${col}" fill-opacity="${up ? .85 : .9}"/>`; }).join("");
    const line = (xs, yf, col, w = 1.6, dash = "") => { let dd = "", pen = false; xs.forEach((v, i) => { if (v == null) { pen = false; return; } dd += `${pen ? "L" : "M"}${x(i).toFixed(1)},${yf(v).toFixed(1)}`; pen = true; });
      return dd ? `<path d="${dd}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linejoin="round" ${dash ? `stroke-dasharray="${dash}"` : ""} vector-effect="non-scaling-stroke"/>` : ""; };
    const clip = "tcc" + (++chartSeq), maLines = `<clipPath id="${clip}"><rect x="${pl}" y="${pt}" width="${W - pl - pr}" height="${H1}"/></clipPath><g clip-path="url(#${clip})">${TC_MA.map(([k, , col]) => line(ma[k], y, col)).join("")}</g>`;
    const levels = lv.map(([v, l, col]) => `<line x1="${pl}" x2="${W - pr}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${col}" stroke-width="1" stroke-dasharray="4 4" opacity=".8"/><rect x="${W - pr + 1}" y="${(y(v) - 7).toFixed(1)}" width="${pr - 2}" height="14" rx="3" fill="${col}" opacity=".9"/><text class="tc-lv" x="${W - pr + 5}" y="${(y(v) + 3.5).toFixed(1)}">${l} ${fmtP(v)}</text>`).join("");
    // trade markers: ▲/▼ at the entry bar, ● at the exit bar
    const idx = t => { const ms = tcTime(t).getTime(); let k = -1; for (let i = 0; i < n; i++) if (tcTime(B[i].t).getTime() <= ms) k = i; return k; };
    const marks = (c.trades || []).concat((c.positions || []).map(p => ({...p, exit: null, closed_at: null}))).map(t => {
      let m = ""; const long = /buy|long/i.test(t.side || "");
      const i0 = t.opened_at ? idx(t.opened_at) : -1;
      if (i0 >= 0 && t.entry != null) { const yy = y(t.entry), s = 5; m += `<path d="M${x(i0)},${long ? yy + 2 : yy - 2}l${-s},${long ? s * 1.6 : -s * 1.6}h${2 * s}z" fill="${long ? "#00E5A3" : "#FF5C7A"}" stroke="#0B1120" stroke-width="1"><title>${long ? "Buy" : "Sell"} ${fmtP(t.entry)}</title></path>`; }
      const i1 = t.closed_at ? idx(t.closed_at) : -1;
      if (i1 >= 0 && t.exit != null) m += `<circle cx="${x(i1)}" cy="${y(t.exit)}" r="4" fill="${(t.pnl || 0) >= 0 ? "#00E5A3" : "#FF5C7A"}" stroke="#E2E8F0" stroke-width="1.2"><title>Closed ${fmtP(t.exit)} (${smoney(t.pnl)})</title></circle>`;
      return m; }).join("");
    // oscillator panel
    const o0 = pt + H1 + GAP, oy = (v, a, b) => o0 + H2 * (1 - (v - a) / (b - a));
    let osc = `<rect x="${pl}" y="${o0}" width="${W - pl - pr}" height="${H2}" class="tc-opanel"/>`, oLabel = "";
    if (S.tOsc === "macd") {
      const m = sl("macd"), sg = sl("macd_signal"), hs = sl("macd_hist"), all = m.concat(sg, hs).filter(v => v != null);
      const a = Math.max(1e-9, ...all.map(Math.abs)) * 1.1, f = v => oy(v, -a, a);
      osc += `<line x1="${pl}" x2="${W - pr}" y1="${f(0)}" y2="${f(0)}" class="tc-grid"/>` + hs.map((v, i) => v == null ? "" : `<rect x="${(x(i) - bw / 2).toFixed(1)}" y="${Math.min(f(v), f(0)).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.abs(f(v) - f(0)).toFixed(1)}" fill="${v >= 0 ? "#00E5A3" : "#FF5C7A"}" fill-opacity=".55"/>`).join("")
        + line(m, f, "#00C2FF", 1.5) + line(sg, f, "#FFB020", 1.5);
      oLabel = `<text class="axis" x="${W - pr + 5}" y="${f(0) + 3.5}">0</text>`;
    } else {
      const [k1, k2, hiB, loB] = S.tOsc === "rsi" ? ["rsi", null, 70, 30] : ["stoch_k", "stoch_d", 80, 20];
      const f = v => oy(v, 0, 100);
      osc += `<rect x="${pl}" y="${f(hiB)}" width="${W - pl - pr}" height="${f(loB) - f(hiB)}" class="tc-band"/>`
        + [hiB, loB].map(v => `<line x1="${pl}" x2="${W - pr}" y1="${f(v)}" y2="${f(v)}" stroke="${v === hiB ? "#FF5C7A" : "#00E5A3"}" stroke-opacity=".5" stroke-dasharray="3 4"/><text class="axis" x="${W - pr + 5}" y="${f(v) + 3.5}">${v}</text>`).join("")
        + line(sl(k1), f, "#7C6CFF", 1.7) + (k2 ? line(sl(k2), f, "#FFB020", 1.4) : "");
    }
    // time axis
    const intraday = c.tf !== "1d"; let xl = ""; const every = Math.ceil(n / (wide ? 8 : 4));
    for (let i = Math.floor(every / 2); i < n; i += every) { const t = tcTime(B[i].t);
      xl += `<text class="axis" x="${x(i).toFixed(1)}" y="${H - 5}" text-anchor="middle">${intraday ? t.toLocaleString("en-US", {month: "numeric", day: "numeric"}) + " " + t.toLocaleTimeString("en-US", {hour: "numeric", minute: "2-digit"}).replace(":00", "") : t.toLocaleDateString("en-US", {month: "short", day: "numeric"})}</text>`; }
    const sm = c.summary || {}, chip = (cls, txt) => `<span class="badge ${cls}">${txt}</span>`;
    const facts = [
      sm.trend ? chip(sm.trend === "up" ? "good" : sm.trend === "down" ? "bad" : "mute", `Trend ${sm.trend}`) : "",
      sm.above_sma200 != null ? chip(sm.above_sma200 ? "good" : "bad", `${sm.above_sma200 ? "Above" : "Below"} SMA 200`) : "",
      sm.rsi != null ? chip(sm.rsi_zone === "overbought" ? "bad" : sm.rsi_zone === "oversold" ? "good" : "info", `RSI ${sm.rsi.toFixed(0)} ${sm.rsi_zone}`) : "",
      sm.macd_bias ? chip(sm.macd_bias === "bullish" ? "good" : sm.macd_bias === "bearish" ? "bad" : "mute", `MACD ${sm.macd_bias}`) : "",
      sm.stoch_k != null ? chip(sm.stoch_zone === "overbought" ? "bad" : sm.stoch_zone === "oversold" ? "good" : "info", `Stoch ${sm.stoch_k.toFixed(0)} ${sm.stoch_zone}`) : "",
    ].join("");
    const oscLegend = S.tOsc === "rsi" ? [["RSI 14", "#7C6CFF"]] : S.tOsc === "stoch" ? [["%K", "#7C6CFF"], ["%D", "#FFB020"]] : [["MACD", "#00C2FF"], ["Signal", "#FFB020"], ["Histogram", "#00E5A3"]];
    body.innerHTML = `<div class="tc-facts">${facts}</div>
      <div class="tc-read" aria-live="polite">${esc(c.symbol)} ${fmtP(sm.price)}</div>
      <div class="tc-svg"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(c.symbol)} ${esc(c.tf)} candles with moving averages and ${esc(S.tOsc)}">${g}${levels}${candles}${maLines}${marks}${osc}${oLabel}${xl}
        <line class="tc-x" x1="0" x2="0" y1="${pt}" y2="${o0 + H2}" visibility="hidden"/><rect class="tc-hit" x="${pl}" y="${pt}" width="${W - pl - pr}" height="${o0 + H2 - pt}" fill="transparent"/></svg></div>
      <div class="tc-legend">${TC_MA.map(([, l, col]) => `<span><i style="background:${col}"></i>${l}</span>`).join("")}${lv.length ? `<span><i class="dash" style="border-color:#E2E8F0"></i>Entry (In) / <b style="color:#FF5C7A">SL</b> / <b style="color:#00E5A3">TP</b></span>` : ""}${oscLegend.map(([l, col]) => `<span><i style="background:${col}"></i>${l}</span>`).join("")}</div>
      <div class="sub tc-src">Prices: ${esc(c.source || "")}${String(c.source || "").startsWith("Yahoo") ? " · may differ slightly from your broker's" : ""}. Indicators describe the chart; they aren't trade advice.</div>`;
    // scrub: drag or hover to read a bar's values
    const svg = body.querySelector("svg"), hit = svg.querySelector(".tc-hit"), vx = svg.querySelector(".tc-x"), read = body.querySelector(".tc-read");
    const ser = {rsi: sl("rsi"), mh: sl("macd_hist"), m: sl("macd"), k: sl("stoch_k"), d: sl("stoch_d")};
    const show = ev => { const r = svg.getBoundingClientRect(), px = (ev.clientX - r.left) / r.width * W, i = Math.max(0, Math.min(n - 1, Math.floor((px - pl) / step)));
      const b = B[i], t = tcTime(b.t); vx.setAttribute("x1", x(i)); vx.setAttribute("x2", x(i)); vx.setAttribute("visibility", "visible");
      const o = S.tOsc === "rsi" ? `RSI ${ser.rsi[i] != null ? ser.rsi[i].toFixed(1) : "—"}` : S.tOsc === "stoch" ? `%K ${ser.k[i] != null ? ser.k[i].toFixed(0) : "—"} %D ${ser.d[i] != null ? ser.d[i].toFixed(0) : "—"}` : `MACD ${ser.m[i] != null ? ser.m[i].toPrecision(3) : "—"} hist ${ser.mh[i] != null ? ser.mh[i].toPrecision(3) : "—"}`;
      read.textContent = `${t.toLocaleString("en-US", {weekday: "short", month: "short", day: "numeric", ...(intraday ? {hour: "numeric", minute: "2-digit"} : {})})} · O ${fmtP(b.o)} H ${fmtP(b.h)} L ${fmtP(b.l)} C ${fmtP(b.c)} · EMA20 ${fmtP(ma.ema20[i])} · ${o}`; };
    const hide = () => { vx.setAttribute("visibility", "hidden"); read.textContent = `${c.symbol} ${fmtP(sm.price)}`; };
    hit.addEventListener("pointermove", show); hit.addEventListener("pointerdown", show); hit.addEventListener("pointerleave", hide);
  }

  /* ---------- Revenue: futurist command deck (Stage B: registry + data sources; numbers arrive once store reports are imported) ---------- */
  const PLAT = {apple_app_store: "App Store", google_play: "Google Play", apple_ads: "Apple Ads", google_ads: "Google Ads", meta_ads: "Meta Ads"};
  const PLAT_HUE = {apple_app_store: "#00C2FF", google_play: "#00E5A3", apple_ads: "#C7D2FE", google_ads: "#4F8CFF", meta_ads: "#7C6CFF"};
  const PLAN = {monthly: "Monthly", three_month: "3-month pass", annual: "Annual", lifetime: "Lifetime", other: "Other"};
  const TYPE = {unverified: "type not verified", auto_renewable_subscription: "auto-renewing", non_renewing_subscription: "non-renewing",
                non_consumable: "one-time", consumable: "consumable", one_time_product: "one-time"};
  const APP_HUE = {rnr_pro: ["#FF6A2B", "#FF2E63"], ccrn_adult: ["#2DD4BF", "#00C2FF"], nursebound_pro: ["#8B5CF6", "#E024C3"]};
  const when = t => t ? new Date(String(t).replace(" ", "T") + (String(t).endsWith("Z") ? "" : "Z")).toLocaleString("en-US", {month: "short", day: "numeric", hour: "numeric", minute: "2-digit"}) : "NEVER";
  const REP_BAD = ["access_denied", "not_found", "error"];
  // the shared status model (control/status.py): one chip for every source on every tab
  const STATE_CLS = {imported_activity: "ok", imported_zero: "ok", connected_not_imported: "info", partial: "warn", stale: "warn",
                     failed: "bad", not_configured: "nil", unsupported: "nil"};
  const stateChip = sh => `<span class="schip ${STATE_CLS[sh.state] || "nil"}" title="${esc(sh.detail || "")}">${esc(sh.label || sh.state)}</span>`;
  const srcState = s => s.shared && s.shared.state ? ({ok: "on", info: "keys", warn: "part", bad: "err", nil: "off"}[STATE_CLS[s.shared.state]] || "off") : s.status === "verified" ? (s.reports && REP_BAD.includes(s.reports.state) ? "part" : "on")
    : (s.status === "error" || s.last_status === "failed") ? "err" : s.status === "configured" ? "keys" : "off";
  const STATE_TXT = {on: "LINKED", part: "PARTIAL", err: "ERROR", keys: "KEYS SET", off: "OFFLINE"};

  function readinessRing(sources) {
    // one arc per data source: lit = linked, amber = keys set, red = error, dim = offline (real status only)
    const n = sources.length, R = 54, C = 2 * Math.PI * R, gap = 7, seg = C / n - gap;
    const col = {on: "#00E5A3", keys: "#FFB020", part: "#FFB020", err: "#FF4B4B", off: "rgba(148,163,184,.18)"};
    const linked = sources.filter(s => srcState(s) === "on").length;
    return `<svg class="ring" viewBox="0 0 140 140" role="img" aria-label="${linked} of ${n} data sources linked">
      <defs><filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
      <circle cx="70" cy="70" r="66" fill="none" stroke="rgba(0,194,255,.12)" stroke-dasharray="2 5"/>
      <g class="spin-slow"><circle cx="70" cy="70" r="40" fill="none" stroke="rgba(224,36,195,.25)" stroke-width="1" stroke-dasharray="18 10 4 10"/></g>
      ${sources.map((s, i) => { const st = srcState(s); return `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${col[st]}" stroke-width="9" stroke-linecap="round"
        stroke-dasharray="${seg.toFixed(2)} ${(C - seg).toFixed(2)}" stroke-dashoffset="${(-i * (C / n)).toFixed(2)}" transform="rotate(-90 70 70)" ${st !== "off" ? 'filter="url(#glow)"' : ""}><title>${esc(s.name)}: ${STATE_TXT[st]}</title></circle>`; }).join("")}
      <text x="70" y="68" text-anchor="middle" class="ring-n">${linked}/${n}</text>
      <text x="70" y="86" text-anchor="middle" class="ring-l">LINKED</text></svg>`;
  }

  // Plan | iOS price | Android price | Product status. Identity, price and availability are separate facts.
  function planRows(a) {
    const order = Object.keys(PLAN);
    const codes = [...new Set(a.products.map(p => p.plan_code))].sort((x, y) => order.indexOf(x) - order.indexOf(y));
    const usd = p => (p.prices || []).find(x => x.currency === "USD" && x.territory === "US") || null;
    const cell = (verified, ref, platform) => {
      if (verified) {
        const pr = usd(verified);
        if (pr && pr.source === "store_api") return `<b>${money(+pr.amount)}</b>`;
        return `<span class="muted">Not retrieved</span>${ref && usd(ref) ? `<small>reference ${money(+usd(ref).amount)}</small>` : ""}`;
      }
      if (ref && usd(ref)) return `<span class="muted">${money(+usd(ref).amount)}</span><small>reference only</small>`;
      return platform === "google_play" ? `<span class="muted">Not retrieved</span>` : `<span class="muted">—</span>`;
    };
    return codes.map(code => {
      const of = (plat, ver) => a.products.find(p => p.plan_code === code && p.platform === plat && !!p.verified === ver);
      const iv = of("apple_app_store", true), ir = of("apple_app_store", false), av = of("google_play", true), ar = of("google_play", false);
      const typed = iv || av;
      let label = PLAN[code] || code, sub = "";
      if (typed && typed.product_type === "auto_renewable_subscription") {
        label = {P1M: "Monthly subscription", P3M: "Quarterly subscription", P1Y: "Annual subscription"}[typed.billing_period] || label;
        sub = "auto-renewing";
      } else if (typed && typed.product_type === "non_renewing_subscription") { sub = "non-renewing pass"; }
      else if (typed && ["non_consumable", "one_time_product"].includes(typed.product_type)) { sub = "one-time purchase"; }
      else if (!typed) { sub = "type not verified"; }
      const st = [];
      st.push(iv ? `<span class="st ok">iOS identity ✓</span>` : `<span class="st nil">iOS not verified</span>`);
      st.push(av ? `<span class="st ok">Android identity ✓</span>` : `<span class="st nil">Android not verified</span>`);
      const avail = [iv, av].filter(Boolean).map(p => p.availability && p.availability !== "unknown" ? `${p.platform === "google_play" ? "Android" : "iOS"}: ${esc(String(p.availability).replace(/_/g, " ").toLowerCase())}` : "").filter(Boolean);
      if (avail.length) st.push(`<span class="st">${avail.join(" · ")}</span>`);
      return {label, sub, ios: cell(iv, ir, "apple_app_store"), and: cell(av, ar, "google_play"), status: st.join("")};
    });
  }

  /* ---------- App race: running totals per app, from imported store reports (revenue/compare.py) ---------- */
  const RACE_HUE = {...APP_HUE, vitalsync: ["#FACC15", "#A3E635"]};
  const RACE_NAME = {rnr_pro: "RNR Pro", ccrn_adult: "CCRN Adult", nursebound_pro: "NurseBound Pro", vitalsync: "VitalSync"};
  const RACE_METRIC = {proceeds: {label: "Proceeds", col: 3, fmt: v => money(v), none: "No sales",
                         axis: (v, step) => "$" + (v >= 1000 ? (v / 1000).toFixed(step >= 1000 && step % 1000 === 0 ? 0 : 1) + "k" : v.toFixed(step % 1 ? 2 : 0))},
                       downloads: {label: "Downloads", col: 1, fmt: v => num(v), axis: v => num(v), none: "No downloads", count: true},
                       paid: {label: "Paid units", col: 2, fmt: v => num(v), axis: v => num(v), none: "No paid units", count: true}};
  const dayAdd = (iso, n) => { const t = new Date(iso + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const dayLabel = iso => new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", {month: "short", day: "numeric", timeZone: "UTC"});

  const RACE_STORES = [["all", "Both stores"], ["apple_app_store", "App Store"], ["google_play", "Google Play"]];
  const STORE_NAME = {apple_app_store: "App Store", google_play: "Google Play"};
  const STORE_HUE = {apple_app_store: "#00C2FF", google_play: "#00E5A3"};

  function raceData(cmp, apps, metric, range, storeKey = "all") {
    const m = RACE_METRIC[metric], end = dayAdd(cmp.today, -1), start = dayAdd(end, -(range - 1)), prevStart = dayAdd(start, -range);
    const days = Array.from({length: range}, (_, i) => dayAdd(start, i));
    const sumOf = rows => rows.length ? rows.reduce((t, r) => t + r[m.col], 0) : null;
    const lines = apps.map(a => {
      const all = (cmp.series[a.app_id] || []).filter(r => r[m.col] != null);
      const inRange = all.filter(r => r[0] >= start && r[0] <= end), rows = inRange.filter(r => storeKey === "all" || r[4] === storeKey);
      const byDay = new Map(); rows.forEach(r => byDay.set(r[0], (byDay.get(r[0]) || 0) + r[m.col]));
      const prevRows = all.filter(r => r[0] >= prevStart && r[0] < start && (storeKey === "all" || r[4] === storeKey));
      let run = 0; const cum = days.map(d => (run += byDay.get(d) || 0));
      const byStore = Object.fromEntries(Object.keys(STORE_NAME).map(k => [k, sumOf(inRange.filter(r => r[4] === k))]));
      // the same running total, one per store (for the single-app graph)
      const cumByStore = Object.fromEntries(Object.keys(STORE_NAME).map(k => {
        const m2 = new Map(); inRange.filter(r => r[4] === k).forEach(r => m2.set(r[0], (m2.get(r[0]) || 0) + r[m.col]));
        let s2 = 0; return [k, days.map(d => (s2 += m2.get(d) || 0))];
      }));
      return {...a, cum, cumByStore, total: byDay.size ? run : null, prev: sumOf(prevRows), byStore,
              hue: RACE_HUE[a.app_id] || ["#00C2FF", "#E024C3"], short: RACE_NAME[a.app_id] || a.name};
    });
    const storeTotals = Object.fromEntries(Object.keys(STORE_NAME).map(k => [k, lines.some(l => l.byStore[k] != null) ? lines.reduce((t, l) => t + (l.byStore[k] || 0), 0) : null]));
    // Google Play sales in this range whose proceeds aren't reported yet (USD, before fees)
    const late = metric !== "proceeds" || storeKey === "apple_app_store" ? [] : (cmp.awaiting || []).filter(a => a.currency === "USD" && a.day >= start && a.day <= end);
    return {days, start, end, lines, storeTotals, late};
  }

  // One app's own graph: its running total, plus one line per store when both stores are shown.
  // Same shape as raceData's result, so the chart, scrub readout and store duel work unchanged.
  function raceFocus(rd, appId, storeKey) {
    const l = rd.lines.find(x => x.app_id === appId); if (!l) return rd;
    const lines = [{...l, short: storeKey === "all" ? "Total" : STORE_NAME[storeKey]}];
    // per-store lines only when both stores have rows: with one store, its line would just repeat the total
    const withRows = Object.keys(STORE_NAME).filter(k => l.byStore[k] != null);
    if (storeKey === "all" && withRows.length > 1) withRows.forEach(k => {
      lines.push({app_id: `${appId}:${k}`, short: STORE_NAME[k], cum: l.cumByStore[k], total: l.byStore[k], prev: null, byStore: {}, hue: [STORE_HUE[k], STORE_HUE[k]]});
    });
    return {...rd, lines, storeTotals: {...l.byStore}, focus: l, late: rd.late.filter(a => a.app_id === appId)};
  }

  // App Store vs Google Play for the chosen metric and range. A store with no rows says why, never 0.
  function raceDuel(rd, metric, cmp) {
    const m = RACE_METRIC[metric], t = rd.storeTotals, keys = Object.keys(STORE_NAME);
    const imported = k => (cmp.stores || []).includes(k);
    const sum = keys.reduce((a, k) => a + (t[k] || 0), 0);
    const side = k => `<div class="dl-side" style="--sh:${STORE_HUE[k]}"><small>${STORE_NAME[k]}</small>
        <b>${t[k] != null ? esc(m.fmt(t[k])) : `<span class="muted">${k === "google_play" && rd.late.length ? "Not reported yet" : imported(k) ? esc(m.none) : "Not imported yet"}</span>`}</b>
        ${t[k] != null && sum > 0 ? `<em>${pct(t[k] / sum, 0)}</em>` : ""}</div>`;
    const bar = sum > 0 ? `<div class="dl-bar" role="img" aria-label="${keys.map(k => `${STORE_NAME[k]} ${t[k] != null ? m.fmt(t[k]) : "no data"}`).join(", ")}">
        ${keys.map(k => `<i style="--sh:${STORE_HUE[k]};flex-grow:${t[k] || 0}"></i>`).join("")}</div>` : `<div class="dl-bar empty"></div>`;
    return `<div class="duel">${side(keys[0])}<span class="dl-vs">vs</span>${side(keys[1])}${bar}</div>`;
  }

  function raceSvg(rd, metric, animate) {
    const m = RACE_METRIC[metric], W = 360, H = 196, L = 8, R = 46, T = 14, B = 24, iw = W - L - R, ih = H - T - B;
    const n = rd.days.length, max = Math.max(...rd.lines.map(l => l.cum[n - 1]), 0);
    // round axis steps (1, 2, 2.5, 5 × 10^k), four of them, with a little headroom above the leader
    const step = (() => { const raw = max * 1.08 / 4; if (!(raw > 0)) return 0; const p = Math.pow(10, Math.floor(Math.log10(raw)));
      const st = [1, 2, 2.5, 5, 10].map(f => f * p).find(v => v >= raw);
      return m.count ? Math.max(1, Math.ceil(st)) : st; })();   // whole numbers for counts
    const top = max > 0 ? step * 4 : 1, x = i => L + (n === 1 ? iw : iw * i / (n - 1)), y = v => T + ih - ih * v / top;
    const grid = [0, .25, .5, .75, 1].map(f => `<line x1="${L}" x2="${L + iw}" y1="${(T + ih * (1 - f)).toFixed(1)}" y2="${(T + ih * (1 - f)).toFixed(1)}" class="rc-grid${f === 0 ? " base" : ""}"/>`
      + (max > 0 && f > 0 ? `<text x="${W - 2}" y="${(T + ih * (1 - f) + 3).toFixed(1)}" class="rc-ax" text-anchor="end">${esc(m.axis(top * f, step))}</text>` : "")).join("");
    const ticks = [0, Math.floor((n - 1) / 2), n - 1].map(i => `<text x="${x(i).toFixed(1)}" y="${H - 6}" class="rc-ax" text-anchor="${i === 0 ? "start" : i === n - 1 ? "end" : "middle"}">${esc(dayLabel(rd.days[i]))}</text>`).join("");
    // leader last, so its line sits on top
    const order = rd.lines.map((l, i) => i).sort((a, b) => (rd.lines[a].total ?? -1) - (rd.lines[b].total ?? -1));
    const defs = rd.lines.map((l, i) => `<linearGradient id="rcg${i}" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="${l.hue[0]}"/><stop offset="1" stop-color="${l.hue[1]}"/></linearGradient>
      <linearGradient id="rcf${i}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${l.hue[1]}" stop-opacity=".28"/><stop offset="1" stop-color="${l.hue[1]}" stop-opacity="0"/></linearGradient>`).join("");
    const leader = rd.lines.reduce((b, l) => l.total != null && (b == null || l.total > b.total) ? l : b, null);
    const paths = order.map(i => {
      const l = rd.lines[i];
      // a step line: running totals only change on days with activity
      const d = "M" + l.cum.map((v, k) => (k ? `H${x(k).toFixed(1)}V${y(v).toFixed(1)}` : `${x(0).toFixed(1)},${y(v).toFixed(1)}`)).join("");
      if (l.total == null) return `<path d="M${L},${T + ih}H${L + iw}" class="rc-idle" style="stroke:${l.hue[0]}"/>`;
      const area = `${d}V${T + ih}H${x(0).toFixed(1)}Z`, ex = x(n - 1), ey = y(l.cum[n - 1]);
      return `${l === leader ? `<path d="${area}" fill="url(#rcf${i})" class="${animate ? "rc-fade" : ""}"/>` : ""}
        <path d="${d}" class="rc-line${animate ? " rc-draw" : ""}" stroke="url(#rcg${i})" pathLength="1" filter="url(#rcglow)"/>
        <circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="3.6" fill="${l.hue[1]}" style="color:${l.hue[1]}" class="rc-dot${animate ? " rc-fade" : ""}"/>
        <circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="3.6" fill="none" stroke="${l.hue[1]}" class="rc-ping"/>`;
    }).join("");
    const empty = !leader ? `<text x="${L + iw / 2}" y="${T + ih / 2 - 4}" text-anchor="middle" class="rc-empty">${esc(m.none)} recorded</text>
      <text x="${L + iw / 2}" y="${T + ih / 2 + 14}" text-anchor="middle" class="rc-empty2">${esc(dayLabel(rd.start))} – ${esc(dayLabel(rd.end))}</text>` : "";
    return `<svg class="rc-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Running ${esc(m.label.toLowerCase())} ${rd.focus ? "for " + esc(rd.focus.short) + (rd.lines.length > 1 ? ", total and per store" : "") : "per app"}, ${esc(dayLabel(rd.start))} to ${esc(dayLabel(rd.end))}">
      <defs>${defs}<filter id="rcglow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
      ${grid}${ticks}${paths}${empty}
      <g class="rc-cross" hidden><line class="rc-vline" y1="${T}" y2="${T + ih}"/></g>
      <rect class="rc-hit" x="${L}" y="${T}" width="${iw}" height="${ih}" fill="transparent"/></svg>`;
  }

  function raceStandings(rd, metric, storeKey = "all", view = "all") {
    const m = RACE_METRIC[metric];
    const sum = rd.lines.reduce((s, l) => s + (l.total || 0), 0);
    const ranked = rd.lines.filter(l => l.total != null).sort((a, b) => b.total - a.total);
    const idle = rd.lines.filter(l => l.total == null);
    const idleRow = idle.length ? `<li class="rs-idle">${idle.map(l => `<span style="--h1:${l.hue[0]}"><i></i>${esc(l.short)}</span>`).join("")}
      <small>${esc(m.none)} in imported store reports for this period</small></li>` : "";
    return ranked.map((l, i) => {
      const share = sum > 0 ? l.total / sum : 0;
      const delta = l.prev == null ? `<em class="new">none in the previous ${rd.days.length} days</em>`
        : l.prev === 0 ? "" : (() => { const ch = (l.total - l.prev) / Math.abs(l.prev); return `<em class="${ch >= 0 ? "up" : "down"}">${ch >= 0 ? "▲" : "▼"} ${pct(Math.abs(ch), 0)} vs previous ${rd.days.length} days</em>`; })();
      return `<li class="rs${view === l.app_id ? " on" : ""}" data-pick="${esc(l.app_id)}" style="--h1:${l.hue[0]};--h2:${l.hue[1]};--w:${(share * 100).toFixed(1)}%">
        <span class="rs-rank">${i + 1}</span>
        <div class="rs-main"><div class="rs-top"><b>${esc(l.short)}</b>${l.extra ? `<small class="rs-tag">tracked, not managed</small>` : ""}<span class="rs-v">${esc(m.fmt(l.total))}</span></div>
          <div class="rs-bar"><i></i></div>
          <div class="rs-sub">${pct(share, 0)} of the total${delta ? " · " : ""}${delta}</div>
          ${storeKey === "all" ? `<div class="rs-split">${Object.keys(STORE_NAME).map(k => `<span style="--sh:${STORE_HUE[k]}"><i></i>${STORE_NAME[k]} <b>${l.byStore[k] != null ? esc(m.fmt(l.byStore[k])) : "—"}</b></span>`).join("")}</div>` : ""}</div></li>`;
    }).join("") + idleRow;
  }

  // the one-glance summary in the App Race header, shown while the section is folded
  function raceBrief(rd, st, cmp) {
    const el = $("raceBrief"); if (!el) return;
    const m = RACE_METRIC[st.metric], lead = rd.lines.filter(l => l.total != null).sort((a, b) => b.total - a.total)[0];
    const t = rd.storeTotals, imported = k => (cmp.stores || []).includes(k);
    const val = k => t[k] != null ? `<b>${esc(m.fmt(t[k]))}</b>` : `<b class="nil">${k === "google_play" && rd.late.length ? "NOT REPORTED" : imported(k) ? "NONE" : "NOT IMPORTED"}</b>`;
    const scope = `${m.label.toLowerCase()} · ${st.range} days${st.store !== "all" ? " · " + STORE_NAME[st.store] : ""}`;
    el.innerHTML = `<div class="idr"><span>Leader</span>${lead ? `<b style="color:${lead.hue[1]}">${esc(lead.short)} · ${esc(m.fmt(lead.total))}</b>` : `<b class="nil">${esc(m.none.toUpperCase())}</b>`}</div>
      <div class="idr"><span>App Store</span>${val("apple_app_store")}</div>
      <div class="idr"><span>Google Play</span>${val("google_play")}</div>
      <div class="idnote">${esc(scope)}</div>`;
  }

  function mountRace(d, animate) {
    const host = $("race"); if (!host || !d.compare) return;
    const cmp = d.compare, st = {metric: "proceeds", range: 30, store: "all", ...store.get("adbot-race", {})};
    if (![7, 30, 90].includes(+st.range)) st.range = 30;
    if (!RACE_METRIC[st.metric]) st.metric = "proceeds";
    if (!RACE_STORES.some(([k]) => k === st.store)) st.store = "all";
    const apps = d.apps.map(a => ({app_id: a.app_id, name: a.name})).concat((cmp.extra_apps || []).map(a => ({...a, extra: true})));
    const rd = raceData(cmp, apps, st.metric, st.range, st.store);
    // graph selector: "all" = every app on one chart; an app_id = that app's own graph
    const views = ["all", ...apps.map(a => a.app_id)];
    if (!views.includes(st.view)) st.view = "all";
    const shown = st.view === "all" ? rd : raceFocus(rd, st.view, st.store);
    const hasPlay = (cmp.stores || []).includes("google_play");
    raceBrief(rd, st, cmp);
    const seg = (key, opts) => `<div class="rc-seg" role="group">${opts.map(([v, t]) => `<button type="button" data-${key}="${v}" aria-pressed="${String(st[key]) === String(v)}">${t}</button>`).join("")}</div>`;
    const nameOf = v => v === "all" ? "All apps" : (rd.lines.find(l => l.app_id === v) || {}).short || v;
    const next = views[(views.indexOf(st.view) + 1) % views.length];
    const viewBar = `<div class="rc-viewrow"><div class="rc-views" role="group" aria-label="Graph">${views.map(v => {
        const l = rd.lines.find(x => x.app_id === v);
        return `<button type="button" data-view="${esc(v)}" aria-pressed="${st.view === v}"${l ? ` style="--h1:${l.hue[0]};--h2:${l.hue[1]}"` : ""}>${l ? "<i></i>" : ""}${esc(nameOf(v))}</button>`;
      }).join("")}</div><button type="button" class="rc-more" data-view="${esc(next)}" aria-label="Next graph: ${esc(nameOf(next))}">More ›</button></div>`;
    host.innerHTML = `<div class="rc-ctl">${seg("metric", Object.entries(RACE_METRIC).map(([k, v]) => [k, v.label]))}${seg("range", [[7, "7 days"], [30, "30 days"], [90, "90 days"]])}${seg("store", RACE_STORES)}</div>
      ${viewBar}
      ${shown.focus ? `<div class="rc-focus" style="--h1:${shown.focus.hue[0]};--h2:${shown.focus.hue[1]}"><b>${esc(shown.focus.short)}</b><span>${shown.focus.total != null ? esc(RACE_METRIC[st.metric].fmt(shown.focus.total)) : esc(RACE_METRIC[st.metric].none)}</span><small>${st.range} days${st.store !== "all" ? " · " + STORE_NAME[st.store] : ""}</small></div>
        ${shown.lines.length > 1 ? `<div class="rc-key">${shown.lines.map(l => `<span style="--h1:${l.hue[0]};--h2:${l.hue[1]}"><i></i>${esc(l.short)}</span>`).join("")}</div>` : ""}` : ""}
      <div class="rc-stage"><div class="rc-read" aria-live="polite" hidden></div>${raceSvg(shown, st.metric, animate)}</div>
      ${st.store === "all" ? raceDuel(shown, st.metric, cmp) : ""}
      <ol class="rs-list">${raceStandings(rd, st.metric, st.store, st.view)}</ol>
      <p class="rc-note">Running totals from App Store${hasPlay ? " and Google Play" : ""} reports${cmp.estimated ? ", estimated until the stores' finance reports settle" : ""}. ${cmp.apple_confirmed_through ? `Apple has confirmed sales through ${esc(dayLabel(cmp.apple_confirmed_through))}. ` : ""}${shown.late.length ? `<b>Not in Proceeds yet: ${esc(money(shown.late.reduce((t, a) => t + a.gross, 0)))} of Google Play sales, before Google's fee.</b> Google's monthly earnings report hasn't been imported. ` : ""}${!hasPlay ? "Google Play figures appear once its reports import. " : ""}${st.metric === "downloads" ? "Downloads are first-time downloads on the App Store and daily user installs on Google Play. " : ""}${st.metric === "proceeds" ? "Proceeds in USD only" + (cmp.other_currency_rows ? ` (${num(cmp.other_currency_rows)} rows in other currencies left out)` : "") + ". " : ""}${st.metric === "paid" ? "Free trials aren't counted as paid. " : ""}${(cmp.extra_apps || []).length ? "VitalSync is compared here but isn't run by the ad bot." : ""}</p>`;
    host.querySelectorAll("[data-metric]").forEach(b => b.onclick = () => { store.set("adbot-race", {...st, metric: b.dataset.metric}); mountRace(d, true); });
    host.querySelectorAll("[data-range]").forEach(b => b.onclick = () => { store.set("adbot-race", {...st, range: +b.dataset.range}); mountRace(d, true); });
    host.querySelectorAll("[data-store]").forEach(b => b.onclick = () => { store.set("adbot-race", {...st, store: b.dataset.store}); mountRace(d, true); });
    // pick a graph from the selector, "More ›" (next graph), or by tapping an app in the standings
    const pick = v => { store.set("adbot-race", {...st, view: v}); mountRace(d, true); };
    host.querySelectorAll("[data-view]").forEach(b => b.onclick = () => pick(b.dataset.view));
    host.querySelectorAll("[data-pick]").forEach(li => li.onclick = () => pick(st.view === li.dataset.pick ? "all" : li.dataset.pick));
    // scrub: drag or hover across the chart to read every app's running total on that day
    const svg = host.querySelector(".rc-svg"), hit = svg.querySelector(".rc-hit"), cross = svg.querySelector(".rc-cross"), vline = svg.querySelector(".rc-vline"), read = host.querySelector(".rc-read");
    const m = RACE_METRIC[st.metric], n = shown.days.length;
    if (!shown.lines.some(l => l.total != null)) return;
    const show = ev => {
      const box = hit.getBoundingClientRect(); if (!box.width) return;
      const f = Math.min(1, Math.max(0, (ev.clientX - box.left) / box.width)), k = Math.round(f * (n - 1));
      const vx = +hit.getAttribute("x") + (+hit.getAttribute("width")) * (n === 1 ? 1 : k / (n - 1));
      vline.setAttribute("x1", vx); vline.setAttribute("x2", vx); cross.hidden = false; read.hidden = false;
      read.innerHTML = `<b>${esc(dayLabel(shown.days[k]))}</b>${[...shown.lines].filter(l => l.total != null).sort((a, b) => b.cum[k] - a.cum[k]).map(l => `<span style="--h:${l.hue[1]}"><i></i>${esc(l.short)} <em>${esc(m.fmt(l.cum[k]))}</em></span>`).join("")}`;
    };
    const hide = () => { cross.hidden = true; read.hidden = true; };
    hit.addEventListener("pointermove", show); hit.addEventListener("pointerdown", show);
    hit.addEventListener("pointerleave", hide); hit.addEventListener("pointercancel", hide);
  }

  async function viewRevenue(my) {
    const [d, bk] = await Promise.all([api("/api/revenue"), api("/api/books?days=30&app=all").catch(() => null)]); if (my !== seq) return;
    const bt = (bk && bk.totals) || null;
    const booksFold = bk ? `<details class="fold hx-fold" id="bookRevFold" ${store.get("adbot-bookrev-open", true) ? "open" : ""}>
        <summary class="hx-h"><span>📚 BOOKS · AMAZON</span><small>${bk.status === "on" ? "last 30 days · from Amazon Ads" : bk.status === "error" ? "not connecting" : "off"}</small><i class="chev" aria-hidden="true"></i></summary>
        ${bk.status !== "on" ? `<div class="banner ${bk.status === "error" ? "bad" : "warn"}">${esc(bk.setup || "Amazon Ads isn't connected yet.")}</div>` : `<div class="kpis">
          <div class="kpi"><div class="k">Book sales</div><div class="v">${bt ? money(bt.sales) : "—"}</div><div class="d">${bt ? num(bt.orders) + " orders from ads" : "no data yet"}</div></div>
          <div class="kpi"><div class="k">KENP pages</div><div class="v">${(bk.campaigns || []).some(c => c.kenp_pages != null) ? num((bk.campaigns || []).reduce((s, c) => s + (c.kenp_pages || 0), 0)) : "—"}</div><div class="d">Kindle Unlimited reads</div></div>
          <div class="kpi"><div class="k">Ad spend</div><div class="v">${bt ? money(bt.spend) : "—"}</div><div class="d">${bk.budget ? `month ${money(bk.budget.mtd)} of ${money(bk.budget.budget)}` : "&nbsp;"}</div></div>
          <div class="kpi"><div class="k">Return on ad spend</div><div class="v">${bt && bt.spend ? (bt.sales / bt.spend).toFixed(2) + "x" : "—"}</div><div class="d">sales ÷ ad spend</div></div></div>
          <p class="sx-check-note">These are sales Amazon credits to your ads, at the price readers paid, not your KDP royalty. Organic book sales and royalties are in your KDP reports, which AdBot can't read yet.${bk.data_through ? ` Data through ${esc(bk.data_through)}.` : ""}</p>`}
      </details>` : "";
    const isStore = s => s.platform === "apple_app_store" || s.platform === "google_play";
    const stores = d.sources.filter(isStore), ads = d.sources.filter(s => !isStore(s));
    const anyStore = stores.some(s => srcState(s) === "on");
    const lastSync = stores.map(s => s.last_success).filter(Boolean).sort().pop();
    const tile = (k, hue, sub) => `<div class="hx-tile" style="--hue:${hue}"><div class="hx-k">${k}</div><div class="hx-v">UNAVAILABLE</div>
        <svg class="hx-spark" viewBox="0 0 120 26" preserveAspectRatio="none" aria-hidden="true"><path d="M0 20H120" stroke-dasharray="3 4"/></svg><div class="hx-d">${esc(sub)}</div><i class="scan"></i></div>`;
    const node = (label, st, sub) => `<div class="pn ${st}"><b>${label}</b><small>${sub}</small></div>`;
    const wire = st => `<div class="pw ${st}"><i></i></div>`;
    // Google Play: product sync and report sync are shown separately (revenue/google_play.py report_state)
    const REP_CLS = {ok_imported: "ok", ok_empty: "ok", not_configured: "warn", never_checked: "nil", access_denied: "bad", not_found: "bad", error: "bad"};
    const repBlock = s => { const r = s.reports; const bad = REP_BAD.includes(r.state);
      return `<div class="rep">
        <div class="idr"><span>Products</span><b class="${s.products_last_success ? "ok" : "nil"}">${s.products_last_success ? esc(when(s.products_last_success)) : "NEVER"}</b></div>
        <div class="idr"><span>Reports</span><b class="${REP_CLS[r.state] || "warn"}">${esc((r.text || r.state).toUpperCase())}</b></div>
        ${r.last_attempt ? `<div class="idnote">Last attempt ${esc(when(r.last_attempt))} · last success ${esc(when(r.last_success))}${bad && r.next_try ? ` · next automatic try ${esc(when(r.next_try))}` : ""}</div>` : ""}
        ${bad && r.message ? `<div class="src-err">${esc(String(r.message).split(" | ")[0])}</div>` : ""}
        ${r.retry_requested_at ? `<div class="idnote">Retry queued for the next scheduled run</div>`
          : (bad || r.state === "never_checked") ? `<button class="hx-btn" type="button" data-retry-play style="--h1:#00E5A3;margin-top:8px">Retry reports</button>` : ""}
      </div>`; };
    const srcCard = s => { const st = srcState(s); const sh = s.shared || {}; return `<div class="src ${st}" style="--hue:${PLAT_HUE[s.platform] || "#00C2FF"}">
        <div class="src-top"><span class="led"></span><b>${esc(PLAT[s.platform] || s.name)}</b>${sh.state ? stateChip(sh) : `<span class="chip ${st}">${STATE_TXT[st]}</span>`}</div>
        <div class="src-meta">LAST SYNC <b>${when(s.last_success)}</b>${s.period_end ? ` · DATA TO ${esc(String(s.period_end).slice(0, 10))}` : ""}</div>
        ${s.last_status === "failed" && s.last_message ? `<div class="src-err">${esc(s.last_message)}</div>` : s.status === "error" && s.last_error ? `<div class="src-err">${esc(s.last_error)}</div>` : ""}
        ${s.last_status === "partial" && s.last_message ? `<div class="src-warn">${esc(String(s.last_message).split(" | ")[0])}</div>` : ""}
        ${s.reports ? repBlock(s) : ""}
        ${s.credentials.missing.length ? `<details><summary>Setup · ${s.credentials.missing.length} Render setting${s.credentials.missing.length > 1 ? "s" : ""} needed</summary>${s.credentials.missing.map(v => `<code>${esc(v)}</code>`).join("")}</details>` : ""}</div>`; };
    const idRow = (label, val, empty = "NOT SET") => `<div class="idr"><span>${label}</span><b class="${val ? "" : "nil"}">${val ? esc(val) : empty}</b></div>`;
    // result of "Check store IDs" (revenue/store_check.py)
    const CHK = {verified: ["ok", "VERIFIED ✓"], mismatch: ["bad", "MISMATCH"], not_found: ["bad", "NOT FOUND"],
                 no_access: ["warn", "NO ACCESS"], no_keys: ["warn", "NEEDS KEY"], error: ["bad", "ERROR"]};
    const STORE_STATE = {READY_FOR_SALE: "Live", READY_FOR_DISTRIBUTION: "Live", PREPARE_FOR_SUBMISSION: "Not submitted",
                 WAITING_FOR_REVIEW: "Waiting for review", IN_REVIEW: "In review", PENDING_DEVELOPER_RELEASE: "Approved, not released",
                 PENDING_APPLE_RELEASE: "Approved, releasing", PROCESSING_FOR_APP_STORE: "Processing", REJECTED: "Rejected",
                 METADATA_REJECTED: "Metadata rejected", DEVELOPER_REJECTED: "Pulled from review", INVALID_BINARY: "Invalid build",
                 REMOVED_FROM_SALE: "Removed from sale", DEVELOPER_REMOVED_FROM_SALE: "Removed from sale", NO_VERSION: "No version yet",
                 in_play_console: "In Play Console"};
    const hhmm = t => new Date(t + (String(t).endsWith("Z") ? "" : "Z")).toLocaleTimeString("en-US", {hour: "numeric", minute: "2-digit"});
    const checkRows = (l, hasId) => {
      if (!hasId) return idRow("Check", null, "ENTER IDS FIRST");
      if (l.check_requested_at) return `<div class="idr"><span>Check</span><b class="warn">QUEUED</b></div><div class="idnote">Runs on the next scheduled run${l.check_result ? ` · last: ${esc((CHK[l.check_result] || [])[1] || l.check_result)}` : ""}</div>`;
      if (!l.check_result) return idRow("Check", null, "NOT CHECKED");
      const [cls, txt] = CHK[l.check_result] || ["warn", l.check_result.toUpperCase()];
      const st = l.publication_status && l.publication_status !== "unknown" && l.publication_status !== "not_found" ? (STORE_STATE[l.publication_status] || l.publication_status) : null;
      return `<div class="idr"><span>Check</span><b class="${cls}">${txt}</b></div>${st ? idRow("Store", st) : ""}
        <div class="idnote">${esc(l.check_detail || "")}${l.status_checked_at ? ` · ${esc(when(l.status_checked_at))}` : ""}</div>`;
    };

    $("view").innerHTML = `<div class="rev">
      <section class="hero">
        <div class="hero-txt">
          <div class="eyebrow"><span class="pulse ${anyStore ? "on" : ""}"></span>REVENUE COMMAND</div>
          <h2>${anyStore ? "Store feeds online" : "Awaiting store feeds"}</h2>
          <p>${d.has_revenue_data ? "Figures below come from imported store reports." : "Every figure reads <b>Unavailable</b> until App Store Connect and Google Play reports are imported. Never a fake $0."}</p>
          <div class="hero-meta"><span>LAST SYNC <b>${when(lastSync)}</b></span><span>MODE <b>${d.dry_run ? "READ-ONLY" : "LIVE"}</b></span></div>
        </div>
        ${readinessRing(d.sources)}
      </section>

      <div class="hx-h"><span>DATA PIPELINE</span><small>live status</small></div>
      <div class="pipe">
        <div class="pcol">${stores.map(s => node(esc(PLAT[s.platform]), srcState(s), STATE_TXT[srcState(s)])).join("")}</div>
        ${wire(anyStore ? "on" : "off")}
        ${node("Revenue DB", "on", "19 tables ready")}
        ${wire(d.has_revenue_data ? "on" : "off")}
        ${node("Dashboard", d.has_revenue_data ? "on" : "keys", d.has_revenue_data ? "live" : "waiting")}
      </div>

      <div class="hx-grid">
        ${tile("YESTERDAY", "#00C2FF", "App Store + Google Play")}
        ${tile("LAST 30 DAYS", "#00E5A3", "gross sales")}
        ${tile("MONTH TO DATE", "#E024C3", "estimated proceeds")}
        ${tile("AD SPEND · MONTH", "#FFB020", "ad accounts not synced")}
      </div>

      <details class="fold hx-fold" id="raceFold" ${store.get("adbot-race-open", true) ? "open" : ""}>
        <summary class="hx-h"><span>APP RACE</span><small>running totals</small><i class="chev" aria-hidden="true"></i><div class="rc-brief" id="raceBrief"></div></summary>
        <section class="race" id="race"></section>
      </details>

      <div class="hx-h"><span>STORE FEEDS</span><small>read-only</small></div>
      <div class="src-grid">${stores.map(srcCard).join("")}</div>

      <div class="hx-h withbtn"><span>APPS</span><small>${d.apps.length} registered</small><button class="hx-btn" type="button" id="checkIds" style="--h1:#00C2FF">Check store IDs</button></div>
      <div class="appgrid">${d.apps.map(a => {
        const ios = a.listings.apple_app_store || {}, and = a.listings.google_play || {};
        const [h1, h2] = APP_HUE[a.app_id] || ["#00C2FF", "#E024C3"];
        const live = new Set(a.products.filter(p => p.verified).map(p => p.platform + ":" + p.plan_code));
        const prods = [...a.products].filter(p => p.verified || !live.has(p.platform + ":" + p.plan_code)).sort((x, y) => Object.keys(PLAN).indexOf(x.plan_code) - Object.keys(PLAN).indexOf(y.plan_code));
        const price = p => { const pr = (p.prices || []).find(x => x.currency === "USD" && x.territory === "US") || (p.prices || []).find(x => x.currency === "USD"); return pr ? +pr.amount : null; };
        const max = Math.max(1, ...prods.map(price).filter(v => v != null));
        const openApps = store.get("adbot-apps-open", {});
        const okIos = !!(ios.apple_app_id && ios.bundle_id), okAnd = !!and.package_name;
        const verified = prods.filter(p => p.verified).length;
        const brief = `${okIos ? "iOS ✓" : "iOS IDs missing"} · ${okAnd ? "Android ✓" : "Android ID missing"} · ${prods.length} plan${prods.length === 1 ? "" : "s"}${verified ? ` (${verified} ✓)` : ""}`;
        return `<article class="appx" style="--h1:${h1};--h2:${h2}"><details class="appfold" data-app="${esc(a.app_id)}" ${openApps[a.app_id] ? "open" : ""}>
          <summary><header><div><div class="appx-name">${esc(a.name)}</div><div class="appx-sub">AD BOT · ${esc(a.bot_app_name || "—")}</div>
              <div class="appx-brief">${esc(brief)}</div></div>
            <span class="appx-right"><button class="hx-btn" type="button" data-edit="${esc(a.app_id)}">Edit IDs</button><i class="chev" aria-hidden="true"></i></span></header></summary>
          <div class="ptable-wrap"><table class="ptable"><caption>Plans and prices <small>US storefront · USD</small></caption>
            <thead><tr><th scope="col">Plan</th><th scope="col">iOS price</th><th scope="col">Android price</th><th scope="col">Product status</th></tr></thead>
            <tbody>${planRows(a).map(r => `<tr><th scope="row">${esc(r.label)}${r.sub ? `<small>${esc(r.sub)}</small>` : ""}</th>
              <td>${r.ios}</td><td>${r.and}</td><td class="pstat">${r.status}</td></tr>`).join("")}</tbody></table></div>
          <p class="pnote">Identity = the store confirmed the product exists · Price = read from the store (reference = your price list, not a store price) · Availability = as the store reports it.</p>
          <details class="diag"><summary>Store IDs and checks</summary>
          <div class="ids">
            <div class="idcol"><div class="idh">App Store</div>${idRow("Apple ID", ios.apple_app_id)}${idRow("Bundle", ios.bundle_id)}${checkRows(ios, !!ios.apple_app_id)}</div>
            <div class="idcol"><div class="idh">Google Play</div>${idRow("Package", and.package_name)}${checkRows(and, !!and.package_name)}</div>
          </div></details>
          <form class="idform" data-app="${esc(a.app_id)}" hidden>
            <div class="field"><label>Apple ID<small>App Store Connect → App Information</small></label><input type="text" name="apple_app_id" inputmode="numeric" value="${esc(ios.apple_app_id || "")}" placeholder="1234567890"></div>
            <div class="field"><label>Bundle ID</label><input type="text" name="bundle_id" autocapitalize="off" value="${esc(ios.bundle_id || "")}" placeholder="com.example.app"></div>
            <div class="field"><label>Play package</label><input type="text" name="package_name" autocapitalize="off" value="${esc(and.package_name || "")}" placeholder="com.example.app"></div>
            <button class="btn primary block" type="submit">Save IDs</button>
          </form>
          </details></article>`; }).join("")}</div>

      ${booksFold}
      <details class="fold hx-fold" id="adsFold" ${store.get("adbot-adplat-open", false) ? "open" : ""}>
        <summary class="hx-h"><span>AD PLATFORMS</span><small>${ads.filter(x => srcState(x) === "on").length}/${ads.length} linked${ads.some(x => srcState(x) === "err") ? " · " + ads.filter(x => srcState(x) === "err").length + " error" : ""}</small><i class="chev" aria-hidden="true"></i></summary>
        <div class="src-grid two">${ads.map(srcCard).join("")}</div>
      </details>
      <p class="hx-foot">READ-ONLY · NOTHING HERE CHANGES STORE PRODUCTS, PRICES OR PURCHASES</p>
    </div>`;
    mountRace(d, store.get("adbot-race-open", true));
    if ($("bookRevFold")) $("bookRevFold").addEventListener("toggle", e => store.set("adbot-bookrev-open", e.target.open));
    document.querySelectorAll("[data-edit]").forEach(b => b.onclick = e => {
      e.preventDefault(); e.stopPropagation();   // the button sits in the card header: don't also fold/unfold the card
      const f = document.querySelector(`.idform[data-app="${b.dataset.edit}"]`); f.hidden = !f.hidden; b.textContent = f.hidden ? "Edit IDs" : "Close";
      const card = b.closest("details"); if (!f.hidden && card) card.open = true;
    });
    document.querySelectorAll("[data-retry-play]").forEach(b => b.onclick = async () => {
      b.disabled = true;
      try { const r = await api("/api/revenue/retry-play-reports", {method: "POST"}); toast(`Report retry queued for the scheduled job (${hhmm(r.next_run)}). Products aren't re-synced.`); load(false, true); }
      catch (err) { if (err.message !== "signin") toast(err.message); b.disabled = false; }
    });
    const cb = $("checkIds"); if (cb) cb.onclick = async () => {
      cb.disabled = true; cb.textContent = "Checking…";
      const NAME = {apple_app_store: "App Store", google_play: "Google Play"};
      try {
        const r = await api("/api/revenue/check-ids", {method: "POST"});
        const parts = Object.entries(r.checked || {}).map(([p, c]) => `${NAME[p]}: ${Object.entries(c).map(([k, n]) => `${n} ${(CHK[k] || [, k])[1].replace(" ✓", "").toLowerCase()}`).join(", ")}`);
        const q = Object.keys(r.queued || {}).map(p => NAME[p]);
        if (q.length) parts.push(`${q.join(" + ")} queued for the scheduled job (${hhmm(r.next_run)})`);
        toast(parts.join(" · ") || "Checked."); load(false, true);
      } catch (err) { if (err.message !== "signin") toast(err.message); cb.disabled = false; cb.textContent = "Check store IDs"; }
    };
    const af = $("adsFold"); if (af) af.addEventListener("toggle", () => store.set("adbot-adplat-open", af.open));
    // App Race folds; opening it replays the draw-in so the lines aren't already settled out of sight
    const rf = $("raceFold"); if (rf) rf.addEventListener("toggle", () => { store.set("adbot-race-open", rf.open); if (rf.open) mountRace(d, true); });
    document.querySelectorAll("details.appfold").forEach(dd => dd.addEventListener("toggle", () => {
      const m = store.get("adbot-apps-open", {}); m[dd.dataset.app] = dd.open; store.set("adbot-apps-open", m);
    }));
    document.querySelectorAll(".idform").forEach(f => f.onsubmit = async e => {
      e.preventDefault(); const btn = f.querySelector("button"); btn.disabled = true; const val = n => f.elements[n].value.trim();
      try {
        await api("/api/revenue/listing", {method: "POST", body: JSON.stringify({app_id: f.dataset.app, platform: "apple_app_store", fields: {apple_app_id: val("apple_app_id"), bundle_id: val("bundle_id")}})});
        await api("/api/revenue/listing", {method: "POST", body: JSON.stringify({app_id: f.dataset.app, platform: "google_play", fields: {package_name: val("package_name")}})});
        toast("Saved."); load(false, true);
      } catch (err) { if (err.message !== "signin") toast(err.message); } finally { btn.disabled = false; }
    });
  }

  /* ---------- Log ---------- */
  async function viewLog(my) {
    const d = await api("/api/log"); if (my !== seq) return;
    const t = x => x ? new Date(String(x).replace(" ", "T") + (String(x).endsWith("Z") ? "" : "Z")).toLocaleString("en-US", {month: "short", day: "numeric", hour: "numeric", minute: "2-digit"}) : "";
    const DS = {delivered: "ok", logged: "info", suppressed: "nil", failed: "bad", disabled: "nil"};
    const RES = {applied: "ok", reconciled_applied: "ok", simulated: "sim", failed: "bad", uncertain: "bad", reconciled_not_applied: "bad", already_done: "ok", skipped: "nil"};
    const sec = (id, title, n, body) => `<details class="fold" id="${id}" ${store.get("adbot-log-" + id, id === "lgDec") ? "open" : ""}><summary class="h">${title} <small>${n}</small><i class="chev" aria-hidden="true"></i></summary>${body}</details>`;
    $("view").innerHTML = `
      ${d.dry_run ? `<div class="banner warn"><b>Dry run.</b> Changes marked <b>Simulated</b> were never sent to an ad platform. Set DRY_RUN=false on the adbot-hourly job and choose Approval or Bounded automatic mode to allow live changes.</div>` : ""}
      ${sec("lgDec", "Decisions", d.decisions.length, `<div class="card list">${d.decisions.length ? d.decisions.map(x => `<div class="item"><div class="main"><div class="name">${esc(ACT[x.action] || x.action)}: ${esc(x.entity_name || "")}</div><div class="meta">${esc(SHORT[x.app] || x.app || "")} · ${esc(x.channel || "")} · ${esc(KIND[x.kind] || x.kind)} · ${esc(x.reason || "")}${x.outcome && !String(x.outcome).startsWith("claim:") ? " · " + esc(x.outcome) : ""}</div></div><div class="right">${pchip(x.status)}<small>${t(x.outcome_at || x.created_at)}</small></div></div>`).join("") : `<div class="empty">No decisions yet.</div>`}</div>`)}
      ${sec("lgEx", "Executions", d.executions.length, `<div class="card list">${d.executions.length ? d.executions.map(x => `<div class="item"><div class="main"><div class="name">${esc(ACT[x.action] || x.action)}: ${esc(x.entity_name || "")}</div><div class="meta">${esc(x.channel)} · ${x.mode === "live" ? "live" : "simulated"}${x.error ? ` · <span style="color:var(--red)">${esc(x.error)}</span>` : ""}</div></div><div class="right"><span class="schip ${RES[x.result] || "nil"}">${esc(String(x.result).replace(/_/g, " "))}</span><small>${t(x.attempted_at)}</small></div></div>`).join("") : `<div class="empty">Nothing executed yet.</div>`}</div>`)}
      ${sec("lgAl", "Alerts", d.alerts.length, `<div class="card list">${d.alerts.length ? d.alerts.map(a => `<div class="item sev-${SEV[a.severity] || "info"}"><div class="main"><div class="name">${esc(a.title)}</div><div class="meta">${esc(a.category)} · via ${esc(a.transport || "—")}${a.error ? ` · <span style="color:var(--red)">${esc(a.error)}</span>` : ""}</div></div><div class="right"><span class="schip ${DS[a.delivery_status] || "nil"}">${esc(a.delivery_status)}</span><small>${t(a.created_at)}</small></div></div>`).join("") : `<div class="empty">No alerts yet.</div>`}</div>`)}
      ${sec("lgAu", "Audit trail", d.audit.length, `<div class="card list">${d.audit.length ? d.audit.map(a => `<div class="item"><div class="main"><div class="name">${esc(a.action)}</div><div class="meta">${esc(a.actor)}${a.target ? " · " + esc(a.target) : ""}${a.detail ? " · " + esc(String(a.detail).slice(0, 180)) : ""}</div></div><div class="right"><small>${t(a.ts)}</small></div></div>`).join("") : `<div class="empty">No audit entries.</div>`}</div>`)}
      ${d.actions.length ? sec("lgOld", "Earlier bot log", d.actions.length, `<div class="card list">${d.actions.map(x => `<div class="item"><span class="badge ${x.kind === "pause" ? "warn" : "info"}" style="margin-top:2px">${esc(x.kind)}</span><div class="main"><div class="name">${esc(x.keyword || x.entity_key || "")}</div><div class="meta">${esc(SHORT[x.app] || x.app || "")} · ${esc(x.channel || "")} · ${esc(x.detail || "")}${x.error ? ` · <span style="color:var(--red)">${esc(x.error)}</span>` : ""}</div></div><div class="right"><small>${t(x.ts)}</small>${x.applied ? "done" : x.dry_run ? "would" : "—"}</div></div>`).join("")}</div>`) : ""}`;
    document.querySelectorAll("#view details.fold").forEach(f => f.addEventListener("toggle", () => store.set("adbot-log-" + f.id, f.open)));
  }

  /* ---------- Studio (agent team) ---------- */
  // one colour per agent (17 evenly spaced hues; neighbours in the grid differ strongly)
  const AGC = {department_check: "#4BD5F0", spend_watch: "#F0844B", real_return: "#4B9AF0", winner_spotter: "#F0BE4B", change_review: "#4B60F0",
    review_miner: "#E8F04B", search_ad_watch: "#704BF0", competitor_ad_spy: "#AEF04B", customer_voice: "#AB4BF0", angle_writer: "#74F04B",
    ad_copy: "#E54BF0", listing_writer: "#4BF05D", test_budget: "#F04BC1", launch_drafter: "#4BF097", resizer: "#F04B87",
    creative_briefs: "#4BF0D1", morning_page: "#F04B4D", profit_tracker: "#F0D84B", outcome_tracker: "#4BB8F0", book_ads: "#F06A4B",
    watchdog: "#CC4BF0"};
  const AGE = {department_check: "🧠", spend_watch: "💸", real_return: "📈", winner_spotter: "🏆", change_review: "✅",
    review_miner: "⭐", search_ad_watch: "🔎", competitor_ad_spy: "🕵️", customer_voice: "🗣️", angle_writer: "🎯",
    ad_copy: "✍️", listing_writer: "🏷️", test_budget: "🧪", launch_drafter: "🚀", resizer: "📐",
    creative_briefs: "🎬", morning_page: "☀️", profit_tracker: "💰", outcome_tracker: "📊", book_ads: "📚", watchdog: "🐕"};
  const SKIND = {angle: "Angles", copy: "Ad copy", listing: "Listing text", draft: "Launch drafts", brief: "Creative briefs", voice: "Customer voice", book: "Books drafts"};
  const KORDER = ["angle", "copy", "draft", "brief", "book", "listing", "voice"];
  const VERD = {better: ["BETTER", "ok"], worse: ["WORSE", "bad"], flat: ["FLAT", "nil"], not_used: ["NOT ADDED YET", "warn"], no_data: ["NO DATA", "nil"]};
  function checklistHtml(it) {
    const steps = it.checklist || [];
    if (!steps.length) return "";
    const done = store.get("adbot-chk-" + it.item_id, []);
    return `<details class="sx-check" ${it.status === "approved" ? "open" : ""}><summary>🧭 APPLY IT YOURSELF · ${steps.length} STEPS <small>${done.length}/${steps.length} done</small></summary>
      <ol>${steps.map((st, i) => `<li class="${done.includes(i) ? "done" : ""}"><label><input type="checkbox" data-chk="${i}" ${done.includes(i) ? "checked" : ""}>
        <span class="sx-plat">${esc(st.platform)}</span> <b>${esc(st.step)}</b></label>${st.detail ? `<p>${esc(st.detail)}</p>` : ""}
        ${st.copy ? `<button class="btn sx-copy" data-copy="${esc(st.copy)}">Copy ${esc(String(st.copy).split("\n").filter(Boolean).length)} line(s)</button>` : ""}</li>`).join("")}</ol>
      <p class="sx-check-note">AdBot sends nothing. You do these steps in each platform's own tool.</p></details>`;
  }
  const outcomeChips = it => (it.outcomes || []).map(o => { const [l, c] = VERD[o.verdict] || [o.verdict, "nil"];
    return `<span class="schip ${c}" title="${esc(o.note || "")}">${o.days}D · ${esc(l)}</span>`; }).join(" ");
  const li = xs => (xs || []).map(x => `<li>${esc(x)}</li>`).join("");
  function studioBody(it) {
    const c = it.content || {};
    if (it.kind === "angle") return `<p class="st-p">${esc(c.promise)}</p><div class="meta">For: ${esc(c.audience || "—")} · evidence: ${esc((c.evidence || []).join(", "))}</div>`;
    if (it.kind === "voice") return ["likes", "complaints", "words_people_use"].map(k => (c[k] || []).length ? `<div class="st-h">${{likes: "Likes", complaints: "Complaints", words_people_use: "Words people use"}[k]}</div><ul class="st-l">${li(c[k].map(p => p.point))}</ul>` : "").join("");
    if (it.kind === "copy") {
      const m = c.meta || {}, g = c.google_app || {}, a = c.apple_ads || {};
      return `${m.primary_text ? `<div class="st-h">Meta</div><ul class="st-l">${li(m.primary_text)}${li((m.headline || []).map(h => "Headline: " + h))}${li((m.description || []).map(h => "Description: " + h))}</ul>` : ""}
        ${g.headline ? `<div class="st-h">Google App campaign</div><ul class="st-l">${li(g.headline.map(h => "Headline: " + h))}${li((g.description || []).map(h => "Description: " + h))}</ul>` : ""}
        ${a.keywords ? `<div class="st-h">Apple Ads keywords</div><p class="st-p">${esc(a.keywords.join(", "))}</p>` : ""}
        ${(c.dropped || []).length ? `<div class="meta">Dropped by the length check: ${esc(c.dropped.length)}</div>` : ""}`;
    }
    if (it.kind === "listing") return `<ul class="st-l">${c.app_store_promotional_text ? `<li>App Store promotional text: ${esc(c.app_store_promotional_text)}</li>` : ""}${c.play_short_description ? `<li>Google Play short description: ${esc(c.play_short_description)}</li>` : ""}</ul>`;
    if (it.kind === "draft") {
      const a = c.apple_ads || {}, m = c.meta || {}, g = c.google_app || {};
      return `<div class="banner warn st-b">${esc(c.launch)}</div>
        <div class="meta">Test budget: ${c.test_budget_daily != null ? money(c.test_budget_daily) + "/day" : "not set"}</div>
        <div class="st-h">Apple Ads${a.campaign ? " · " + esc(a.campaign.campaign) : ""}</div><p class="st-p">Add: ${esc((a.add_keywords || []).map(k => k.text).join(", ") || "—")}<br>Exclude: ${esc((a.add_negative_keywords || []).join(", ") || "—")}</p>
        <div class="st-h">Meta · ${esc((m.countries || []).join(", "))}</div><p class="st-p">${esc(m.primary_text || "—")}<br><b>${esc(m.headline || "")}</b></p>
        <div class="st-h">Google App campaign · ${esc((g.countries || []).join(", "))}</div><ul class="st-l">${li(g.headlines)}</ul>`;
    }
    if (it.kind === "brief") {
      const v = c.video || {};
      return `<div class="st-h">Images</div><ul class="st-l">${li((c.images || []).map(i => `${i.scene} · text: “${i.overlay}”`))}</ul>
        <div class="st-h">Video · ${esc(v.length_seconds || 15)} s</div><ul class="st-l">${li((v.scenes || []).map(s => `${s.seconds || ""}: ${s.shows || ""}${s.on_screen_text ? " · “" + s.on_screen_text + "”" : ""}`))}</ul>
        ${c.voiceover ? `<div class="st-h">Voiceover</div><p class="st-p">${esc(c.voiceover)}</p>` : ""}
        <div class="meta">${esc(c.generation || "")}</div>
        ${(it.mockups || []).length ? `<div class="st-h">Layout mockups <small>tap to open</small></div><div class="sx-mocks">${it.mockups.filter(m => m.shape === "1x1" || m.image === 0).map(m => {
          const u = `/api/studio/mockup?id=${encodeURIComponent(it.item_id)}&i=${m.image}&shape=${m.shape}`;
          return `<a href="${u}" target="_blank" rel="noopener" class="sx-mock s${m.shape}"><img src="${u}" alt="Mockup ${m.image + 1}, ${esc(m.label)}" loading="lazy"><small>#${m.image + 1} · ${esc(m.shape.replace("x", ":"))}</small></a>`; }).join("")}</div>` : ""}
        <details class="st-sizes"><summary>Sizes per placement</summary><ul class="st-l">${li((c.sizes || []).map(s => `${s.platform} · ${s.placement}: ${s.size} (${s.ratio})`))}</ul></details>`;
    }
    if (it.kind === "book") {
      const list = (o, tone) => Object.entries(o || {}).map(([camp, ts]) => `<div class="st-h">${esc(camp)}</div><p class="st-p">${ts.map(t => `<em class="sx-term ${tone}">${esc(t)}</em>`).join(" ")}</p>`).join("");
      return `<div class="banner warn st-b">${esc(c.launch || "Draft only")}</div>
        ${Object.keys(c.harvest || {}).length ? `<div class="st-h">➕ Add as exact keywords (sold a book)</div>${list(c.harvest, "good")}` : ""}
        ${Object.keys(c.negatives || {}).length ? `<div class="st-h">⛔ Add as negatives (many clicks, no sale)</div>${list(c.negatives, "bad")}` : ""}`;
    }
    return "";
  }
  function emptyReason(aw, claude) {
    const box = (t, m) => `<div class="sx-empty"><b>${t}</b>${m}</div>`;
    if (!aw) return box("WAITING FOR THE FIRST RUN", "The agents run with the scheduled job every 4 hours.");
    if (aw.status === "no Claude key") return box("NO CLAUDE KEY", "Add ANTHROPIC_API_KEY on the adbot-hourly job. Everything else keeps running without it.");
    const made = Object.entries(aw.made || {});
    if (made.length && made.every(([, v]) => typeof v === "string")) {
      const none = made.filter(([, v]) => /no reviews or search terms/.test(v)).length === made.length;
      return box(none ? "NOTHING TO WRITE FROM YET" : "NO ANGLE PASSED THE CHECKS",
        none ? `Claude is connected${claude && claude.calls ? ` (${num(claude.calls)} call${claude.calls === 1 ? "" : "s"} today)` : ""}. Angles are written from your store reviews and Apple Ads search terms, and none of your apps has either yet. Search terms appear once Apple Ads campaigns get taps; the writer runs weekly.`
             : made.map(([a, v]) => `${esc(SHORT[a] || a)}: ${esc(v)}`).join(" · "));
    }
    if (aw.status === "weekly") return box("NEXT ANGLES THIS WEEK", "The writer runs once a week; drafts appear here after its next run.");
    return box("NO DRAFTS YET", "Drafts appear here after the next scheduled run.");
  }

  function insights(r) {
    const pt = r.profit_tracker || {}, ot = r.outcome_tracker || {}, bk = r.book_ads || {}, wd = r.watchdog || {};
    const apps = Object.entries(pt.apps || {});
    const t = pt.totals_28d || {};
    const row = (x, tone) => `<li class="sx-pl ${tone}"><b>${esc(x.name)}</b><span>${esc(SHORT[x.app] || x.app || "?")} · ${esc(x.channel)}</span><em>${money(x.spend)} → ${x.est_value != null ? money(x.est_value) : "—"} · ${x.est_return != null ? x.est_return.toFixed(2) + "x" : "—"}</em></li>`;
    const profit = `<h3 class="h" id="sx-profit">💰 Profit <small>estimates · organic included</small></h3>
      <div class="sx-sigs">${apps.map(([a, v]) => `<div class="sx-sig" style="--app:${HEX[a] || "#00C2FF"}"><span>💵 ${esc(SHORT[a] || a)} · WORTH PER DOWNLOAD</span><b>${v.value_per_download != null ? money(v.value_per_download) : "—"}</b><small>${num(v.downloads)} downloads · ${money(v.proceeds)} proceeds · 90 days${v.confidence === "early" ? " · early" : ""}</small></div>`).join("")}
        <div class="sx-sig ${t.est_return != null && t.est_return >= 1 ? "good" : "bad"}"><span>📈 ADS · 28 DAYS</span><b>${t.est_return != null ? t.est_return.toFixed(2) + "x return" : "—"}</b><small>${money(t.spend || 0)} spent → about ${money(t.est_value || 0)} earned</small></div>
        ${Object.keys(pt.suggest_value_per_install || {}).length ? `<div class="sx-sig budget"><span>🧮 SUGGESTED VALUE PER INSTALL</span><b>${Object.entries(pt.suggest_value_per_install).map(([a, v]) => `${esc(SHORT[a] || a)} ${money(v)}`).join(" &nbsp; ")}</b><small>The Rules tab has 0. Type it in yourself if you agree; AdBot won't.</small></div>` : ""}
        ${(pt.sync_gaps || []).map(g => `<div class="sx-sig bad"><span>⏳ SYNC GAP</span><b>${esc(g.store)}</b><small>${esc(g.text)}</small></div>`).join("")}</div>
      ${(pt.earning || []).length || (pt.losing || []).length ? `<ul class="sx-pls">${(pt.earning || []).map(x => row(x, "good")).join("")}${(pt.losing || []).map(x => row(x, "bad")).join("")}</ul>` : ""}
      ${pt.note ? `<p class="sx-check-note">${esc(pt.note)}</p>` : ""}`;
    const vv = ot.verdicts || {}, dec = ot.decisions || {};
    const decided = Object.values(dec).reduce((s, d) => s + d.approved + d.rejected, 0);
    const outcomes = `<h3 class="h" id="sx-outcomes">📊 Your decisions, measured <small>7 and 14 days later</small></h3>
      <div class="sx-sigs"><div class="sx-sig"><span>🗳️ DECISIONS</span><b>${num(decided)}</b><small>${Object.entries(dec).map(([k, d]) => `${esc(SKIND[k] || k)} ${d.approved}✓ ${d.rejected}✗`).join(" · ") || "Approve or reject drafts and they show here"}</small></div>
        <div class="sx-sig good"><span>✅ BETTER</span><b>${num(vv.better || 0)}</b><small>${num(vv.flat || 0)} flat · ${num(vv.worse || 0)} worse · ${num(vv.not_used || 0)} not added yet</small></div></div>
      ${(ot.recent || []).length ? `<ul class="sx-pls">${ot.recent.map(x => { const [l, c] = VERD[x.verdict] || [x.verdict, "nil"]; return `<li class="sx-pl"><b><span class="schip ${c}">${x.days}D · ${esc(l)}</span></b><span>${esc(x.source === "proposal" ? "Ads tab change" : "Studio")} · ${esc(SHORT[x.app] || x.app || "")}</span><em>${esc(x.note || "")}</em></li>`; }).join("")}</ul>` : `<p class="sx-check-note">Measurements start 9 days after your first approval. Results are around a date, not proof of cause.</p>`}`;
    const b7 = bk["7d"] || {};
    const books = `<h3 class="h" id="sx-books">📚 Books <small>Amazon Ads · read-only</small></h3>
      ${bk.status === "on" ? `<div class="sx-sigs"><div class="sx-sig"><span>💸 7 DAYS</span><b>${money(b7.spend || 0)} → ${money(b7.sales || 0)}</b><small>${num(b7.orders || 0)} orders${b7.acos != null ? ` · ACoS ${(b7.acos * 100).toFixed(0)}%` : ""}${b7.kenp_pages != null ? ` · ${num(b7.kenp_pages)} KENP pages` : ""}</small></div>
        ${bk.budget ? `<div class="sx-sig ${{over: "bad", high: "bad", pace: "budget"}[bk.budget.level] || "good"}"><span>🎯 MONTH VS BUDGET</span><b>${money(bk.budget.mtd)} of ${money(bk.budget.budget)}</b><small>${bk.budget.used_pct}% used${bk.budget.projected != null ? ` · on pace for ${money(bk.budget.projected)}` : ""}${bk.budget.data_through ? ` · data through ${esc(bk.budget.data_through)}` : ""}</small></div>` : ""}
        <div class="sx-sig ${(bk.fetch || {}).waiting && bk.fetch.waiting.length ? "budget" : "good"}"><span>📥 REPORTS</span><b>${(bk.fetch || {}).waiting && bk.fetch.waiting.length ? "Amazon is preparing them" : "Up to date"}</b><small>Sales are what readers paid, not your royalty</small></div></div>
        ${(bk.campaigns || []).length ? `<ul class="sx-pls">${bk.campaigns.map(x => `<li class="sx-pl ${x.acos != null && x.acos > .7 ? "bad" : ""}"><b>${esc(x.campaign)}</b><span>${num(x.orders)} orders · 30 days</span><em>${money(x.spend)} → ${money(x.sales)}${x.acos != null ? " · ACoS " + (x.acos * 100).toFixed(0) + "%" : ""}</em></li>`).join("")}</ul>` : ""}`
        : `<div class="sx-empty"><b>${bk.status === "error" ? "NOT CONNECTING" : "OFF"}</b>${esc(bk.setup || "Add Amazon Ads API keys on the adbot-hourly job to switch this on.")}</div>`}`;
    const wi = wd.issues || [];
    const watch = `<h3 class="h" id="sx-watch">🐕 Watchdog <small>${wi.length ? wi.length + " open" : "all clear"}</small></h3>
      ${wi.length ? `<ul class="sx-pls">${wi.map(i => `<li class="sx-pl ${i.severity === "info" ? "" : "bad"}"><b>${{critical: "🛑", warning: "⚠️"}[i.severity] || "ℹ️"} ${esc(i.text)}</b></li>`).join("")}</ul>`
        : `<p class="sx-check-note">Nothing stale or missing. New issues go to Telegram the moment a run sees them.</p>`}`;
    return profit + outcomes + books + watch;
  }

  async function viewStudio(my) {
    const d = await api("/api/studio"); if (my !== seq) return;
    const by = {}; d.items.forEach(it => (by[it.kind] = by[it.kind] || []).push(it));
    const nDraft = k => (by[k] || []).filter(i => i.status === "draft").length;
    const nAll = k => (by[k] || []).length;
    const waiting = d.items.filter(i => i.status === "draft").length;
    const approved = d.items.filter(i => i.status === "approved").length;
    const okAgents = d.team.filter(a => a.status === "ok").length, ran = d.team.some(a => a.status);
    const failed = d.team.filter(a => a.status === "failed").length;
    const last = (d.runs || [])[0];
    const ago = last ? Math.max(0, Math.round((Date.now() - new Date(String(last.started_at).replace(" ", "T") + "Z")) / 60000)) : null;
    const agoTxt = ago == null ? "never" : ago < 60 ? ago + "m ago" : ago < 2880 ? Math.round(ago / 60) + "h ago" : Math.round(ago / 1440) + "d ago";
    const r = d.research || {}, rm = r.review_miner || {}, sa = r.search_ad_watch || {}, ca = r.competitor_ad_spy || {}, tb = (r.test_budget || {}).apps || {};
    const revN = Object.values(rm.last_30_days || {}).reduce((s, st) => s + Object.values(st).reduce((a, v) => a + (v.reviews_30d || 0), 0), 0);
    const STC = {draft: "info", approved: "ok", rejected: "nil"};
    const STL = {draft: "AWAITING REVIEW", approved: "APPROVED", rejected: "REJECTED"};
    // pipeline: research -> angles -> copy -> drafts / briefs
    const stages = [
      {k: "research", c: "#00C2FF", label: "RESEARCH", n: revN + (sa.add_as_keyword || []).length + (sa.negative_candidates || []).length, sub: "signals"},
      {k: "angle", c: "#7C6CFF", label: "ANGLES", n: nAll("angle"), sub: nDraft("angle") + " to review"},
      {k: "copy", c: "#E024C3", label: "COPY", n: nAll("copy") + nAll("listing"), sub: (nDraft("copy") + nDraft("listing")) + " to review"},
      {k: "draft", c: "#FF8A3D", label: "DRAFTS", n: nAll("draft"), sub: nDraft("draft") + " to review"},
      {k: "brief", c: "#00E5A3", label: "BRIEFS", n: nAll("brief"), sub: nDraft("brief") + " to review"}];
    const pipe = stages.map((st, i) => `${i ? `<i class="sx-link" style="--a:${stages[i - 1].c};--b:${st.c};--d:${i * .35}s" aria-hidden="true"></i>` : ""}<a class="sx-node ${st.n ? "on" : ""} ${/to review/.test(st.sub) && !st.sub.startsWith("0") ? "hot" : ""}" style="--pc:${st.c};--d:${i * .35}s" href="#sx-${st.k}"><b>${num(st.n)}</b><span>${st.label}</span><small>${esc(st.sub)}</small></a>`).join("");
    const card = it => `<article class="sx-card" data-sid="${esc(it.item_id)}" style="--app:${HEX[it.app] || "#00C2FF"}">
        <i class="sx-corner tl"></i><i class="sx-corner br"></i>
        <header class="sx-ch"><span class="sx-kind">${esc(({angle: "ANGLE", copy: "AD COPY", listing: "LISTING", draft: "LAUNCH DRAFT", brief: "CREATIVE BRIEF", voice: "CUSTOMER VOICE", book: "BOOKS · AMAZON ADS"})[it.kind] || it.kind)}</span><span class="sx-app">${esc(SHORT[it.app] || it.app || "ALL")}</span><span class="sx-st ${STC[it.status] || "nil"}">${STL[it.status] || esc(it.status)}</span></header>
        <div class="sx-title">${esc(it.title)}</div>${(it.outcomes || []).length ? `<div class="sx-outs">${outcomeChips(it)}</div>` : ""}${studioBody(it)}${checklistHtml(it)}
        ${(it.flags || []).length ? `<div class="sx-flags"><b>⚠ VERIFY BEFORE USE</b><ul class="st-l">${li(it.flags)}</ul></div>` : ""}
        <footer class="sx-foot"><code>${esc(it.item_id)}</code><span class="sx-by" style="--ag:${AGC[it.agent] || "#64748B"}">${AGE[it.agent] || "🤖"} ${esc(String(it.agent || "").replace(/_/g, " "))}</span></footer>
        <div class="qbtns"><button class="btn" data-sdec="0" ${it.status === "rejected" ? "disabled" : ""}>Reject</button><button class="btn primary" data-sdec="1" ${it.status === "approved" ? "disabled" : ""}>Approve</button></div></article>`;
    const rev = Object.entries(rm.last_30_days || {}).map(([app, st]) => `<div class="sx-sig" style="--app:${HEX[app] || "#00C2FF"}"><span>⭐ ${esc(SHORT[app] || app)} · REVIEWS 30D</span><b>${Object.entries(st).map(([s, v]) => `${s === "google_play" ? "GP" : "AS"} ${v.avg_rating != null ? v.avg_rating.toFixed(1) + "★" : "—"} <em>(${num(v.reviews_30d)})</em>`).join(" &nbsp; ")}</b></div>`).join("");
    const terms = (xs, label, tone) => (xs || []).length ? `<div class="sx-sig ${tone}"><span>${tone === "good" ? "➕" : "⛔"} ${label}</span><b>${xs.map(t => `<em class="sx-term">${esc(t.term)}</em>`).join(" ")}</b><small>${xs.map(t => `${esc(t.term)}: ${num(t.taps)} taps, ${t.installs} installs`).join(" · ")}</small></div>` : "";
    const STAT = {ok: ["OK", "ok"], failed: ["FAILED", "bad"], skipped: ["SKIPPED", "nil"]};
    $("view").innerHTML = `<div class="sx">
      <section class="sx-hero">
        <div class="sx-core" aria-hidden="true"><i></i><i></i><i></i><b>${d.team.length}</b></div>
        <div class="sx-hero-t"><div class="sx-eyebrow">AGENT CORE · ${ran ? (failed ? `${okAgents}/${d.team.length} NOMINAL` : "ALL SYSTEMS NOMINAL") : "STANDING BY"}</div>
          <div class="sx-big">${waiting ? `${num(waiting)} awaiting your call` : d.items.length ? "Queue clear" : "No drafts yet"}</div>
          <div class="sx-meta"><span>LAST RUN ${esc(agoTxt.toUpperCase())}</span><span>CLAUDE ${money(d.claude_today.usd)} TODAY</span><span>${num(approved)} APPROVED</span></div></div>
      </section>
      <div class="sx-safe"><b>DRAFTS ONLY</b> Nothing here is sent to an ad platform or store. Approval lets the next agent build on it.</div>
      <nav class="sx-pipe" aria-label="Pipeline">${pipe}</nav>
      ${d.items.length ? "" : emptyReason(r.angle_writer, d.claude_today)}
      ${KORDER.filter(k => (by[k] || []).length).map(k => `<h3 class="h" id="sx-${k}">${SKIND[k]} <small>${nDraft(k)} to review</small></h3>${by[k].map(card).join("")}`).join("")}
      <h3 class="h" id="sx-research">Signals <small>latest run</small></h3>
      <div class="sx-sigs">${rev}${terms(sa.add_as_keyword, "TERMS TO ADD", "good")}${terms(sa.negative_candidates, "TERMS TO EXCLUDE", "bad")}
        <div class="sx-sig comp"><span>🕵️ COMPETITOR ADS</span><b>${ca.status === "ok" ? `${num(ca.ads_seen)} ads · ${Object.keys(ca.advertisers || {}).length} advertisers` : esc(ca.status === "off" ? "Off" : ca.status || "Not run yet")}</b>${ca.status !== "ok" && ca.detail ? `<small>${esc(ca.detail)}</small>` : ""}</div>
        <div class="sx-sig budget"><span>🧪 TEST BUDGET / NEW TEST</span><b>${APPS.map(a => `${esc(SHORT[a])} ${tb[a] && tb[a].daily != null ? money(tb[a].daily) : "—"}`).join(" &nbsp; ")}</b>${APPS.some(a => !(tb[a] && tb[a].daily != null)) ? `<small>${esc(((tb[APPS.find(a => !(tb[a] && tb[a].daily != null))] || {}).why) || "Appears after the next run")}</small>` : ""}</div></div>
      ${insights(r)}
      <details class="fold" id="stTeam" ${store.get("adbot-log-stTeam", false) ? "open" : ""}><summary class="h">Agent team <small>${d.team.length} nodes</small><i class="chev" aria-hidden="true"></i></summary>
        <div class="sx-team">${d.team.map(a => { const [sl, sc] = STAT[a.status] || ["NOT RUN", "nil"];
          return `<div class="sx-agent" style="--ag:${AGC[a.key] || "#64748B"}" title="${esc(a.does)}"><i class="sx-emo" aria-hidden="true">${AGE[a.key] || "🤖"}</i><b>${esc(a.name)}</b><span>${esc(a.module)}</span><em class="sx-ast ${sc}">${sl}</em>${a.error ? `<small>${esc(a.error)}</small>` : ""}</div>`; }).join("")}</div></details>
    </div>`;
    $("stTeam").addEventListener("toggle", e => store.set("adbot-log-stTeam", e.target.open));
    document.querySelectorAll(".sx-node").forEach(n => n.onclick = e => { const t = document.querySelector(n.getAttribute("href")); if (t) { e.preventDefault(); t.scrollIntoView({behavior: "smooth", block: "start"}); } });
    document.querySelectorAll("[data-chk]").forEach(cb => cb.onchange = () => {
      const id = cb.closest("[data-sid]").dataset.sid, k = "adbot-chk-" + id, i = +cb.dataset.chk;
      const done = store.get(k, []).filter(x => x !== i); if (cb.checked) done.push(i); store.set(k, done);
      cb.closest("li").classList.toggle("done", cb.checked);
      const sm = cb.closest("details").querySelector("summary small"); if (sm) sm.textContent = `${done.length}/${cb.closest("ol").children.length} done`;
    });
    document.querySelectorAll("[data-copy]").forEach(b => b.onclick = async () => {
      try { await navigator.clipboard.writeText(b.dataset.copy); toast("Copied. Paste it in the platform's own tool."); }
      catch (e) { toast("Couldn't copy here; select the text in the draft instead."); }
    });
    document.querySelectorAll("[data-sdec]").forEach(b => b.onclick = async () => {
      const id = b.closest("[data-sid]").dataset.sid; b.disabled = true;
      try { await api("/api/studio/decide", {method: "POST", body: JSON.stringify({item_id: id, approve: b.dataset.sdec === "1"})});
            toast(b.dataset.sdec === "1" ? "Approved. The next agent builds on it at the next scheduled run." : "Rejected."); load(false, true); }
      catch (err) { if (err.message !== "signin") toast(err.message); b.disabled = false; }
    });
  }

  /* ---------- go ---------- */
  if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
  start();
})();
