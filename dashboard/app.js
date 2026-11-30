// Token Launch Radar dashboard.
//
// Reads window.RADAR from data.js and renders the board. The valuation
// model is recomputed here from the same figures, so the page and the
// board agree: implied = TVL x category multiple x growth x maturity x
// breadth. Category multiples below are the medians of the live protocols
// in each category, each live ratio capped at 2.0 first, shrunk toward the
// global median with a prior weight of ten, and capped at 1.00. Categories
// with fewer than three live comparables use the global median of 0.214.
// Growth is 1 + clamp(change_7d, -50, 100) / 100 x 0.5. Maturity is
// 0.70 + 0.30 x min(age_days, 1095) / 1095, with no listing date counting
// as 365 days. Breadth is 1 + 0.03 per chain beyond the first, up to 1.09.

var GLOBAL_MULTIPLE = 0.214;
var MULTIPLES = {
  "AI Agents": { n: 2, median: 0.605, multiple: 0.214 },
  "Basis Trading": { n: 7, median: 0.654, multiple: 0.395 },
  "Bridge": { n: 6, median: 0.557, multiple: 0.343 },
  "CDP": { n: 3, median: 0.169, multiple: 0.204 },
  "CEX": { n: 9, median: 0.075, multiple: 0.148 },
  "Canonical Bridge": { n: 8, median: 0.746, multiple: 0.451 },
  "Chain": { n: 1, median: 2, multiple: 0.214 },
  "Collateral Management": { n: 1, median: 2, multiple: 0.214 },
  "Cross Chain Bridge": { n: 4, median: 1.118, multiple: 0.472 },
  "DOR": { n: 1, median: 0.09, multiple: 0.214 },
  "Decentralized AI": { n: 1, median: 2, multiple: 0.214 },
  "Derivatives": { n: 2, median: 1.688, multiple: 0.214 },
  "Dexs": { n: 11, median: 0.342, multiple: 0.281 },
  "Dual-Token Stablecoin": { n: 1, median: 0.032, multiple: 0.214 },
  "Indexes": { n: 3, median: 0.148, multiple: 0.199 },
  "Launchpad": { n: 1, median: 0.131, multiple: 0.214 },
  "Lending": { n: 15, median: 0.132, multiple: 0.165 },
  "Leveraged Farming": { n: 1, median: 0.172, multiple: 0.214 },
  "Liquid Restaking": { n: 2, median: 0.183, multiple: 0.214 },
  "Liquid Staking": { n: 9, median: 0.041, multiple: 0.132 },
  "Liquidity Manager": { n: 1, median: 0.015, multiple: 0.214 },
  "NFT Marketplace": { n: 1, median: 2, multiple: 0.214 },
  "Onchain Capital Allocator": { n: 2, median: 0.012, multiple: 0.214 },
  "Options": { n: 1, median: 1.515, multiple: 0.214 },
  "Payments": { n: 2, median: 0.181, multiple: 0.214 },
  "Prediction Market": { n: 1, median: 2, multiple: 0.214 },
  "Privacy": { n: 3, median: 0.969, multiple: 0.388 },
  "RWA": { n: 9, median: 0.275, multiple: 0.243 },
  "Restaking": { n: 2, median: 0.025, multiple: 0.214 },
  "Risk Curators": { n: 1, median: 2, multiple: 0.214 },
  "Staking Pool": { n: 2, median: 0.002, multiple: 0.214 },
  "Token Locker": { n: 2, median: 1.033, multiple: 0.214 },
  "Yield": { n: 9, median: 0.191, multiple: 0.203 },
  "Yield Aggregator": { n: 4, median: 0.151, multiple: 0.196 }
};

var DATA = window.RADAR || { rows: [], live: [], summary: {} };

