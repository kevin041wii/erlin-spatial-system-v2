/* 「流程」分頁：目前資料版本的每一步（輸入、腳本、模型、prompt、輸出、筆數、出處）、
 * 這一版實際讀到的資料（引文筆數、模型分布、引文對回原文的結果）、輸入檔與雜湊、產生器。
 * 所有數字從 data/pipeline.js、data/manifest.js、目前版本的 claims 現算，不寫死。 */
(function () {
  const E = window.ERLIN, esc = E.esc;
  let root = null, token = 0, dirty = false;

  const MATCH_KINDS = [
    ["exact", "exact", "去掉空白與標點後，引文在原文裡找得到"],
    ["partial", "partial", "引文被省略號切開，切開後最長的一段在原文裡找得到"],
    ["fuzzy", "fuzzy", "同一份文件裡有某一段與引文的相似度達 60% 以上"],
    ["none", "none", "對不到"],
    ["no-doc", "no-doc", "來源文件不在文本庫"]
  ];

  const fmtBytes = n => n == null ? "" : n >= 1048576 ? (n / 1048576).toFixed(2) + " MB" : n >= 1024 ? (n / 1024).toFixed(1) + " KB" : n + " B";
  const pct = (n, d) => d ? (n / d * 100).toFixed(1) + "%" : "—";
  const sum = (o, k) => (o && o[k]) || 0;

  // 把文字裡的 `...` 轉成等寬字
  const rich = s => esc(s == null ? "" : s).replace(/`([^`]+)`/g, "<code>$1</code>");
  const sources = s => String(s || "").split(/[；;]\s*/).filter(Boolean).map(x => '<div class="pp-src"><code>' + esc(x.trim()) + "</code></div>").join("") || "—";
  const shaCell = full => full ? '<button class="link mono pp-sha" data-copy="' + esc(full) + '" title="點一下複製完整 SHA-256：' + esc(full) + '">' + esc(full.slice(0, 16)) + "</button>" : "—";

  function field(label, html, cls) {
    return '<div class="pp-f ' + (cls || "") + '"><dt>' + label + "</dt><dd>" + html + "</dd></div>";
  }

  function stepCard(s, i, n) {
    const arrow = i < n - 1 ? '<div class="pp-arrow" aria-hidden="true">↓</div>' : "";
    return '<article class="pp-step"><h4>' + rich(s.step) + "</h4><dl>" +
      field("輸入", rich(s.inputs)) + field("腳本", rich(s.script)) + field("模型與參數", rich(s.model)) +
      field("prompt", rich(s.prompt)) + field("輸出", rich(s.outputs)) + field("筆數", rich(s.counts)) +
      field("出處", sources(s.source), "pp-f-src") + "</dl></article>" + arrow;
  }

  function matchTable(live) {
    const o = live.match.official || {}, c = live.match.civil || {};
    const nO = (live.claims && live.claims.official) || MATCH_KINDS.reduce((a, k) => a + sum(o, k[0]), 0);
    const nC = (live.claims && live.claims.civil) || MATCH_KINDS.reduce((a, k) => a + sum(c, k[0]), 0);
    const known = new Set(MATCH_KINDS.map(k => k[0]));
    const extra = Object.keys(Object.assign({}, o, c)).filter(k => !known.has(k)).map(k => [k, k, "（資料裡出現、此頁未定義的類別）"]);
    const rows = MATCH_KINDS.concat(extra).map(k => {
      const a = sum(o, k[0]), b = sum(c, k[0]);
      return "<tr><td><code>" + esc(k[1]) + "</code></td><td>" + a + '</td><td class="pp-pct">' + pct(a, nO) + "</td><td>" + b +
        '</td><td class="pp-pct">' + pct(b, nC) + "</td><td>" + (a + b) + '</td><td class="pp-pct">' + pct(a + b, nO + nC) + "</td><td>" + esc(k[2]) + "</td></tr>";
    }).join("");
    return '<table class="grid pp-table"><thead><tr><th>類別</th><th>官方</th><th>%</th><th>民間</th><th>%</th><th>合計</th><th>%</th><th>意思</th></tr></thead><tbody>' + rows +
      '</tbody><tfoot><tr><td>合計</td><td>' + nO + "</td><td></td><td>" + nC + "</td><td></td><td>" + (nO + nC) + "</td><td></td><td></td></tr></tfoot></table>";
  }

  function liveSection(v, pl) {
    const live = pl.live;
    if (!live) return '<p class="err">這個版本沒有「實際讀到的資料」統計。</p>';
    const nO = live.claims.official, nC = live.claims.civil, tot = nO + nC;
    const models = (live.models || []).map(m => "<tr><td>" + esc(m.provider) + "</td><td><code>" + esc(m.model) + "</code></td><td>" + m.n + '</td><td class="pp-pct">' + pct(m.n, tot) + "</td></tr>").join("");
    const prompts = (live.prompts || []).map(p => '<tr><td><code>' + esc(p.sha256_12) + "</code></td><td>" + p.n + '</td><td class="pp-pct">' + pct(p.n, tot) + "</td></tr>").join("");
    // 抽取參數：直接由這一版的 claims 現算
    const dist = (fn) => { const m = new Map(); v.claims.forEach(c => { const k = fn(c); m.set(k, (m.get(k) || 0) + 1); }); return [...m.entries()].sort((a, b) => b[1] - a[1]); };
    const params = [
      ["run_id（抽取批次）", c => c.prov && c.prov.run_id], ["reasoning_effort", c => c.prov && c.prov.reasoning_effort],
      ["max_tokens", c => c.prov && c.prov.max_tokens], ["temperature", c => c.prov && c.prov.temperature],
      ["prompt_version", c => c.prov && c.prov.prompt_version], ["script_sha256（前 12 碼）", c => c.prov && c.prov.script_sha256 && c.prov.script_sha256.slice(0, 12)]
    ].map(p => {
      const d = dist(p[1]);
      const cells = d.map(([k, n]) => (k == null ? "<span class=\"muted\">（資料裡沒有這個欄位）</span>" : "<code>" + esc(k) + "</code>") + " × " + n).join("；");
      return "<tr><td>" + p[0] + "</td><td>" + d.length + "</td><td>" + cells + "</td></tr>";
    }).join("");
    let mismatch;
    if (live.count_mismatch && live.count_mismatch.length) {
      mismatch = '<p>稽核檔記載的引文數與本系統能連結的引文數不同的地點如下（共 ' + live.count_mismatch.length + ' 個）。「稽核檔」指當初算出這一版地點引文數的檔案；「本系統」指本頁用這一版 claims 與地點對應後數出來的筆數。</p>' +
        '<table class="grid pp-table"><thead><tr><th>地點鍵</th><th>名稱</th><th>稽核檔官方</th><th>本系統官方</th><th>稽核檔民間</th><th>本系統民間</th><th>差（本系統−稽核檔）</th></tr></thead><tbody>' +
        live.count_mismatch.map(r => { const d = (r[3] - r[2]) + "／" + (r[5] - r[4]); return "<tr><td><code>" + esc(r[0]) + "</code></td><td>" + esc(r[1]) + "</td><td>" + r[2] + "</td><td>" + r[3] + "</td><td>" + r[4] + "</td><td>" + r[5] + '</td><td title="官方差／民間差">' + d + "</td></tr>"; }).join("") +
        "</tbody></table>";
    } else mismatch = '<p class="muted">這一版稽核檔與本系統的地點引文數沒有不同的地點。</p>';
    return '<div class="pp-cards">' +
      '<div class="pp-card"><b>' + tot + "</b><span>引文（官方 " + nO + "／民間 " + nC + ")</span></div>" +
      '<div class="pp-card"><b>' + live.with_point + "</b><span>對到地點的引文（" + pct(live.with_point, tot) + "）</span></div>" +
      '<div class="pp-card"><b>' + v.summary.points + "</b><span>地點</span></div></div>" +
      "<h3>使用的模型</h3>" + '<table class="grid pp-table"><thead><tr><th>provider</th><th>model</th><th>引文筆數</th><th>%</th></tr></thead><tbody>' + models + "</tbody></table>" +
      "<h3>prompt 的 SHA-256（前 12 碼）</h3>" + '<table class="grid pp-table"><thead><tr><th>sha256_12</th><th>引文筆數</th><th>%</th></tr></thead><tbody>' + prompts + "</tbody></table>" +
      "<h3>抽取參數（由這一版的引文逐筆統計）</h3>" + '<table class="grid pp-table"><thead><tr><th>欄位</th><th>不同值數</th><th>值 × 筆數</th></tr></thead><tbody>' + params + "</tbody></table>" +
      "<h3>引文能不能對回原文</h3>" + '<p class="note">每筆引文都試著在文本庫裡找到它出自哪一段。結果分五類：</p>' + matchTable(live) +
      "<h3>稽核檔與本系統的引文數差異</h3>" + mismatch;
  }

  function manifestSection(m) {
    const inputs = (m.inputs || []).map(i => "<tr><td><code>" + esc(i.path) + "</code></td><td>" + esc(i.role) + "</td><td>" + fmtBytes(i.bytes) + "</td><td>" + shaCell(i.sha256) + "</td></tr>").join("");
    const builder = (m.builder || []).map(i => "<tr><td><code>" + esc(i.path) + "</code></td><td>" + shaCell(i.sha256) + "</td></tr>").join("");
    return '<p class="note">產生時間 <b>' + esc(m.built_at) + "</b>；vault HEAD " + shaCell(m.vault_head) + "（點 SHA 可複製完整碼）。輸入檔清單是整個系統共用的，不分資料版本。</p>" +
      "<h3>輸入檔與雜湊（" + (m.inputs || []).length + " 個）</h3>" +
      '<table class="grid pp-table"><thead><tr><th>路徑（相對 vault 根目錄）</th><th>用途</th><th>大小</th><th>SHA-256（前 16 碼）</th></tr></thead><tbody>' + inputs + "</tbody></table>" +
      "<h3>產生器（" + (m.builder || []).length + " 個檔案）</h3>" +
      '<table class="grid pp-table"><thead><tr><th>路徑</th><th>SHA-256（前 16 碼）</th></tr></thead><tbody>' + builder + "</tbody></table>";
  }

  function render() {
    dirty = false;
    const my = ++token;
    root.querySelector(".pp-body").innerHTML = '<p class="loading">載入流程資料…</p>';
    Promise.all([E.load("pipeline"), E.version()]).then(([pl, v]) => {
      if (my !== token) return;
      const m = E.data.manifest || {};
      const p = pl[v.id];
      let html = '<p class="note">目前資料版本：<b>' + esc(v.label) + "</b>。" + esc(v.scene_rule || "") + "</p>";
      if (!p) { html += '<p class="err">流程資料裡沒有這個版本。</p>'; }
      else {
        const steps = p.steps || [];
        html += "<h2>這一版怎麼做出來的（" + steps.length + " 步）</h2>" +
          '<p class="note">下面的步驟表是子代理從 vault 裡的紀錄盤點出來的（出處見 <code>projects/gis-internship/qa/qa-20261119-erlin-system-v2-data-inventory.md</code> 與同名 <code>.json</code>），尚未逐條覆核。每一步最後一欄是它依據的檔案與行號。</p>' +
          '<div class="pp-flow">' + steps.map((s, i) => stepCard(s, i, steps.length)).join("") + "</div>" +
          "<h2>這一版實際讀到的資料</h2>" + liveSection(v, p);
      }
      html += "<h2>產生紀錄</h2>" + manifestSection(m);
      root.querySelector(".pp-body").innerHTML = html;
    }).catch(e => { if (my === token) root.querySelector(".pp-body").innerHTML = '<p class="err">流程頁載入失敗：' + esc(e.message) + "</p>"; });
  }

  E.view("pipeline", {
    init(el) {
      root = el;
      el.innerHTML = '<div class="page pp"><h2 class="pp-title">流程與資料來源</h2><div class="pp-body"></div></div>';
      el.addEventListener("click", ev => {
        const b = ev.target.closest("[data-copy]");
        if (b) E.copy(b.getAttribute("data-copy"));
      });
      E.on("version", () => { if (E.state.tab === "pipeline") render(); else dirty = true; });
    },
    show() { if (dirty || !root.querySelector(".pp-body").children.length) render(); }
  });
})();
