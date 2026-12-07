/* 二林互動系統 v2「地點」分頁。
 *
 * 一般表：目前版本的全部地點（一般點、另列點分兩區），可排序、文字篩選、下載 CSV；點名稱 → ERLIN.showPlace(key)。
 * 依 1920 郡合併：同一郡（郡界圖層的面，含州轄市）的一般點合成一列，表上方現算郡層比較（官方／民間／共同郡數、Jaccard）。
 * 點落在哪個郡：用 data/boundaries.js 的 districts 做點在多邊形內判斷（射線法，含 MultiPolygon 與內環），
 *   依座標快取，換版本不重算已算過的座標。
 * 對外提供：ERLIN.placeDistrict(lat, lon) → Promise<郡名|"">（地圖的地點卡也用它）。
 * 數字全部由資料算；引文數取各點的 n_official／n_civil。
 */
(function () {
  const E = window.ERLIN;
  const CAT_LABEL = { official: "只見於官方", civil: "只見於民間", shared: "兩邊都有", none: "未列官方或民間" };
  const SCOPE_LABEL = { event: "事件現場", background: "現場之外" };
  const OUTSIDE = "郡界外";

  let root = null, V = null, B = null, token = 0;
  const st = { mode: "points", sort: { points: ["dist_km", 1], districts: ["n", -1] }, q: "" };
  const cache = new Map();   // "lat,lon" → 郡名（"" ＝郡界外）
  let feats = null;          // [{name, bbox, polys}]

  const cat = p => {
    const o = (p.sides || []).includes("official"), c = (p.sides || []).includes("civil");
    return o && c ? "shared" : o ? "official" : c ? "civil" : "none";
  };

  // ---------- 點在多邊形內 ----------
  function prepFeatures(fc) {
    return (fc.features || []).map(f => {
      const g = f.geometry || {};
      const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      polys.forEach(poly => (poly[0] || []).forEach(([x, y]) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }));
      return { name: (f.properties && f.properties.name) || "", bbox: [x0, y0, x1, y1], polys };
    });
  }
  function inRing(x, y, ring) {
    let ins = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins;
    }
    return ins;
  }
  const inPoly = (x, y, poly) => inRing(x, y, poly[0]) && !poly.slice(1).some(h => inRing(x, y, h));
  function districtSync(lat, lon) {
    const k = lat + "," + lon;
    if (cache.has(k)) return cache.get(k);
    let name = "";
    for (const f of feats) {
      const b = f.bbox;
      if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue;
      if (f.polys.some(poly => inPoly(lon, lat, poly))) { name = f.name; break; }
    }
    cache.set(k, name);
    return name;
  }
  function boundaries() {
    if (feats) return Promise.resolve(feats);
    return E.load("boundaries").then(b => { B = b; feats = prepFeatures(b.districts || { features: [] }); return feats; });
  }
  E.placeDistrict = (lat, lon) => boundaries().then(() => districtSync(lat, lon));

  // ---------- 資料整理 ----------
  function pointRows() {
    return V.points.map(p => {
      const d = districtSync(p.lat, p.lon);
      return {
        p, key: p.key, name: p.name, extra: p.extra || "", cat: cat(p), catLabel: CAT_LABEL[cat(p)],
        scope: SCOPE_LABEL[p.scope] || p.scope, dist_km: p.dist_km, no: p.n_official || 0, nc: p.n_civil || 0,
        coord: p.coord_source || "", district: d || OUTSIDE
      };
    });
  }
  function districtRows(rows) {
    const m = new Map();
    rows.filter(r => !r.extra).forEach(r => {
      let g = m.get(r.district);
      if (!g) { g = { district: r.district, n: 0, o: 0, c: 0, s: 0, no: 0, nc: 0, places: [] }; m.set(r.district, g); }
      const o = r.cat === "official" || r.cat === "shared", c = r.cat === "civil" || r.cat === "shared";
      g.n++; g.o += o; g.c += c; g.s += o && c; g.no += r.no; g.nc += r.nc; g.places.push(r);
    });
    m.forEach(g => g.places.sort((a, b) => (a.dist_km || 0) - (b.dist_km || 0)));
    return Array.from(m.values());
  }
  function districtSummary(groups) {
    const real = groups.filter(g => g.district !== OUTSIDE);
    const O = real.filter(g => g.o > 0).length, C = real.filter(g => g.c > 0).length;
    const both = real.filter(g => g.o > 0 && g.c > 0).length, union = real.filter(g => g.o > 0 || g.c > 0).length;
    const out = groups.find(g => g.district === OUTSIDE);
    return { O, C, both, union, j: union ? both / union : null, outside: out ? out.n : 0, districts: real.length };
  }

  // ---------- 欄位定義 ----------
  const PCOLS = [
    { k: "name", t: "名稱", v: r => r.name, html: r => '<button type="button" class="link pl-go" data-key="' + E.esc(r.key) + '" title="' + E.esc(r.key) + '">' + E.esc(r.name) + "</button>" },
    { k: "cat", t: "出現於", v: r => r.catLabel, sortv: r => ({ official: 0, shared: 1, civil: 2, none: 3 })[r.cat], html: r => '<span class="pl-cat pl-cat-' + r.cat + '">' + r.catLabel + "</span>" },
    { k: "scope", t: "範圍", v: r => r.scope },
    { k: "dist_km", t: "距二林 km", num: true, v: r => r.dist_km, html: r => typeof r.dist_km === "number" ? r.dist_km.toFixed(2) : "—" },
    { k: "no", t: "官方引文數", num: true, v: r => r.no },
    { k: "nc", t: "民間引文數", num: true, v: r => r.nc },
    { k: "coord", t: "座標來源", v: r => r.coord, cls: "pl-coord" },
    { k: "district", t: "1920 郡", v: r => r.district }
  ];
  const DCOLS = [
    { k: "district", t: "1920 郡", v: g => g.district },
    { k: "n", t: "地點數", num: true, v: g => g.n },
    { k: "o", t: "官方地點數", num: true, v: g => g.o },
    { k: "c", t: "民間地點數", num: true, v: g => g.c },
    { k: "s", t: "兩邊都有地點數", num: true, v: g => g.s },
    { k: "no", t: "官方引文數", num: true, v: g => g.no },
    { k: "nc", t: "民間引文數", num: true, v: g => g.nc },
    { k: "places", t: "包含地點", v: g => g.places.map(r => r.name).join("；"), nosort: true, cls: "pl-places",
      html: g => g.places.map(r => '<button type="button" class="link pl-go pl-chip pl-chip-' + r.cat + '" data-key="' + E.esc(r.key) + '" title="' + E.esc(r.catLabel) + '">' + E.esc(r.name) + "</button>").join("") }
  ];

  function sortRows(rows, cols, mode) {
    const [k, dir] = st.sort[mode];
    const col = cols.find(c => c.k === k) || cols[0];
    const sv = col.sortv || col.v;
    return rows.slice().sort((a, b) => {
      let x = sv(a), y = sv(b);
      if (x == null) x = col.num ? -Infinity : ""; if (y == null) y = col.num ? -Infinity : "";
      const r = col.num ? x - y : String(x).localeCompare(String(y), "zh-Hant");
      return r * dir || String(cols[0].v(a)).localeCompare(String(cols[0].v(b)), "zh-Hant");
    });
  }
  function match(row, cols) {
    if (!st.q) return true;
    const words = st.q.toLowerCase().split(/\s+/).filter(Boolean);
    const hay = (cols.map(c => c.v(row)).join(" ") + " " + (row.key || "") + " " + (row.extra || "")).toLowerCase();
    return words.every(w => hay.includes(w));
  }

  // ---------- 畫面 ----------
  function tableHTML(rows, cols, mode) {
    const [sk, dir] = st.sort[mode];
    const head = cols.map(c => {
      const on = c.k === sk;
      const aria = on ? (dir > 0 ? "ascending" : "descending") : "none";
      return c.nosort ? '<th scope="col">' + c.t + "</th>"
        : '<th scope="col" aria-sort="' + aria + '"' + (c.num ? ' class="pl-num"' : "") + '><button type="button" class="pl-sort" data-k="' + c.k + '">'
          + c.t + '<span class="pl-arrow">' + (on ? (dir > 0 ? "▲" : "▼") : "") + "</span></button></th>";
    }).join("");
    const body = rows.length ? rows.map(r => "<tr>" + cols.map(c => {
      const cls = [c.num ? "pl-num" : "", c.cls || ""].filter(Boolean).join(" ");
      return "<td" + (cls ? ' class="' + cls + '"' : "") + ">" + (c.html ? c.html(r) : E.esc(c.v(r))) + "</td>";
    }).join("") + "</tr>").join("")
      : '<tr><td colspan="' + cols.length + '" class="muted">沒有符合篩選的列。</td></tr>';
    return '<div class="pl-scroll"><table class="grid pl-table"><thead><tr>' + head + "</tr></thead><tbody>" + body + "</tbody></table></div>";
  }

  function current() {
    const rows = pointRows();
    if (st.mode === "points") {
      const shown = sortRows(rows.filter(r => match(r, PCOLS)), PCOLS, "points");
      return { rows, regular: shown.filter(r => !r.extra), extra: shown.filter(r => r.extra) };
    }
    const groups = districtRows(rows);
    return { rows, groups, shown: sortRows(groups.filter(g => match(g, DCOLS)), DCOLS, "districts"), sum: districtSummary(groups) };
  }

  function render() {
    if (!root || !V || !feats) return;
    const cur = current();
    const reg = cur.rows.filter(r => !r.extra);
    const n = k => reg.filter(r => r.cat === k).length;
    const nO = n("official") + n("shared"), nC = n("civil") + n("shared");
    const exN = cur.rows.length - reg.length;
    let h = '<div class="page pl-page">';
    h += '<h2>地點<span class="pl-ver">' + E.esc(V.label) + "</span></h2>";
    h += '<p class="pl-lead">一般點 ' + reg.length + " 個：官方 " + nO + "、民間 " + nC + "、兩邊都有 " + n("shared")
      + "（只見於官方 " + n("official") + "、只見於民間 " + n("civil") + "）"
      + (exN ? "；另列點 " + exN + " 個（不計入）" : "") + "。引文數取資料檔各點的官方／民間引文數。</p>";
    h += '<div class="pl-bar">'
      + '<div class="pl-seg" role="group" aria-label="表格方式">'
      + '<button type="button" data-mode="points" aria-pressed="' + (st.mode === "points") + '">逐一地點</button>'
      + '<button type="button" data-mode="districts" aria-pressed="' + (st.mode === "districts") + '">依 1920 郡合併</button></div>'
      + '<label class="pl-filter">篩選 <input type="search" class="pl-q" placeholder="名稱、郡、座標來源…（空白＝都要有）" value="' + E.esc(st.q) + '"></label>'
      + '<button type="button" class="btn pl-csv">下載這張表（CSV）</button></div>';
    if (st.mode === "points") {
      h += '<h3 class="pl-h">一般點<span class="muted">（顯示 ' + cur.regular.length + "／" + reg.length + "）</span></h3>";
      h += tableHTML(cur.regular, PCOLS, "points");
      if (exN) {
        h += '<h3 class="pl-h">另列點<span class="muted">（不計入地點數；顯示 ' + cur.extra.length + "／" + exN + "）</span></h3>";
        const exCols = PCOLS.slice(0, 1).concat([{ k: "extra", t: "另列原因", v: r => r.extra, nosort: true }], PCOLS.slice(1));
        h += tableHTML(cur.extra, exCols, "points");
      }
    } else {
      const s = cur.sum;
      h += '<div class="pl-sum"><b>合併後的郡層比較</b>：官方涉及 ' + s.O + " 郡、民間涉及 " + s.C + " 郡、共同 " + s.both + " 郡，郡層 Jaccard "
        + (s.j == null ? "—" : s.j.toFixed(4)) + "（共同 " + s.both + "／聯集 " + s.union + "）。"
        + '<span class="note">只計一般點；全部 ' + reg.length + " 點落在 " + s.districts + " 個郡"
        + (s.outside ? "，另有郡界外 " + s.outside + " 點不計入郡層比較" : "") + "。郡界圖層含州轄市（例如台中市）。比較數字不受下方篩選影響。</span></div>";
      h += tableHTML(cur.shown, DCOLS, "districts");
    }
    h += "</div>";
    const q = root.querySelector(".pl-q");
    const hadFocus = q && document.activeElement === q, caret = hadFocus ? q.selectionStart : 0;
    root.innerHTML = h;
    if (hadFocus) { const nq = root.querySelector(".pl-q"); nq.focus(); try { nq.setSelectionRange(caret, caret); } catch (e) { /* 略過 */ } }
  }

  // ---------- CSV ----------
  function csvCell(v) {
    const s = v == null ? "" : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function downloadCSV() {
    const cur = current();
    let head, lines;
    if (st.mode === "points") {
      head = ["類別", "另列原因", "名稱", "key", "出現於", "範圍", "距二林_km", "官方引文數", "民間引文數", "緯度", "經度", "座標來源", "1920郡", "資料版本"];
      lines = cur.regular.concat(cur.extra).map(r => [r.extra ? "另列點" : "一般點", r.extra, r.name, r.key, r.catLabel, r.scope,
        r.dist_km, r.no, r.nc, r.p.lat, r.p.lon, r.coord, r.district, V.id]);
    } else {
      head = ["1920郡", "地點數", "官方地點數", "民間地點數", "兩邊都有地點數", "官方引文數", "民間引文數", "包含地點", "包含地點key", "資料版本"];
      lines = cur.shown.map(g => [g.district, g.n, g.o, g.c, g.s, g.no, g.nc, g.places.map(r => r.name).join("；"), g.places.map(r => r.key).join("；"), V.id]);
    }
    const text = "﻿" + [head].concat(lines).map(l => l.map(csvCell).join(",")).join("\r\n") + "\r\n";
    const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "erlin-places-" + V.id + "-" + (st.mode === "points" ? "points" : "districts1920") + ".csv";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    E.toast("已產生 CSV（" + lines.length + " 列）");
  }

  // ---------- 事件 ----------
  function onClick(ev) {
    const t = ev.target;
    const go = t.closest(".pl-go");
    if (go) { E.showPlace(go.dataset.key); return; }
    const m = t.closest(".pl-seg button");
    if (m) { st.mode = m.dataset.mode; render(); return; }
    const s = t.closest(".pl-sort");
    if (s) {
      const cur = st.sort[st.mode];
      const col = (st.mode === "points" ? PCOLS : DCOLS).find(c => c.k === s.dataset.k);
      st.sort[st.mode] = cur[0] === s.dataset.k ? [cur[0], -cur[1]] : [s.dataset.k, col && col.num && st.mode === "districts" ? -1 : 1];
      render(); return;
    }
    if (t.closest(".pl-csv")) downloadCSV();
  }
  let qTimer = null;
  function onInput(ev) {
    if (!ev.target.classList.contains("pl-q")) return;
    st.q = ev.target.value.trim();
    clearTimeout(qTimer); qTimer = setTimeout(render, 120);
  }

  function refresh() {
    const my = ++token, vid = E.state.version;
    if (root && !V) root.innerHTML = '<p class="loading">載入地點與 1920 郡界…</p>';
    return Promise.all([E.version(), boundaries()]).then(([v]) => {
      if (my !== token || vid !== E.state.version) return;
      V = v; render();
    }).catch(err => {
      console.error(err);
      if (root) root.innerHTML = '<p class="err">資料載入失敗：' + E.esc(err.message) + "</p>";
    });
  }

  E.view("places", {
    init(el) {
      root = el;
      el.addEventListener("click", onClick);
      el.addEventListener("input", onInput);
      E.on("version", () => { V = null; refresh(); });
    },
    show() {
      if (!V || V.id !== E.state.version) refresh();
    }
  });
})();