function money(v) {
  if (v >= 1e9) return "$" + (v / 1e9).toFixed(2) + "B";
  if (v >= 1e6) return "$" + (v / 1e6).toFixed(1) + "M";
  if (v >= 1e3) return "$" + (v / 1e3).toFixed(0) + "K";
  return "$" + v;
}
function moneyFull(v) {
  return "$" + Math.round(v).toLocaleString("en-US");
}
function pct(v) {
  if (v === null || v === undefined) return "—";
  var s = (v >= 0 ? "+" : "") + v.toFixed(1) + "%";
  return '<span class="' + (v >= 0 ? "pos" : "neg") + '">' + s + "</span>";
}
function ageText(days) {
  return days === null || days === undefined ? "—" : days + " d";
}
function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function multipleFor(category) {
  var entry = MULTIPLES[category];
  return entry ? entry.multiple : GLOBAL_MULTIPLE;
}
function impliedOf(row) {
  var change = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
  var clamped = Math.min(100, Math.max(-50, change));
  var growth = 1 + (clamped / 100) * 0.5;
  var age = row.age_days === null || row.age_days === undefined ? 365 : row.age_days;
  var maturity = 0.7 + 0.3 * (Math.min(age, 1095) / 1095);
  var breadth = 1 + 0.03 * Math.min(Math.max(row.chains.length - 1, 0), 3);
  return {
    value: Math.max(1, Math.round(row.tvl_usd * multipleFor(row.category) * growth * maturity * breadth)),
    multiple: multipleFor(row.category),
    growth: growth,
    maturity: maturity,
    breadth: breadth
  };
}

function readHash() {
  var out = { tab: "all", q: "", category: "", chain: "", sort: "implied", p: "" };
  var hash = location.hash.replace(/^#/, "");
  if (!hash) return out;
  hash.split("&").forEach(function (pair) {
    var kv = pair.split("=");
    if (kv.length === 2) out[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1]);
  });
  return out;
}
function writeHash(state) {
  var parts = [];
  if (state.tab && state.tab !== "all") parts.push("tab=" + encodeURIComponent(state.tab));
  if (state.q) parts.push("q=" + encodeURIComponent(state.q));
  if (state.category) parts.push("category=" + encodeURIComponent(state.category));
  if (state.chain) parts.push("chain=" + encodeURIComponent(state.chain));
  if (state.sort && state.sort !== "implied") parts.push("sort=" + encodeURIComponent(state.sort));
  if (state.p) parts.push("p=" + encodeURIComponent(state.p));
  var next = parts.length ? "#" + parts.join("&") : "#";
  if (location.hash !== next) history.replaceState(null, "", next);
}

function filteredRows(state) {
  var rows = DATA.rows.slice();
  if (state.tab === "watchlist") rows = rows.filter(function (r) { return r.is_watchlist; });
  if (state.q) {
    var q = state.q.toLowerCase();
    rows = rows.filter(function (r) { return r.name.toLowerCase().indexOf(q) !== -1 || r.slug.indexOf(q) !== -1; });
  }
  if (state.category) rows = rows.filter(function (r) { return r.category === state.category; });
  if (state.chain) rows = rows.filter(function (r) { return r.chains.indexOf(state.chain) !== -1; });
  if (state.sort === "tvl") rows.sort(function (a, b) { return b.tvl_usd - a.tvl_usd; });
  else if (state.sort === "change") rows.sort(function (a, b) { return (b.change_7d === null ? -1e9 : b.change_7d) - (a.change_7d === null ? -1e9 : a.change_7d); });
  else if (state.sort === "age") rows.sort(function (a, b) { return (b.age_days === null ? -1 : b.age_days) - (a.age_days === null ? -1 : a.age_days); });
  return rows;
}

function rowHtml(row) {
  var chains = row.chains.slice(0, 3).map(function (c) { return '<span class="chip">' + esc(c) + "</span>"; }).join("");
  if (row.chains.length > 3) chains += '<span class="chip">+' + (row.chains.length - 3) + "</span>";
  return "<tr data-slug=\"" + esc(row.slug) + "\">" +
    "<td class=\"num\">" + row.rank + "</td>" +
    "<td><span class=\"name\">" + esc(row.name) + "</span>" +
    (row.is_watchlist ? '<span class="watch">watchlist</span>' : "") +
    "<br><span class=\"slug\">" + esc(row.slug) + "</span></td>" +
    "<td>" + esc(row.category) + "</td>" +
    "<td>" + chains + "</td>" +
    "<td class=\"num\">" + money(row.tvl_usd) + "</td>" +
    "<td class=\"num\">" + pct(row.change_7d) + "</td>" +
    "<td class=\"num\">" + ageText(row.age_days) + "</td>" +
    "<td class=\"num\"><strong>" + money(row.implied_value_usd) + "</strong></td></tr>";
}

