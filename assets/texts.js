/* 二林互動系統 v2「文本庫」分頁：全文檢索（KWIC）、後分類、文件目錄、閱讀器。
 *
 * 網址參數（#texts?…）：
 *   q=檢索詞（空白分隔＝全部要出現在同一段）  scope=official|civil（不給＝全部）  mp=1（只搜民報）
 *   doc=文件 id（打開閱讀器）  para=段 id（捲到該段並閃爍）  hits=起,長,起,長…（該段另標的位置；ERLIN.openDoc 傳入）
 *   place=地點 key、claim=引文 id（從地點卡「看原文」進來時由 map.js 帶入；閱讀器頂端放回地圖的鈕與對不上時的一行說明）
 * 比對：忽略空白（含全形空白）、英文字母不分大小寫；繁簡不處理。
 * 全文檔用到才載入：第一次檢索時載入需要的 texts-*.js，打開閱讀器時只載入該文件所屬的檔。
 */
(function () {
  const E = window.ERLIN;
  const PER_PAGE = 50, CTX = 20, ART_TOP = 20;
  const CORPORA = ["minpao", "nichinichi", "annals"];
  const SIDE_TEXT = { official: "官方文本", civil: "民間文本" };
  const LANG = { "zh-Hant": "中文（zh-Hant）", ja: "日文（ja）" };
  const MATCH_NOTE = {
    exact: "去掉空白與標點後，引文是文件文字的子字串",
    partial: "引文依刪節號切開後，最長的一段（≥8 字）對得到",
    fuzzy: "同文件內，與某段的最長共同子字串 ≥ 引文長度的 60%",
    none: "對不回原文",
  };
  // 比對方式的字樣：用詞替換表第 6 列（對得到用「逐字命中」）；partial／fuzzy 使用者 12-08 選維持「部分對到」
  const MATCH_TEXT = { exact: "逐字命中", partial: "部分對到", fuzzy: "部分對到" };
  const COPY_ICON = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">' +
    '<rect x="5.5" y="5.5" width="8" height="8" rx="1" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
    '<path d="M3 10.5V3.5a1 1 0 0 1 1-1h7" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
  const esc = E.esc;
  const num = n => (n == null ? "—" : Number(n).toLocaleString("zh-Hant"));

  /* ---------- 文件排序與標籤 ---------- */
  const docs = E.docs;
  const corpusLabel = {};
  docs.forEach(d => { if (!corpusLabel[d.corpus]) corpusLabel[d.corpus] = d.corpus_label; });
  const ranked = docs.slice().sort((a, b) =>
    CORPORA.indexOf(a.corpus) - CORPORA.indexOf(b.corpus) ||
    (a.date || "9999").localeCompare(b.date || "9999") ||
    (a.issue || 0) - (b.issue || 0) || a.id.localeCompare(b.id));
  const RANK = {};
  // 檢索結果依日期排（無日期的排最後），同日依刊別
  docs.slice().sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999") ||
    CORPORA.indexOf(a.corpus) - CORPORA.indexOf(b.corpus) || (a.issue || 0) - (b.issue || 0) || a.id.localeCompare(b.id))
    .forEach((d, i) => { RANK[d.id] = i; });
  const shortTitle = d => d.corpus === "minpao" && d.issue != null ? "民報第 " + d.issue + " 號" : d.title;

  /* ---------- 正規化：去空白、英文小寫，保留回原文位置的對照 ---------- */
  function isWS(c) {
    return c === 32 || (c >= 9 && c <= 13) || c === 160 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) ||
      c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff;
  }
  function lowerCode(c) { return (c >= 65 && c <= 90) || (c >= 0xff21 && c <= 0xff3a) ? c + 32 : c; }
  function codesToStr(codes) {
    let s = "";
    for (let i = 0; i < codes.length; i += 8192) s += String.fromCharCode.apply(null, codes.slice(i, i + 8192));
    return s;
  }
  function norm(t) {
    const codes = [], map = [];
    for (let i = 0; i < t.length; i++) {
      const c = t.charCodeAt(i);
      if (isWS(c)) continue;
      codes.push(lowerCode(c)); map.push(i);
    }
    return { s: codesToStr(codes), map };
  }
  function parseTerms(q) {
    const seen = new Set();
    return String(q || "").split(/[\s　]+/).map(w => norm(w).s).filter(w => w && !seen.has(w) && seen.add(w));
  }
  // 一段文字裡所有檢索詞的原文位置 [[起, 長]]（依起點排序）
  function paraRanges(t, terms) {
    if (!terms.length || !t) return [];
    const n = norm(t), out = [];
    terms.forEach(w => {
      let pos = n.s.indexOf(w);
      while (pos >= 0) {
        const s = n.map[pos], e = n.map[pos + w.length - 1] + 1;
        out.push([s, e - s]);
        pos = n.s.indexOf(w, pos + w.length);
      }
    });
    return out.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  }

  /* ---------- 檢索索引（每個 texts 檔建一次） ---------- */
  const indexes = {};
  function buildIndex(corpus, data) {
    const ids = Object.keys(data).filter(id => E.doc(id)).sort((a, b) => RANK[a] - RANK[b]);
    let total = 0;
    ids.forEach(id => data[id].paras.forEach(p => { total += (p.t || "").length; }));
    const map = new Int32Array(total), ns = [], mo = [], pd = [], pp = [];
    let off = 0;
    ids.forEach((id, di) => {
      data[id].paras.forEach((p, pi) => {
        const t = p.t || "", codes = [];
        mo.push(off);
        for (let i = 0; i < t.length; i++) {
          const c = t.charCodeAt(i);
          if (isWS(c)) continue;
          codes.push(lowerCode(c)); map[off++] = i;
        }
        ns.push(codesToStr(codes)); pd.push(di); pp.push(pi);
      });
    });
    return { corpus, data, ids, ns, mo, pd, pp, map };
  }
  const artTitles = {};
  function articleTitle(docId, data, aid) {
    if (!aid) return "";
    let m = artTitles[docId];
    if (!m) { m = artTitles[docId] = {}; (data.articles || []).forEach(a => { m[a.id] = a.title; }); }
    return m[aid] || "";
  }
  function search(terms, corpora, sideFilter) {
    const rows = [], docSet = new Set(), t0 = terms[0], others = terms.slice(1);
    let nPara = 0;
    corpora.forEach(c => {
      const ix = indexes[c];
      if (!ix) return;
      for (let k = 0; k < ix.ns.length; k++) {
        const s = ix.ns[k];
        let pos = s.indexOf(t0);
        if (pos < 0) continue;
        const docId = ix.ids[ix.pd[k]], d = E.doc(docId);
        if (sideFilter && d.side !== sideFilter) continue;
        if (!others.every(o => s.indexOf(o) >= 0)) continue;
        nPara++; docSet.add(docId);
        const dt = ix.data[docId], pi = ix.pp[k], para = dt.paras[pi];
        const art = articleTitle(docId, dt, para.a);
        const year = d.year != null ? String(d.year) : "", month = d.date ? d.date.slice(0, 7) : "";
        while (pos >= 0) {
          const s0 = ix.map[ix.mo[k] + pos], e0 = ix.map[ix.mo[k] + pos + t0.length - 1] + 1;
          rows.push({ doc: docId, d, para, pi, s: s0, e: e0, year, month, side: d.side, art });
          pos = s.indexOf(t0, pos + t0.length);
        }
      }
    });
    rows.sort((a, b) => RANK[a.doc] - RANK[b.doc] || a.pi - b.pi || a.s - b.s);
    return { rows, nPara, nDoc: docSet.size };
  }
  function corporaFor(scope, mp) {
    if (mp) return ["minpao"];
    return CORPORA.filter(c => docs.some(d => d.corpus === c && (!scope || d.side === scope)));
  }

  /* ---------- 版本相關快取 ---------- */
  const verCache = {};
  function verInfo(ver) {
    let v = verCache[ver.id];
    if (v) return v;
    v = verCache[ver.id] = { pk: {}, cbp: {} };
    (ver.points || []).forEach(p => { v.pk[p.key] = p; });
    (ver.claims || []).forEach(c => (c.paras || []).forEach(pid => { (v.cbp[pid] = v.cbp[pid] || []).push(c); }));
    return v;
  }
  function sidesLabel(sides) {
    const o = (sides || []).includes("official"), c = (sides || []).includes("civil");
    if (o && c) return '<span class="dot shared"></span>兩邊都有';
    if (o) return '<span class="dot official"></span>只有官方';
    if (c) return '<span class="dot civil"></span>只有民間';
    return '<span class="muted">本版本沒有官方或民間引文</span>';
  }
  const scopeLabel = p => p.scope === "event" ? "事件現場" : p.scope === "background" ? "現場之外" : esc(p.scope || "");

  /* ---------- 當時紀年（對照表第 50 列：西元為主，附當時紀年） ---------- */
  const ERAS = [ // [年號, 起日, 迄日]
    ["明治", "1868-01-25", "1912-07-29"],
    ["大正", "1912-07-30", "1926-12-24"],
    ["昭和", "1926-12-25", "1989-01-07"],
  ];
  // 只有年或年月、又落在改元那段時，兩個年號都列（例「1926-12」→ 大正 15 年／昭和元年）
  function eraLabel(date) {
    const m = /^(\d{4})(-\d{2})?(-\d{2})?$/.exec(date || "");
    if (!m) return "";
    const lo = m[1] + (m[2] || "-01") + (m[3] || "-01"), hi = m[1] + (m[2] || "-12") + (m[3] || "-31");
    return ERAS.filter(e => e[1] <= hi && e[2] >= lo).map(e => {
      const n = +m[1] - +e[1].slice(0, 4) + 1;
      return e[0] + (n === 1 ? "元年" : " " + n + " 年");
    }).join("／");
  }

  /* ---------- 參照資訊（對照表第 41 列；用詞替換表第 21 列「參照資訊」） ----------
   * 格式照清代檔案檢索系統：引用文字結尾帶「，(YYYY/MM/DD瀏覽)」，日期取按複製當下的本機日期。 */
  function browseDate() {
    const t = new Date();
    return t.getFullYear() + "/" + String(t.getMonth() + 1).padStart(2, "0") + "/" + String(t.getDate()).padStart(2, "0");
  }
  // pa、pb：選取範圍頭尾所在的段（整篇引用不給）
  function citeFor(d, pa, pb) {
    const g1 = pa && pa.g, g2 = pb && pb.g;
    const pg = g1 && g2 && g1 !== g2 ? g1 + "–" + g2 : (g1 || g2 || "");
    return d.cite + (pg ? "，原刊頁 " + pg : "") + "，(" + browseDate() + "瀏覽)";
  }
  function citeBoxHTML(kind, text) {
    return '<div class="tx-cite" data-kind="' + kind + '"><div class="tx-citehead">參照資訊：' +
      '<button type="button" class="tx-copy" data-act="cite-copy" title="複製" aria-label="複製參照資訊">' + COPY_ICON + "</button></div>" +
      '<div class="tx-citetext">' + esc(text) + "</div></div>";
  }

  /* ---------- 狀態 ---------- */
  let root, side, main, form;
  const st = {
    mode: null, token: 0,
    query: null,        // {key, q, scope, mp, terms, rows, nPara, nDoc, ms}
    filters: { year: new Set(), doc: new Set(), side: new Set(), art: new Set(), month: new Set() },
    page: 0, artAll: false, resultsScroll: 0,
    reader: null,       // {docId, d, text, tkey, names}
    catalogVer: null,
  };
  const qkey = (q, scope, mp) => parseTerms(q).join(" ") + "|" + (mp ? "mp" : scope || "all");

  /* ---------- 介面骨架 ---------- */
  function init(el) {
    root = el;
    el.innerHTML =
      '<div class="tx-wrap">' +
      '<form class="tx-bar" autocomplete="off" role="search">' +
      '<input class="tx-q" type="search" name="q" placeholder="檢索全文（多個詞用空白分隔＝都要出現在同一段）" aria-label="檢索詞">' +
      '<button class="btn tx-go" type="submit">檢索</button>' +
      '<fieldset class="tx-scope"><legend class="tx-vh">檢索範圍</legend>' +
      '<label><input type="radio" name="scope" value="" checked>全部</label>' +
      '<label><input type="radio" name="scope" value="official">只搜官方</label>' +
      '<label><input type="radio" name="scope" value="civil">只搜民間</label>' +
      '<label class="tx-mp"><input type="checkbox" name="mp" value="1">只搜民報</label></fieldset>' +
      '<button class="btn tx-clear" type="button" data-act="catalog">文件目錄</button>' +
      "</form>" +
      '<div class="tx-body"><aside class="tx-side" aria-label="後分類與文件資訊"></aside>' +
      '<div class="tx-main" tabindex="-1"></div></div></div>';
    form = el.querySelector(".tx-bar");
    side = el.querySelector(".tx-side");
    main = el.querySelector(".tx-main");
    form.addEventListener("submit", ev => {
      ev.preventDefault();
      const q = form.q.value.trim();
      const scope = form.mp.checked ? "" : form.querySelector("input[name=scope]:checked").value;
      if (!parseTerms(q).length) { E.go("texts", {}); return; }
      E.go("texts", { q, scope, mp: form.mp.checked ? "1" : "" });
    });
    form.mp.addEventListener("change", syncScopeLock);
    el.addEventListener("click", onClick);
    document.addEventListener("keydown", ev => { if (ev.key === "Escape") { closePop(); hideSelCite(); } });
    E.on("version", onVersion);
    // 目錄跟著閱讀位置標出目前文章（桌機 .tx-main 自己捲；窄螢幕整頁捲）
    main.addEventListener("scroll", onReaderScroll, { passive: true });
    window.addEventListener("scroll", onReaderScroll, { passive: true });
    // 選取正文文字後浮出「參照資訊」；按浮框裡的鈕時不要把選取清掉
    document.addEventListener("selectionchange", onSelChange);
    main.addEventListener("mousedown", ev => { if (ev.target.closest(".tx-selcite")) ev.preventDefault(); });
  }
  function syncScopeLock() {
    form.querySelectorAll("input[name=scope]").forEach(r => { r.disabled = form.mp.checked; });
  }
  function syncForm(params) {
    form.q.value = params.q || "";
    const sc = params.mp ? "" : (params.scope === "official" || params.scope === "civil" ? params.scope : "");
    form.querySelectorAll("input[name=scope]").forEach(r => { r.checked = r.value === sc; });
    form.mp.checked = !!params.mp;
    syncScopeLock();
  }

  function show(params) {
    params = params || {};
    syncForm(params);
    closePop();
    hideSelCite();
    if (params.doc) openReader(params.doc, params);
    else if (parseTerms(params.q).length) runSearch(params);
    else renderCatalog();
  }

  /* ---------- 文件目錄 ---------- */
  function renderCatalog() {
    if (st.mode === "results") st.resultsScroll = main.scrollTop;
    st.mode = "catalog"; st.token++;
    const ver = E.state.version;
    st.catalogVer = ver;
    let h = '<div class="tx-pad"><h2 class="tx-h2">文件目錄</h2><p class="note">點文件打開閱讀器；上方輸入檢索詞可全文檢索。「被引段落」＝目前資料版本的引文落在幾個段落。</p>';
    let sideH = '<div class="tx-pad"><h3 class="tx-fh">收錄</h3><table class="grid tx-sum"><thead><tr><th>刊別</th><th>份數</th><th>字數</th></tr></thead><tbody>';
    let totDocs = 0, totChars = 0;
    CORPORA.forEach(c => {
      const list = ranked.filter(d => d.corpus === c);
      if (!list.length) return;
      const chars = list.reduce((s, d) => s + (d.n_chars || 0), 0);
      const cited = list.reduce((s, d) => s + ((d.cited || {})[ver] || 0), 0);
      totDocs += list.length; totChars += chars;
      sideH += "<tr><td>" + esc(corpusLabel[c]) + "</td><td>" + num(list.length) + "</td><td>" + num(chars) + "</td></tr>";
      h += '<section class="tx-group"><h3>' + esc(corpusLabel[c]) + '<span class="muted">　' + num(list.length) + " 份・" +
        num(chars) + " 字・被引段落 " + num(cited) + "</span></h3>" +
        '<table class="grid tx-cat"><thead><tr><th>文件</th><th>日期</th><th class="n">頁數</th><th class="n">段數</th><th class="n">字數</th><th class="n">被引段落</th></tr></thead><tbody>';
      list.forEach(d => {
        const cn = (d.cited || {})[ver] || 0;
        h += '<tr class="tx-catrow" data-doc="' + esc(d.id) + '"><td><button type="button" class="link" data-act="doc" data-doc="' + esc(d.id) + '">' +
          esc(d.title) + "</button></td><td>" + esc(d.date || "—") + '</td><td class="n">' + (d.n_pages ? num(d.n_pages) : "—") +
          '</td><td class="n">' + num(d.n_paras) + '</td><td class="n">' + num(d.n_chars) + '</td><td class="n' + (cn ? " tx-hasc" : "") + '">' + num(cn) + "</td></tr>";
      });
      h += "</tbody></table></section>";
    });
    sideH += '<tr class="tx-tot"><td>合計</td><td>' + num(totDocs) + "</td><td>" + num(totChars) + "</td></tr></tbody></table>" +
      '<p class="note">檢索在瀏覽器裡逐段比對：忽略空白，英文字母不分大小寫，繁簡不轉換。第一次檢索時才載入全文。</p>';
    if (st.query) sideH += '<p><button type="button" class="link" data-act="back-results">回到上次檢索「' + esc(st.query.q) + "」</button></p>";
    sideH += "</div>";
    side.innerHTML = sideH;
    main.innerHTML = h + "</div>";
    main.scrollTop = 0;
  }

  /* ---------- 檢索 ---------- */
  function runSearch(params) {
    const mp = !!params.mp, scope = mp ? "" : (params.scope === "official" || params.scope === "civil" ? params.scope : "");
    const key = qkey(params.q, scope, mp);
    if (st.query && st.query.key === key) {
      const back = st.mode !== "results";
      st.mode = "results"; st.token++;
      renderResults();
      if (back) main.scrollTop = st.resultsScroll;
      return;
    }
    st.mode = "results";
    const token = ++st.token, terms = parseTerms(params.q), corpora = corporaFor(scope, mp);
    if (!corpora.length) { side.innerHTML = ""; main.innerHTML = '<p class="err">這個範圍沒有文件。</p>'; return; }
    const need = corpora.filter(c => !indexes[c]);
    if (need.length) {
      side.innerHTML = "";
      main.innerHTML = '<p class="loading">載入全文：' + need.map(c => esc(corpusLabel[c])).join("、") + "……</p>";
    }
    Promise.all(corpora.map(c => E.load("texts-" + c).then(data => { if (!indexes[c]) indexes[c] = buildIndex(c, data); })))
      .then(() => {
        if (token !== st.token) return;
        const t0 = performance.now();
        const r = search(terms, corpora, scope);
        const ms = Math.round(performance.now() - t0);
        st.query = { key, q: params.q, scope, mp, terms, corpora, rows: r.rows, nPara: r.nPara, nDoc: r.nDoc, ms };
        Object.values(st.filters).forEach(s => s.clear());
        st.page = 0; st.artAll = false;
        renderResults();
        main.scrollTop = 0;
      })
      .catch(err => { if (token === st.token) main.innerHTML = '<p class="err">' + esc(err.message) + "</p>"; });
  }

  const FACETS = ["year", "doc", "side", "art", "month"];
  function passes(row, except) {
    for (let i = 0; i < FACETS.length; i++) {
      const f = FACETS[i], set = st.filters[f];
      if (f !== except && set.size && !set.has(row[f])) return false;
    }
    return true;
  }
  function facetCounts(f) {
    const m = new Map();
    st.query.rows.forEach(r => { if (passes(r, f)) m.set(r[f], (m.get(r[f]) || 0) + 1); });
    st.filters[f].forEach(v => { if (!m.has(v)) m.set(v, 0); });
    return m;
  }
  function facetLabel(f, v) {
    if (f === "year") return v || "無年份";
    if (f === "doc") { const d = E.doc(v); return d ? shortTitle(d) + (d.date && d.corpus === "minpao" ? "（" + d.date + "）" : "") : v; }
    if (f === "side") return SIDE_TEXT[v] || v;
    if (f === "art") return v || "（不屬於任何文章標題）";
    if (f === "month") return v || "無日期";
    return v;
  }
  function facetHTML(f, title, sortFn, limit) {
    const m = facetCounts(f);
    let items = Array.from(m.entries()).sort(sortFn);
    const total = items.length, set = st.filters[f];
    if (limit && items.length > limit) items = items.filter((it, i) => i < limit || set.has(it[0]));
    let h = '<section class="tx-facet"><h3 class="tx-fh">' + title + '<span class="muted">（' + num(total) + "）</span></h3><ul>";
    items.forEach(([v, n]) => {
      const on = set.has(v);
      h += '<li><button type="button" class="tx-fbtn' + (on ? " on" : "") + (n ? "" : " zero") + '" data-f="' + f + '" data-v="' + esc(v) +
        '" aria-pressed="' + on + '"><span class="tx-fl">' + (f === "side" ? '<span class="dot ' + esc(v) + '"></span>' : "") + esc(facetLabel(f, v)) +
        '</span><span class="tx-fn">' + num(n) + "</span></button></li>";
    });
    h += "</ul>";
    if (limit && total > limit) h += '<button type="button" class="link tx-more" data-act="art-all">' + (st.artAll ? "只顯示前 " + limit + " 項" : "顯示全部 " + num(total) + " 項") + "</button>";
    return h + "</section>";
  }
  function monthChart() {
    const all = st.query.rows.filter(r => r.month).map(r => r.month).sort();
    if (!all.length) return "";
    const counts = facetCounts("month");
    const [y0, m0] = all[0].split("-").map(Number), [y1, m1] = all[all.length - 1].split("-").map(Number);
    const months = [];
    for (let y = y0, m = m0; y < y1 || (y === y1 && m <= m1); m === 12 ? (y++, m = 1) : m++) months.push(y + "-" + String(m).padStart(2, "0"));
    const max = Math.max(1, ...months.map(k => counts.get(k) || 0));
    const noDate = counts.get("") || 0, set = st.filters.month;
    let h = '<section class="tx-months" aria-label="依出刊月份的分布"><div class="tx-mhead"><b>依出刊月份</b><span class="muted">（點長條篩選該月；最高 ' + num(max) + " 筆" +
      (noDate ? "；無日期 " + num(noDate) + " 筆不在圖上" : "") + "）</span></div><div class=\"tx-bars\">";
    months.forEach((k, i) => {
      const n = counts.get(k) || 0, on = set.has(k);
      const pct = n ? Math.max(3, Math.round(n / max * 100)) : 0;
      const yl = (i === 0 || k.endsWith("-01")) ? '<span class="tx-yl">' + k.slice(0, 4) + "</span>" : "";
      h += '<button type="button" class="tx-mbar' + (on ? " on" : "") + (n ? "" : " zero") + '" data-f="month" data-v="' + k + '" title="' + k + "：" + num(n) + ' 筆" aria-label="' + k + " " + num(n) + ' 筆" aria-pressed="' + on + '"' +
        (n || on ? "" : " disabled") + '><span class="tx-barfill" style="height:' + pct + '%"></span>' + yl + "</button>";
    });
    return h + "</div></section>";
  }
  function renderResults() {
    const Q = st.query;
    const rows = Q.rows.filter(r => passes(r, null));
    const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
    if (st.page >= pages) st.page = pages - 1;
    // 左欄：後分類
    const byNum = (a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]));
    let sh = '<div class="tx-pad">';
    const active = FACETS.reduce((n, f) => n + st.filters[f].size, 0);
    if (active) {
      sh += '<div class="tx-chips"><b>已篩選</b>';
      FACETS.forEach(f => st.filters[f].forEach(v => {
        sh += '<button type="button" class="tx-chip" data-f="' + f + '" data-v="' + esc(v) + '" title="取消這個篩選">' + esc(facetLabel(f, v)) + " ×</button>";
      }));
      sh += '<button type="button" class="link" data-act="clear-filters">全部清除</button></div>';
    }
    sh += facetHTML("year", "依年份", (a, b) => (a[0] || "9999").localeCompare(b[0] || "9999"));
    sh += facetHTML("side", "依側別", (a, b) => a[0].localeCompare(b[0]) * -1);
    sh += facetHTML("doc", "依文件（期號）", (a, b) => RANK[a[0]] - RANK[b[0]]);
    sh += facetHTML("art", "依文章標題", byNum, st.artAll ? 0 : ART_TOP);
    side.innerHTML = sh + "</div>";
    // 右側：統計、月份分布、KWIC
    const scopeTxt = Q.mp ? "只搜民報" : Q.scope ? (Q.scope === "official" ? "只搜官方" : "只搜民間") : "全部";
    let h = '<div class="tx-pad"><div class="tx-rhead"><h2 class="tx-h2">「' + Q.terms.map(esc).join("」＋「") + "」</h2>" +
      '<p class="tx-stat">共 <b>' + num(Q.rows.length) + "</b> 筆，分布在 " + num(Q.nPara) + " 段、" + num(Q.nDoc) + " 份文件" +
      (rows.length !== Q.rows.length ? "；篩選後 <b>" + num(rows.length) + "</b> 筆" : "") +
      '<span class="muted">（範圍：' + scopeTxt + "；比對用時 " + num(Q.ms) + " 毫秒）</span></p>" +
      (Q.terms.length > 1 ? '<p class="note">每筆以第一個詞「' + esc(Q.terms[0]) + "」為中心；其他詞出現在同一段。</p>" : "") + "</div>";
    if (!Q.rows.length) { main.innerHTML = h + '<p class="muted">沒有命中。</p></div>'; return; }
    h += monthChart();
    h += pager(pages, rows.length);
    h += '<ol class="tx-kwic" start="' + (st.page * PER_PAGE + 1) + '">';
    rows.slice(st.page * PER_PAGE, (st.page + 1) * PER_PAGE).forEach(r => { h += kwicRow(r, Q.terms); });
    h += "</ol>" + pager(pages, rows.length) + "</div>";
    main.innerHTML = h;
  }
  function pager(pages, n) {
    if (pages <= 1) return "";
    const p = st.page;
    let h = '<nav class="tx-pager" aria-label="結果分頁"><button type="button" class="btn" data-page="' + (p - 1) + '"' + (p ? "" : " disabled") + ">上一頁</button>";
    const set = new Set([0, pages - 1]);
    for (let i = p - 2; i <= p + 2; i++) if (i >= 0 && i < pages) set.add(i);
    let last = -1;
    Array.from(set).sort((a, b) => a - b).forEach(i => {
      if (i - last > 1) h += '<span class="muted">…</span>';
      h += '<button type="button" class="btn tx-pn' + (i === p ? " on" : "") + '" data-page="' + i + '"' + (i === p ? ' aria-current="page"' : "") + ">" + (i + 1) + "</button>";
      last = i;
    });
    h += '<button type="button" class="btn" data-page="' + (p + 1) + '"' + (p < pages - 1 ? "" : " disabled") + ">下一頁</button>" +
      '<span class="muted">第 ' + (p * PER_PAGE + 1) + "–" + Math.min(n, (p + 1) * PER_PAGE) + " 筆</span></nav>";
    return h;
  }
  // 把 t[a,b) 轉 HTML，ranges（[起,長]）內的字標成命中
  function hl(t, a, b, ranges) {
    let out = "", pos = a;
    ranges.forEach(([s, l]) => {
      const e = Math.min(b, s + l);
      s = Math.max(s, pos);
      if (s >= e) return;
      out += esc(t.slice(pos, s)) + '<mark class="hit">' + esc(t.slice(s, e)) + "</mark>";
      pos = e;
    });
    return out + esc(t.slice(pos, b));
  }
  function kwicRow(r, terms) {
    const t = r.para.t || "", ranges = paraRanges(t, terms);
    const ws = Math.max(0, r.s - CTX), we = Math.min(t.length, r.e + CTX);
    const others = ranges.filter(x => !(x[0] === r.s && x[1] === r.e - r.s));
    const d = r.d;
    return '<li class="tx-row"><button type="button" class="tx-rowbtn" data-act="hit" data-doc="' + esc(r.doc) + '" data-para="' + esc(r.para.i) + '">' +
      '<span class="tx-kl"><span>' + (ws > 0 ? "…" : "") + hl(t, ws, r.s, others) + "</span></span>" +
      '<mark class="hit tx-kk">' + esc(t.slice(r.s, r.e)) + "</mark>" +
      '<span class="tx-kr">' + hl(t, r.e, we, others) + (we < t.length ? "…" : "") + "</span></button>" +
      '<div class="tx-rmeta"><span class="dot ' + esc(d.side) + '" title="' + esc(SIDE_TEXT[d.side] || "") + '"></span>' + esc(d.title) +
      (d.date && d.corpus !== "minpao" && d.corpus !== "nichinichi" ? "・" + esc(d.date) : "") +
      (r.para.g ? "・原刊頁 " + esc(r.para.g) : "") + (r.art ? "・〈" + esc(r.art) + "〉" : "") + "</div></li>";
  }

  /* ---------- 閱讀器 ---------- */
  function parseHits(h) {
    if (!h) return [];
    if (Array.isArray(h) && Array.isArray(h[0])) return h.map(x => [+x[0], +x[1]]);
    const a = (Array.isArray(h) ? h : String(h).split(/[,;\s]+/)).map(Number).filter(n => !isNaN(n));
    const out = [];
    for (let i = 0; i + 1 < a.length; i += 2) if (a[i + 1] > 0) out.push([a[i], a[i + 1]]);
    return out;
  }
  function pageLabel(p) {
    if (p.g) return "原刊第 " + esc(p.g) + " 頁" + (p.f ? "（PDF p" + esc(p.f) + "）" : "");
    return p.f ? "PDF p" + esc(p.f) : "";
  }
  function openReader(docId, params) {
    const d = E.doc(docId);
    if (st.mode === "results") st.resultsScroll = main.scrollTop;
    if (!d) { st.mode = "reader"; st.reader = null; side.innerHTML = ""; main.innerHTML = '<p class="err">找不到文件：' + esc(docId) + "</p>"; return; }
    const terms = parseTerms(params.q), tkey = terms.join(" ") + "|" + (params.para || "") + "|" + (params.hits || "") +
      "|" + (params.place || "") + "|" + (params.claim || "");
    const R = st.reader;
    if (st.mode === "reader" && R && R.docId === docId && R.tkey === tkey) { focusPara(params); return; }
    st.mode = "reader";
    const token = ++st.token;
    side.innerHTML = "";
    main.innerHTML = '<p class="loading">載入「' + esc(d.title) + "」全文……</p>";
    Promise.all([E.text(docId), E.names(), E.version()]).then(([text, names, ver]) => {
      if (token !== st.token) return;
      if (!text) throw new Error("全文檔裡沒有這份文件：" + docId);
      // 從地點卡進來：記下地點（第 43 列回地圖）與引文（第 44 列對不上時的一行說明）
      const V0 = verInfo(ver), from = params.place && V0.pk[params.place];
      const claim = params.claim ? (ver.claims || []).find(c => c.id === params.claim) || null : null;
      st.reader = { docId, d, text, tkey, names, terms, q: params.q || "", qparams: params,
        from: from ? { key: params.place, name: from.name } : null, claim };
      renderReader(params);
      applyVersion(ver);
      if (ver.id !== E.state.version) E.version().then(applyVersion);
      focusPara(params);
      if (params.q && params.para) ensureQuery(params, token);
    }).catch(err => { if (token === st.token) main.innerHTML = '<p class="err">' + esc(err.message) + "</p>"; });
  }
  /* 第 46 列：從檢索結果進來時，頂端列出目前序位與上一筆／下一筆。
   * 直接用網址打開（沒有先跑檢索）時，在背景補跑同一個檢索再補上序位。 */
  function ensureQuery(params, token) {
    const mp = !!params.mp, scope = mp ? "" : (params.scope === "official" || params.scope === "civil" ? params.scope : "");
    const key = qkey(params.q, scope, mp);
    if (st.query && st.query.key === key) return;
    const terms = parseTerms(params.q), corpora = corporaFor(scope, mp);
    if (!terms.length || !corpora.length) return;
    Promise.all(corpora.map(c => E.load("texts-" + c).then(data => { if (!indexes[c]) indexes[c] = buildIndex(c, data); })))
      .then(() => {
        if (token !== st.token || (st.query && st.query.key === key)) return;
        const t0 = performance.now();
        const r = search(terms, corpora, scope);
        st.query = { key, q: params.q, scope, mp, terms, corpora, rows: r.rows, nPara: r.nPara, nDoc: r.nDoc, ms: Math.round(performance.now() - t0) };
        Object.values(st.filters).forEach(s => s.clear());
        st.page = 0; st.artAll = false; st.resultsScroll = 0;
        renderSeq();
      })
      .catch(() => {});
  }
  function seqInfo() {
    const R = st.reader, Q = st.query, P = R && R.qparams;
    if (!R || !Q || !P || !P.q || !P.para) return null;
    const mp = !!P.mp, scope = mp ? "" : (P.scope === "official" || P.scope === "civil" ? P.scope : "");
    if (Q.key !== qkey(P.q, scope, mp)) return null;
    const rows = Q.rows.filter(r => passes(r, null));
    const same = r => r.doc === R.docId && r.para.i === P.para;
    const i = rows.findIndex(same);
    if (i < 0) return null;
    let j = i;
    while (j + 1 < rows.length && same(rows[j + 1])) j++;
    return { i, j, n: rows.length, prev: i > 0 ? rows[i - 1] : null, next: j + 1 < rows.length ? rows[j + 1] : null };
  }
  function renderSeq() {
    const box = main.querySelector(".tx-seq");
    if (!box || st.mode !== "reader") return;
    const s = seqInfo();
    if (!s) { box.hidden = true; return; }
    const btn = (r, label) => r
      ? '<button type="button" class="btn" data-act="hit" data-doc="' + esc(r.doc) + '" data-para="' + esc(r.para.i) + '">' + label + "</button>"
      : '<button type="button" class="btn" disabled>' + label + "</button>";
    box.innerHTML = "第 " + num(s.i + 1) + (s.j > s.i ? "–" + num(s.j + 1) : "") + " 筆／共 " + num(s.n) + " 筆" + btn(s.prev, "上一筆") + btn(s.next, "下一筆");
    box.hidden = false;
  }
  function renderReader(params) {
    const R = st.reader, d = R.d, text = R.text, terms = R.terms;
    const extra = parseHits(params.hits);
    const open = !window.matchMedia || window.matchMedia("(min-width:761px)").matches ? " open" : "";
    // 左欄：metadata＋文章目錄
    const era = eraLabel(d.date);
    let sh = '<div class="tx-pad"><details class="tx-metabox"' + open + "><summary>文件資訊</summary><dl class=\"tx-meta\">" +
      "<dt>刊名</dt><dd>" + esc(d.corpus_label) + "</dd>" +
      (d.issue != null ? "<dt>期號</dt><dd>第 " + esc(d.issue) + " 號</dd>" : "") +
      "<dt>日期</dt><dd>" + esc(d.date || "—") + (era ? "（" + esc(era) + "）" : "") + "</dd>" +
      // 用詞替換表第 3 列：「側別」→「官方／民間」
      "<dt>官方／民間</dt><dd><span class=\"dot " + esc(d.side) + '"></span>' + esc(SIDE_TEXT[d.side] || d.side) + "</dd>" +
      "<dt>語言</dt><dd>" + esc(LANG[d.lang] || d.lang) + "</dd>" +
      "<dt>OCR 方式</dt><dd>" + esc(d.ocr || "—") + (d.provenance ? '<div class="note">' + esc(d.provenance) + "</div>" : "") + "</dd>" +
      "<dt>頁數</dt><dd>" + (d.n_pages ? num(d.n_pages) : "—") + "</dd>" +
      "<dt>文章數</dt><dd>" + num(d.n_articles) + "</dd>" +
      "<dt>段數</dt><dd>" + num(d.n_paras) + "</dd>" +
      "<dt>字數</dt><dd>" + num(d.n_chars) + "</dd>" +
      '<dt>被引段落</dt><dd class="tx-metacited"></dd></dl>' +
      // 第 3 項決定：來源檔路徑與 SHA-256 收進文件資訊的次層
      '<details class="tx-sub"><summary>來源檔、SHA-256</summary><dl class="tx-meta">' +
      '<dt>來源檔</dt><dd><code class="tx-path">' + esc(d.raw_path) + "</code></dd>" +
      '<dt>SHA-256</dt><dd><code title="' + esc(d.raw_sha256) + '">' + esc((d.raw_sha256 || "").slice(0, 12)) + "</code></dd></dl></details>" +
      citeBoxHTML("doc", citeFor(d)) + "</details>";
    const arts = text.articles || [];
    if (arts.length) {
      // 第 40 列：依原刊頁分組；捲動時標出目前文章（syncToc）
      sh += '<details class="tx-toc"' + open + "><summary>文章目錄（" + num(arts.length) + '）</summary><ol class="tx-tocgroups">';
      let lastPg = null, inGroup = false;
      arts.forEach((a, ai) => {
        const pg = a.page || "";
        if (pg !== lastPg || !inGroup) {
          if (inGroup) sh += "</ol></li>";
          sh += '<li class="tx-tocpg">' + (pg ? '<span class="tx-tocpgh">原刊第 ' + esc(pg) + " 頁</span>" : "") + "<ol>";
          lastPg = pg; inGroup = true;
        }
        sh += '<li class="lv' + Math.min(6, a.level || 1) + '" data-ai="' + ai + '"><button type="button" class="link" data-act="jump" data-pi="' + a.first + '">' + esc(a.title) + "</button></li>";
      });
      if (inGroup) sh += "</ol></li>";
      sh += "</ol></details>";
    }
    side.innerHTML = sh + "</div>";
    side.scrollTop = 0; // 換文件時左欄從頭開始，目錄同步再把目前項目捲進來
    // 右側：工具列＋全文
    const same = ranked.filter(x => x.corpus === d.corpus), at = same.indexOf(d);
    const prev = same[at - 1], next = same[at + 1];
    let nHits = 0;
    const parts = [];
    let lastPage = null;
    text.paras.forEach((p, pi) => {
      const pk = (p.g || "") + "|" + (p.f || "");
      if ((p.g || p.f) && pk !== lastPage) { parts.push('<div class="tx-pgsep" data-pi="' + pi + '"><span>' + pageLabel(p) + "</span></div>"); lastPage = pk; }
      let hits = paraRanges(p.t || "", terms);
      nHits += hits.length;
      if (extra.length && p.i === params.para) hits = hits.concat(extra);
      const k = p.k || "p", hn = /^h[1-6]$/.test(k) ? k.slice(1) : "";
      parts.push('<div class="tx-p tx-k-' + esc(k) + '" id="tx-' + esc(p.i) + '" data-pi="' + pi + '"><div class="tx-pt"' +
        (hn ? ' role="heading" aria-level="' + Math.min(6, +hn + 2) + '"' : "") + ">" + E.paraHTML(p, { hits }) + "</div>" +
        // 第 41 列：每段的「複製引用」拿掉，段落引用改由選取文字觸發；.tx-tools 留給「引文 N」鈕
        '<div class="tx-tools"></div></div>');
    });
    main.innerHTML = '<div class="tx-reader"><div class="tx-rbar">' +
      // 第 43 列：從地點卡進來時，回到原地點卡（沿用地名小卡片的「在地圖上看」字樣）
      (R.from ? '<button type="button" class="btn" data-act="place" data-key="' + esc(R.from.key) + '">← 在地圖上看「' + esc(R.from.name) + "」</button>" : "") +
      (R.q ? '<button type="button" class="btn" data-act="back-results">← 回檢索結果</button>' : "") +
      '<span class="tx-seq" hidden></span>' +
      '<button type="button" class="btn" data-act="catalog">文件目錄</button>' +
      '<b class="tx-rtitle">' + esc(d.title) + "</b>" +
      (terms.length ? '<span class="tx-hitnav">本文件命中 ' + num(nHits) + " 處" + (nHits ? ' <button type="button" class="btn" data-act="hitprev">上一處</button><button type="button" class="btn" data-act="hitnext">下一處</button>' : "") + "</span>" : "") +
      '<span class="tx-pn2">' + (prev ? '<button type="button" class="btn" data-act="doc" data-doc="' + esc(prev.id) + '" title="' + esc(prev.title) + '">上一份</button>' : "") +
      (next ? '<button type="button" class="btn" data-act="doc" data-doc="' + esc(next.id) + '" title="' + esc(next.title) + '">下一份</button>' : "") + "</span>" +
      claimNoteHTML(R, params) + "</div>" +
      '<article class="tx-doc" lang="' + esc(d.lang) + '">' + parts.join("") + "</article>" +
      '<div class="tx-pop" role="dialog" aria-label="地名標記" hidden></div>' +
      '<div class="tx-selcite" role="dialog" aria-label="參照資訊" hidden></div></div>';
    R.hitIdx = -1;
    R.sel = null;
    // 目錄同步用：每篇文章第一段的元素
    R.artEls = arts.map(a => { const p = text.paras[a.first]; return p ? document.getElementById("tx-" + p.i) : null; });
    R.tocCur = -2;
    renderSeq();
  }
  /* 第 44 列：從地點卡帶來的引文沒逐字對上時，在頂端用一行說明開到哪裡（意思照 1856 閱讀器
   * 「Couldn't locate “…” in the transcription — showing the nearest text.」）。
   * 以下兩句是 AI 擬的中譯，不是成品、待使用者重寫（用詞替換表第 6、7 列）。 */
  function claimNoteHTML(R, params) {
    const c = R.claim;
    if (!c || c.doc !== R.docId || c.match === "exact") return "";
    const q = Array.from(c.quote || ""), qs = q.length > 30 ? q.slice(0, 30).join("") + "…" : q.join("");
    let msg = "";
    if (!params.para) msg = "全文裡對不到引文「" + qs + "」，從文件開頭顯示。";
    else if (c.match === "partial" || c.match === "fuzzy") msg = "引文「" + qs + "」沒有逐字命中，開到部分對到的段落。";
    return msg ? '<p class="tx-claimnote">' + esc(msg) + "</p>" : "";
  }
  function applyVersion(ver) {
    const R = st.reader;
    if (!R || st.mode !== "reader") return;
    const V = verInfo(ver);
    R.ver = ver; R.V = V;
    const doc = main.querySelector(".tx-doc");
    if (!doc) return;
    doc.querySelectorAll(".tx-p.cited").forEach(el => {
      el.classList.remove("cited");
      el.querySelectorAll(".tx-cbtn, .tx-claims").forEach(x => x.remove());
    });
    let nCited = 0;
    R.text.paras.forEach(p => {
      const cl = V.cbp[p.i];
      if (!cl) return;
      const el = document.getElementById("tx-" + p.i);
      if (!el) return;
      nCited++;
      el.classList.add("cited");
      el.querySelector(".tx-tools").insertAdjacentHTML("afterbegin",
        '<button type="button" class="tx-tbtn tx-cbtn" data-act="claims" aria-expanded="false" title="展開這段的引文">引文 ' + cl.length + " ▾</button>");
    });
    doc.querySelectorAll("mark.tag").forEach(m => {
      const nm = R.names[+m.dataset.n], key = nm && nm[ver.id];
      m.classList.toggle("tx-tag-none", !(key && V.pk[key]));
    });
    const mc = side.querySelector(".tx-metacited");
    if (mc) {
      const dc = (R.d.cited || {})[ver.id];
      mc.innerHTML = num(dc != null ? dc : nCited) + ' 段<div class="note">' + esc(ver.label) + "</div>";
    }
  }
  function claimsHTML(list) {
    const R = st.reader, V = R.V;
    return '<div class="tx-claims">' + list.map(c => {
      const pv = c.prov || {};
      const pts = (c.points || []).map(x => {
        const p = V.pk[x[0]];
        return '<button type="button" class="link" data-act="place" data-key="' + esc(x[0]) + '">' + esc(p ? p.name : x[0]) + "</button>" +
          '<span class="muted">（' + esc(x[1]) + (x[2] ? "，寫法「" + esc(x[2]) + "」" : "") + "）</span>";
      }).join("、");
      return '<div class="tx-claim ' + esc(c.side) + '"><div class="tx-chead"><span class="dot ' + esc(c.side) + '"></span>' + esc(SIDE_TEXT[c.side] || c.side) +
        (c.date && c.date !== "?" ? '<span class="muted">' + esc(c.date) + "</span>" : "") + "</div>" +
        '<div class="tx-ctext">' + esc(c.claim) + "</div>" +
        (c.quote ? '<div class="tx-cquote">引文：「' + esc(c.quote) + "」</div>" : "") +
        '<div class="tx-cmeta">原文地名：' + esc(c.place_raw || "—") + (c.place_norm && c.place_norm !== c.place_raw ? "（" + esc(c.place_norm) + "）" : "") +
        "<br>地點：" + (pts || '<span class="muted">目前版本沒有對到地點</span>') +
        '<br>比對方式：<span title="' + esc(MATCH_NOTE[c.match] || "") + '">' + esc(MATCH_TEXT[c.match] || c.match) + "</span>" + (c.ratio != null ? "（" + esc(c.ratio) + "）" : "") + "</div>" +
        // 第 3 項決定：引文代碼、模型、prompt、run、chunk 收進次層，點開才見
        '<details class="tx-sub"><summary>模型、prompt 版本、run</summary><div class="tx-cmeta"><code>' + esc(c.id) + "</code>" +
        '<br>模型：<code>' + esc(pv.model || "—") + "</code>" + (pv.provider ? '<span class="muted">（' + esc(pv.provider) + "）</span>" : "") +
        "　prompt 版本：<code>" + esc(pv.prompt_version || "—") + "</code>" +
        (pv.run_id ? "　run：<code>" + esc(pv.run_id) + "</code>" : "") + (pv.chunk != null ? "　chunk " + esc(pv.chunk) : "") + "</div></details></div>";
    }).join("") + "</div>";
  }
  function focusPara(params) {
    if (!params.para) { main.scrollTop = 0; requestAnimationFrame(syncToc); return; }
    const el = document.getElementById("tx-" + params.para);
    if (!el) { E.toast("這份文件裡找不到段落 " + params.para); return; }
    requestAnimationFrame(() => {
      el.scrollIntoView({ block: "center" });
      el.classList.remove("tx-flash"); void el.offsetWidth; el.classList.add("tx-flash");
      syncToc();
    });
  }

  /* ---------- 目錄同步（第 40 列） ---------- */
  let tocRaf = 0;
  function onReaderScroll() {
    if (tocRaf || st.mode !== "reader" || !st.reader) return;
    tocRaf = requestAnimationFrame(() => { tocRaf = 0; syncToc(); });
  }
  function syncToc() {
    const R = st.reader;
    if (!R || st.mode !== "reader" || !R.artEls || !R.artEls.length) return;
    // 閱讀線：頂端列下緣往下三成（focusPara 把目標段捲到中間，線落在它那篇裡）
    const bar = main.querySelector(".tx-rbar"), mr = main.getBoundingClientRect();
    const top0 = bar ? bar.getBoundingClientRect().bottom : Math.max(0, mr.top);
    const bottom0 = Math.min(mr.bottom, window.innerHeight);
    const line = top0 + Math.max(8, (bottom0 - top0) * 0.3);
    // 每篇第一段的位置由上往下遞增：找最後一篇頂端已捲過 line 的
    let lo = 0, hi = R.artEls.length - 1, cur = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, el = R.artEls[mid];
      const top = el ? el.getBoundingClientRect().top : Infinity;
      if (top <= line) { cur = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (cur === R.tocCur) return;
    R.tocCur = cur;
    side.querySelectorAll(".tx-toc li.on").forEach(li => { li.classList.remove("on"); li.removeAttribute("aria-current"); });
    if (cur < 0) return;
    const li = side.querySelector('.tx-toc li[data-ai="' + cur + '"]');
    if (!li) return;
    li.classList.add("on"); li.setAttribute("aria-current", "location");
    // 只在左欄自己能捲時（桌機）把目前項目捲進視野；窄螢幕不動整頁
    if (side.scrollHeight > side.clientHeight + 1 && li.offsetParent) {
      const sr = side.getBoundingClientRect(), lr = li.getBoundingClientRect();
      if (lr.top < sr.top + 4 || lr.bottom > sr.bottom - 4) side.scrollTop += lr.top - sr.top - side.clientHeight / 3;
    }
  }

  /* ---------- 選取文字浮出參照資訊（第 41 列） ---------- */
  let selTimer = 0;
  function onSelChange() {
    if (st.mode !== "reader" || !st.reader) return;
    clearTimeout(selTimer);
    selTimer = setTimeout(showSelCite, 250);
  }
  function selParaEl(node) {
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    const p = el && el.closest(".tx-p");
    return p && main.contains(p) ? p : null;
  }
  function showSelCite() {
    const R = st.reader, box = main.querySelector(".tx-selcite");
    if (!R || !box || st.mode !== "reader") return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount || !String(sel).trim()) { hideSelCite(); return; }
    const range = sel.getRangeAt(0);
    let a = selParaEl(range.startContainer), b = selParaEl(range.endContainer);
    // 選取從段落外（例如頁碼分隔線）開始或結束時，改用範圍內第一個／最後一個段落
    if (!a || !b) {
      const inRange = Array.from(main.querySelectorAll(".tx-doc .tx-p")).filter(p => range.intersectsNode(p));
      a = a || inRange[0]; b = b || inRange[inRange.length - 1];
    }
    if (!a || !b) { hideSelCite(); return; }
    const pa = R.text.paras[+a.dataset.pi], pb = R.text.paras[+b.dataset.pi];
    R.sel = { pa, pb };
    box.innerHTML = citeBoxHTML("sel", citeFor(R.d, pa, pb));
    box.hidden = false;
    const rects = range.getClientRects(), r = rects.length ? rects[rects.length - 1] : range.getBoundingClientRect();
    const mr = main.getBoundingClientRect(), w = box.offsetWidth;
    box.style.top = (r.bottom - mr.top + main.scrollTop + 8) + "px";
    box.style.left = Math.max(8, Math.min(r.left - mr.left + main.scrollLeft, main.clientWidth - w - 8)) + "px";
  }
  function hideSelCite() {
    const box = main && main.querySelector(".tx-selcite");
    if (box) box.hidden = true;
    if (st.reader) st.reader.sel = null;
  }

  /* ---------- 地名小卡片 ---------- */
  function closePop() {
    const pop = main && main.querySelector(".tx-pop");
    if (pop) pop.hidden = true;
  }
  function showTagCard(mark) {
    const R = st.reader, pop = main.querySelector(".tx-pop");
    if (!R || !pop || !R.ver) return;
    const nm = R.names[+mark.dataset.n], ver = R.ver, key = nm && nm[ver.id], pt = key && R.V.pk[key];
    let h = '<div class="tx-pophead">寫法「' + esc(nm ? nm.form : mark.textContent) + '」<button type="button" class="tx-x" data-act="popclose" aria-label="關閉">×</button></div>';
    if (pt) {
      h += '<div class="tx-popname">' + esc(pt.name) + "</div>" +
        "<div>距二林 " + esc(pt.dist_km != null ? (+pt.dist_km).toFixed(1) : "—") + " km・" + scopeLabel(pt) + "</div>" +
        "<div>" + sidesLabel(pt.sides) + "</div>" +
        '<button type="button" class="btn" data-act="place" data-key="' + esc(key) + '">在地圖上看</button>';
    } else h += '<div class="muted">目前版本沒有對到地點。</div>';
    h += '<div class="note">資料版本：' + esc(ver.label) + "</div>";
    pop.innerHTML = h;
    pop.hidden = false;
    const r = mark.getBoundingClientRect(), mr = main.getBoundingClientRect();
    const w = pop.offsetWidth;
    pop.style.top = (r.bottom - mr.top + main.scrollTop + 6) + "px";
    pop.style.left = Math.max(8, Math.min(r.left - mr.left + main.scrollLeft, main.clientWidth - w - 8)) + "px";
  }

  /* ---------- 事件 ---------- */
  function onClick(ev) {
    const t = ev.target;
    const mark = t.closest("mark.tag");
    if (mark && main.contains(mark)) { ev.preventDefault(); showTagCard(mark); return; }
    if (!t.closest(".tx-pop")) closePop();
    const fb = t.closest("[data-f]");
    if (fb && st.query) {
      const set = st.filters[fb.dataset.f], v = fb.dataset.v;
      set.has(v) ? set.delete(v) : set.add(v);
      st.page = 0;
      const sc = side.scrollTop;
      renderResults();
      side.scrollTop = sc;
      return;
    }
    const pb = t.closest("[data-page]");
    if (pb) { st.page = +pb.dataset.page; renderResults(); main.scrollTop = 0; return; }
    const crow = t.closest(".tx-catrow");
    const a = t.closest("[data-act]");
    if (!a && crow) { E.go("texts", { doc: crow.dataset.doc }); return; }
    if (!a) return;
    const act = a.dataset.act, R = st.reader;
    if (act === "catalog") E.go("texts", {});
    else if (act === "doc") E.go("texts", { doc: a.dataset.doc });
    else if (act === "hit") {
      const Q = st.query;
      E.go("texts", { doc: a.dataset.doc, para: a.dataset.para, q: Q.q, scope: Q.scope, mp: Q.mp ? "1" : "" });
    } else if (act === "back-results") {
      const Q = st.query, P = R && R.qparams;
      if (P && P.q) E.go("texts", { q: P.q, scope: P.scope, mp: P.mp });
      else if (Q) E.go("texts", { q: Q.q, scope: Q.scope, mp: Q.mp ? "1" : "" });
    } else if (act === "clear-filters") {
      Object.values(st.filters).forEach(s => s.clear()); st.page = 0; renderResults();
    } else if (act === "art-all") { st.artAll = !st.artAll; renderResults(); }
    else if (act === "jump") {
      const el = main.querySelector('.tx-p[data-pi="' + a.dataset.pi + '"]');
      if (el) { const sep = el.previousElementSibling; (sep && sep.classList.contains("tx-pgsep") ? sep : el).scrollIntoView({ block: "start" }); }
    } else if (act === "cite-copy" && R) {
      // 複製當下重算一次（瀏覽日期取按下的那天）
      const box = a.closest(".tx-cite"), sel = box.dataset.kind === "sel" ? R.sel : null;
      if (box.dataset.kind === "sel" && !sel) return;
      const txt = sel ? citeFor(R.d, sel.pa, sel.pb) : citeFor(R.d);
      box.querySelector(".tx-citetext").textContent = txt;
      E.copy(txt);
    } else if (act === "claims" && R && R.V) {
      const el = a.closest(".tx-p"), p = R.text.paras[+el.dataset.pi];
      const cur = el.querySelector(".tx-claims");
      if (cur) { cur.remove(); a.setAttribute("aria-expanded", "false"); a.textContent = a.textContent.replace("▴", "▾"); }
      else {
        el.insertAdjacentHTML("beforeend", claimsHTML(R.V.cbp[p.i] || []));
        a.setAttribute("aria-expanded", "true"); a.textContent = a.textContent.replace("▾", "▴");
      }
    } else if (act === "place") E.showPlace(a.dataset.key);
    else if (act === "popclose") closePop();
    else if ((act === "hitnext" || act === "hitprev") && R) {
      const hits = main.querySelectorAll(".tx-doc mark.hit");
      if (!hits.length) return;
      R.hitIdx = (R.hitIdx + (act === "hitnext" ? 1 : -1) + hits.length) % hits.length;
      main.querySelectorAll(".tx-doc mark.hit.cur").forEach(x => x.classList.remove("cur"));
      hits[R.hitIdx].classList.add("cur");
      hits[R.hitIdx].scrollIntoView({ block: "center" });
    }
  }
  function onVersion() {
    closePop();
    if (!root) return;
    if (st.mode === "reader") E.version().then(applyVersion);
    else if (st.mode === "catalog" && E.state.tab === "texts") renderCatalog();
    else if (st.mode === "catalog") st.catalogVer = null;
  }

  E.view("texts", {
    init,
    show(params) {
      show(params);
      if (st.mode === "catalog" && st.catalogVer !== E.state.version) renderCatalog();
    },
  });
  // 給測試用（不是對其他分頁的介面）
  E._texts = { norm, parseTerms, paraRanges, buildIndex, search, indexes, corporaFor, citeFor, verInfo, eraLabel };
})();