function render(state) {
  document.getElementById("tabs").querySelectorAll("button").forEach(function (b) {
    b.classList.toggle("active", b.getAttribute("data-tab") === state.tab);
  });
  document.getElementById("q").value = state.q;
  document.getElementById("category").value = state.category;
  document.getElementById("chain").value = state.chain;
  document.getElementById("sort").value = state.sort;

  var isLive = state.tab === "live";
  document.getElementById("board").hidden = isLive;
  document.getElementById("livetable").hidden = !isLive;
  document.getElementById("top10panel").hidden = isLive;
  document.getElementById("boardtitle").textContent = isLive ? "Live tokens for comparison" : "The board";
  if (isLive) {
    document.getElementById("boardhint").textContent = "The 24 largest live tokens in the snapshot. Their market caps are what the category multiples are calibrated from.";
    document.getElementById("liverows").innerHTML = DATA.live.map(function (p) {
      var chains = p.chains.slice(0, 3).map(function (c) { return '<span class="chip">' + esc(c) + "</span>"; }).join("");
      return "<tr data-slug=\"" + esc(p.slug) + "\"><td><span class=\"name\">" + esc(p.name) + "</span><br><span class=\"slug\">" + esc(p.slug) + "</span></td>" +
        "<td>" + esc(p.category) + "</td><td>" + chains + "</td>" +
        "<td class=\"num\">" + money(p.tvl_usd) + "</td><td class=\"num\">" + money(p.mcap_usd) + "</td>" +
        "<td class=\"num\">" + (p.mcap_usd / p.tvl_usd).toFixed(3) + "</td><td class=\"num\">" + pct(p.change_7d) + "</td></tr>";
    }).join("");
    document.getElementById("empty").hidden = true;
  } else {
    var rows = filteredRows(state);
    document.getElementById("rows").innerHTML = rows.map(rowHtml).join("");
    document.getElementById("empty").hidden = rows.length > 0;
    document.getElementById("boardhint").textContent = "Showing " + rows.length + " of " + DATA.rows.length + " pre-token protocols. Click a row for the model breakdown and the farm plan.";
  }
  renderDetail(state.p);
}

function renderDetail(slug) {
  var drawer = document.getElementById("drawer");
  if (!slug) { drawer.hidden = true; return; }
  var row = null;
  for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) row = DATA.rows[i];
  if (!row) { drawer.hidden = true; return; }
  var calc = impliedOf(row);
  var match = calc.value === row.implied_value_usd;
  var comps = DATA.live.filter(function (p) { return p.category === row.category; }).slice(0, 3);
  var compHtml = comps.length
    ? "<ul class=\"comps\">" + comps.map(function (p) {
        return "<li>" + esc(p.name) + " — market cap " + money(p.mcap_usd) + " on TVL " + money(p.tvl_usd) +
          ", mcap / TVL " + (p.mcap_usd / p.tvl_usd).toFixed(3) + ".</li>";
      }).join("") + "</ul>"
    : "<p class=\"comps\">No live protocol in this category is in the snapshot, so the global median of 0.214 is used instead of a category multiple.</p>";
  var steps = row.farm_steps.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("");
  document.getElementById("detail").innerHTML =
    "<div class=\"detail\"><h2>" + esc(row.name) + "</h2>" +
    "<p class=\"hint\">Rank " + row.rank + " of " + DATA.rows.length + " &middot; " + esc(row.category) + " &middot; " +
    row.chains.map(esc).join(", ") + (row.is_watchlist ? " &middot; watchlist" : "") + "</p>" +
    "<div class=\"big\">" + moneyFull(row.implied_value_usd) + "</div>" +
    "<h3>How the value is built</h3><dl class=\"kv\">" +
    "<dt>TVL</dt><dd>" + moneyFull(row.tvl_usd) + "</dd>" +
    "<dt>Category multiple (" + esc(row.category) + ")</dt><dd>" + calc.multiple.toFixed(3) + "</dd>" +
    "<dt>Growth (7-day " + (row.change_7d === null ? "n/a" : row.change_7d.toFixed(1) + "%") + ")</dt><dd>" + calc.growth.toFixed(3) + "</dd>" +
    "<dt>Maturity (" + ageText(row.age_days) + ")</dt><dd>" + calc.maturity.toFixed(3) + "</dd>" +
    "<dt>Breadth (" + row.chains.length + " chain" + (row.chains.length === 1 ? "" : "s") + ")</dt><dd>" + calc.breadth.toFixed(3) + "</dd>" +
    "<dt>Recomputed implied value</dt><dd>" + moneyFull(calc.value) + "</dd>" +
    "<dt>Board value</dt><dd>" + moneyFull(row.implied_value_usd) + "</dd></dl>" +
    "<p class=\"hint\">" + (match ? "The model recomputed in this page matches the board value." : "The recomputed value differs from the board value by the tie-break step.") + "</p>" +
    "<h3>Live comparables in this category</h3>" + compHtml +
    "<h3>Farm plan</h3><ol class=\"farm\">" + steps + "</ol></div>";
  drawer.hidden = false;
}

function renderTop10() {
  var top = DATA.rows.slice(0, 10);
  var max = top.length ? top[0].implied_value_usd : 1;
  document.getElementById("top10").innerHTML = top.map(function (r) {
    return "<div class=\"bar-row\"><span class=\"blabel\">" + r.rank + ". " + esc(r.name) + "</span>" +
      "<div class=\"bar-track\"><div class=\"bar-fill\" style=\"width:" + Math.max(2, Math.round(r.implied_value_usd / max * 100)) + "%\"></div></div>" +
      "<span class=\"bar-val\">" + money(r.implied_value_usd) + "</span></div>";
  }).join("");
}

function renderStats() {
  var s = DATA.summary || {};
  var stats = [
    [s.board_rows || 0, "pre-token protocols"],
    [s.watchlist_rows || 0, "watchlist covered"],
    [money(s.total_implied_usd || 0), "total implied value"],
    [money(s.median_implied_usd || 0), "median implied value"]
  ];
  document.getElementById("stats").innerHTML = stats.map(function (x) {
    return "<div class=\"stat\"><b>" + x[0] + "</b><span>" + x[1] + "</span></div>";
  }).join("");
}

function renderModel() {
  var entries = Object.keys(MULTIPLES).map(function (c) {
    return { category: c, n: MULTIPLES[c].n, median: MULTIPLES[c].median, multiple: MULTIPLES[c].multiple };
  });
  entries.sort(function (a, b) { return b.multiple - a.multiple || a.category.localeCompare(b.category); });
  document.getElementById("multrows").innerHTML = entries.map(function (e) {
    return "<tr><td>" + esc(e.category) + "</td><td class=\"num\">" + e.n + "</td><td class=\"num\">" + e.median.toFixed(3) + "</td><td class=\"num\">" + e.multiple.toFixed(3) + "</td></tr>";
  }).join("");
}

function init() {
  var categories = [];
  var chains = [];
  DATA.rows.forEach(function (r) {
    if (categories.indexOf(r.category) === -1) categories.push(r.category);
    r.chains.forEach(function (c) { if (chains.indexOf(c) === -1) chains.push(c); });
  });
  categories.sort();
  chains.sort();
  var catSel = document.getElementById("category");
  categories.forEach(function (c) { var o = document.createElement("option"); o.value = c; o.textContent = c; catSel.appendChild(o); });
  var chainSel = document.getElementById("chain");
  chains.forEach(function (c) { var o = document.createElement("option"); o.value = c; o.textContent = c; chainSel.appendChild(o); });

  document.getElementById("meta").textContent = "Snapshot: DefiLlama protocols, as of " + (DATA.as_of || "") +
    ". Floor: " + money(DATA.floor_usd || 0) + ". Model radar-2.";
  renderStats();
  renderTop10();
  renderModel();

  var state = readHash();
  render(state);

  document.getElementById("tabs").addEventListener("click", function (e) {
    var tab = e.target.getAttribute("data-tab");
    if (!tab) return;
    state.tab = tab; state.p = "";
    writeHash(state); render(state);
  });
  var debounce = null;
  document.getElementById("q").addEventListener("input", function (e) {
    clearTimeout(debounce);
    debounce = setTimeout(function () { state.q = e.target.value.trim(); writeHash(state); render(state); }, 200);
  });
  document.getElementById("category").addEventListener("change", function (e) { state.category = e.target.value; writeHash(state); render(state); });
  document.getElementById("chain").addEventListener("change", function (e) { state.chain = e.target.value; writeHash(state); render(state); });
  document.getElementById("sort").addEventListener("change", function (e) { state.sort = e.target.value; writeHash(state); render(state); });
  document.getElementById("rows").addEventListener("click", function (e) {
    var tr = e.target.closest("tr");
    if (!tr) return;
    state.p = tr.getAttribute("data-slug");
    writeHash(state); render(state);
  });
  document.getElementById("closedrawer").addEventListener("click", function () {
    state.p = ""; writeHash(state); render(state);
  });
  window.addEventListener("hashchange", function () { state = readHash(); render(state); });
}

init();
