/* 「資料與匯出」（data）與「說明」（about）兩個分頁。
 * 匯出檔清單來自 data/exports.js（由匯出器產生；不存在時顯示提示）。
 * 欄位說明裡「目前版本」的筆數與值，由目前資料版本的 claims 現算。 */
(function () {
  const E = window.ERLIN, esc = E.esc;
  const fmtBytes = n => n == null ? "" : n >= 1048576 ? (n / 1048576).toFixed(2) + " MB" : n >= 1024 ? (n / 1024).toFixed(1) + " KB" : n + " B";
  const pct = (n, d) => d ? (n / d * 100).toFixed(1) + "%" : "—";
  const nf = n => Number(n).toLocaleString("en-US");
  const shaCell = full => full ? '<button class="link mono dx-sha" data-copy="' + esc(full) + '" title="點一下複製完整 SHA-256：' + esc(full) + '">' + esc(full.slice(0, 16)) + "</button>" : "—";
  const copyHandler = el => el.addEventListener("click", ev => { const b = ev.target.closest("[data-copy]"); if (b) E.copy(b.getAttribute("data-copy")); });
  const MISSING_EXPORTS = "匯出檔尚未產生，請在 erlin-corpus/scripts 下執行 python -m system_v2.build --exports";

  /* ============ 資料與匯出 ============ */
  const CLAIM_FIELDS = [
    ["id", "字串", "引文編號；前綴是資料版本（aug／d53），o 開頭是官方、c 開頭是民間", ""],
    ["side", "列舉", "這筆引文出自官方文本（official）或民間文本（civil）", "enum"],
    ["doc", "字串", "來源文件的 doc_id，對應文件目錄與文本庫", ""],
    ["date", "字串", "引文所述事情的日期，照抽取時的寫法；可能是區間、帶「~」或是「?」（不確定）", ""],
    ["quote", "字串", "從原文摘出的一段原字，用來回查原文", ""],
    ["claim", "字串", "模型用白話寫成的一句話：誰在何處做了什麼", ""],
    ["place_raw", "字串", "原文裡的主要地名，原字照錄", ""],
    ["place_norm", "字串", "規範化後的地名；值為「?」表示沒有填入規範名稱", ""],
    ["place_type", "列舉", "地名的空間類型：點、面、相對位置、線、不定", "enum"],
    ["event_type", "列舉", "事件類型的受控詞（例如 price_dispute 蔗價爭議、clash 衝突、arrest_trial 檢舉預審判決）", "enum"],
    ["actors", "陣列", "原文裡出現的行動者（人名、職稱或群體）", ""],
    ["related", "陣列", "同一句話裡的其他地名，原字照錄", ""],
    ["confidence", "列舉", "抽取時標的信心：high 原文直接、medium 需輕度推論、low 模糊", "enum"],
    ["lang", "列舉", "引文的語言：zh 中文、ja 日文", "enum"],
    ["prov.run_id", "字串", "抽取批次編號", "enum"],
    ["prov.provider", "字串", "模型服務的 API 位址", "enum"],
    ["prov.model", "字串", "抽取用的模型名稱", "enum"],
    ["prov.response_model", "字串", "服務回傳的模型名稱（只有部分版本有）", "enum"],
    ["prov.temperature", "數字", "取樣溫度；欄位存在才代表抽取時有設定", "enum"],
    ["prov.reasoning_effort", "字串", "模型的推理強度設定", "enum"],
    ["prov.max_tokens", "數字", "單次輸出的 token 上限", "enum"],
    ["prov.prompt_version", "字串", "prompt 的版本日期", "enum"],
    ["prov.prompt_sha256", "字串", "prompt 內容的 SHA-256", ""],
    ["prov.schema_sha256", "字串", "輸出格式規格的 SHA-256", ""],
    ["prov.script_sha256", "字串", "抽取腳本的 SHA-256", ""],
    ["prov.script_commit", "字串", "抽取腳本當時的 git commit", ""],
    ["prov.extracted_at", "字串", "抽取完成的時間", ""],
    ["prov.src_file", "字串", "餵給模型的來源檔名（raw 底下）", ""],
    ["prov.chunk", "數字", "來源檔被切成幾段後，這筆出自第幾段", ""],
    ["prov.chunk_sha256", "字串", "該段文字的 SHA-256", ""],
    ["prov.attempts", "數字", "該段抽了幾次才成功", "enum"],
    ["prov.d3_rule", "字串", "相關性過濾（D3）留下這筆的規則（只有部分版本有）", "enum"],
    ["points", "陣列", "這筆引文對到的地點，每項為 [地點鍵, main 或 related, 引文中的名稱]；main 是主地名，related 是同句其他地名", ""],
    ["match", "列舉", "引文對回原文的結果：exact、partial、fuzzy、none、no-doc（意思見「流程」分頁）", "enum"],
    ["paras", "陣列", "對到的原文段落 para_id，可在文本庫打開", ""],
    ["ratio", "數字", "對回原文的比例：exact 為 1；fuzzy 與 none 是最相近的一段與引文的相似程度", ""]
  ];
  const POINT_FIELDS = [
    ["key", "地點的唯一鍵，引文的 points 用它指過來"],
    ["name", "地點的顯示名稱（合併過的寫法用「/」連接）"],
    ["lat", "緯度（WGS84）"],
    ["lon", "經度（WGS84）"],
    ["sides", "這個地點出現在哪一邊的引文：official、civil，兩個都有就是兩邊都有"],
    ["scope", "event 是事件現場，background 是現場之外；判斷規則依資料版本不同，見「說明」分頁"],
    ["dist_km", "距二林庄役場的公里數"],
    ["event", "是否為事件現場（true／false）；與 scope 一致"],
    ["circle20", "是否在以二林庄役場為圓心、半徑 20 km 的圓內（只有部分版本有）"],
    ["n_official", "對到這個地點的官方引文筆數"],
    ["n_civil", "對到這個地點的民間引文筆數"],
    ["names", "引文裡指這個地點用過的寫法與次數（只有部分版本有）"],
    ["notes", "地點的備註（例如合併過哪些 key、為何合併）"],
    ["coord_source", "座標的來源"],
    ["extra", "補充欄位，沒有就是空字串"]
  ];

  const getPath = (o, path) => path.split(".").reduce((a, k) => (a == null ? undefined : a[k]), o);
  const short = (x, n) => { const s = typeof x === "string" ? x : JSON.stringify(x); return s.length > n ? s.slice(0, n) + "…" : s; };

  function codebookHTML(v) {
    const cs = v.claims || [], N = cs.length;
    const rows = CLAIM_FIELDS.map(f => {
      const vals = cs.map(c => getPath(c, f[0]));
      const present = vals.filter(x => x !== undefined).length;
      let eg = "";
      if (!present) eg = '<span class="muted">這個版本的引文沒有這個欄位</span>';
      else if (f[3] === "enum") {
        const m = new Map(); vals.forEach(x => { if (x !== undefined) m.set(String(x), (m.get(String(x)) || 0) + 1); });
        const arr = [...m.entries()].sort((a, b) => b[1] - a[1]);
        eg = arr.slice(0, 10).map(([k, n]) => "<code>" + esc(short(k, 40)) + "</code> × " + n).join("；") + (arr.length > 10 ? "；…共 " + arr.length + " 種" : "");
      } else {
        const x = vals.find(y => y !== undefined && y !== "" && !(Array.isArray(y) && !y.length));
        eg = x === undefined ? '<span class="muted">（皆為空）</span>' : "<code>" + esc(short(x, 48)) + "</code>";
      }
      return "<tr><td><code>" + f[0] + "</code></td><td>" + f[1] + "</td><td>" + esc(f[2]) + "</td><td>" + present + "／" + N + "</td><td>" + eg + "</td></tr>";
    }).join("");
    const ps = v.points || [];
    const prow = POINT_FIELDS.map(f => {
      const present = ps.filter(p => p[f[0]] !== undefined).length;
      const x = ps.map(p => p[f[0]]).find(y => y !== undefined && y !== "" && !(Array.isArray(y) && !y.length) && !(y && typeof y === "object" && !Array.isArray(y) && !Object.keys(y).length));
      return "<tr><td><code>" + f[0] + "</code></td><td>" + esc(f[1]) + "</td><td>" + present + "／" + ps.length + "</td><td>" + (x === undefined ? '<span class="muted">—</span>' : "<code>" + esc(short(x, 48)) + "</code>") + "</td></tr>";
    }).join("");
    return '<p class="note">下面的筆數與值是用目前資料版本（' + esc(v.label) + "）的 " + N + " 筆引文、" + ps.length + " 個地點現算的；換版本會跟著變。</p>" +
      "<h3>引文（claims）的欄位</h3>" +
      '<table class="grid dx-table"><thead><tr><th>欄位</th><th>型別</th><th>意義</th><th>有此欄位的筆數</th><th>範例或值的分布</th></tr></thead><tbody>' + rows + "</tbody></table>" +
      "<h3>地點（points）的欄位</h3>" +
      '<table class="grid dx-table"><thead><tr><th>欄位</th><th>意義</th><th>有此欄位的地點數</th><th>範例</th></tr></thead><tbody>' + prow + "</tbody></table>";
  }

  function docsSummaryHTML() {
    const docs = E.docs || [];
    const agg = (list, keyFn, labelFn) => {
      const m = new Map();
      list.forEach(d => {
        const k = keyFn(d); const r = m.get(k) || { label: labelFn(d), n: 0, pages: 0, articles: 0, paras: 0, chars: 0, cited: 0 };
        r.n++; r.pages += d.n_pages || 0; r.articles += d.n_articles || 0; r.paras += d.n_paras || 0; r.chars += d.n_chars || 0; m.set(k, r);
      });
      return [...m.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    };
    const tr = (r, label) => "<tr><td>" + esc(label) + "</td><td>" + r.n + "</td><td>" + (r.pages ? nf(r.pages) : "—") + "</td><td>" + nf(r.articles) + "</td><td>" + nf(r.paras) + "</td><td>" + nf(r.chars) + "</td></tr>";
    const head = '<thead><tr><th>分組</th><th>份數</th><th>頁數</th><th>文章數</th><th>段數</th><th>字數</th></tr></thead>';
    const byCorpus = agg(docs, d => d.corpus, d => d.corpus_label + "（" + (E.SIDE[d.side] || d.side) + "）");
    const total = { n: 0, pages: 0, articles: 0, paras: 0, chars: 0 };
    byCorpus.forEach(([, r]) => ["n", "pages", "articles", "paras", "chars"].forEach(k => total[k] += r[k]));
    const mp = docs.filter(d => d.corpus === "minpao");
    const byYear = agg(mp, d => d.year, d => d.year + " 年");
    return '<p class="note">依文件目錄（data/docs.js）計算。頁數是原刊頁數；《臺灣日日新報》每份是一個版面、沒有分頁，所以頁數留空。</p>' +
      '<table class="grid dx-table">' + head + "<tbody>" + byCorpus.map(([, r]) => tr(r, r.label)).join("") +
      "</tbody><tfoot>" + tr(total, "合計") + "</tfoot></table>" +
      "<h3>《臺灣民報》依年份</h3>" +
      '<table class="grid dx-table">' + head + "<tbody>" + byYear.map(([, r]) => tr(r, r.label)).join("") + "</tbody></table>";
  }

  function exportsHTML(ex) {
    const files = ex.files || [];
    const total = files.reduce((a, f) => a + (f.bytes || 0), 0);
    const rows = files.map(f => {
      const name = String(f.path).split("/").pop();
      return "<tr><td><code>" + esc(f.path) + "</code></td><td>" + esc(f.format || "") + "</td><td>" + esc(f.desc || "") + "</td><td>" + fmtBytes(f.bytes) + "</td><td>" + shaCell(f.sha256) +
        '</td><td><a class="btn dx-dl" href="' + esc(f.path) + '" download="' + esc(name) + '">下載</a></td></tr>';
    }).join("");
    return '<p class="note">共 ' + files.length + " 個檔，合計 " + fmtBytes(total) + (ex.generated ? "；產生時間 " + esc(ex.generated) : "") + "。路徑相對於 erlin-system-v2 資料夾；點 SHA 可複製完整碼。</p>" +
      '<table class="grid dx-table"><thead><tr><th>檔案</th><th>格式</th><th>說明</th><th>大小</th><th>SHA-256（前 16 碼）</th><th></th></tr></thead><tbody>' + rows + "</tbody></table>";
  }

  function docuskyHTML() {
    return '<details class="dx-help" open><summary>怎麼把 DocuXML 上傳到 DocuSky</summary>' +
      '<p class="note">步驟以 DocuSky 官方說明為準；以下是一般步驟，待核對官方說明。查證紀錄在 <code>projects/gis-internship/qa/qa-20261119-dh-standards-and-systems-research.md</code> 第 1 節。</p>' +
      "<ol><li>登入 DocuSky（帳號由 DocuSky 人工核定；紀錄裡 FAQ 寫三天內完成）。</li>" +
      "<li>進入「個人資料庫」（紀錄裡該頁名稱為「我的資料庫」）。</li>" +
      "<li>新增文獻集，選上載單份 DocuXML 檔，選擇上面清單裡的 DocuXML 檔。</li>" +
      "<li>建庫失敗時，可先用 DocuSky 的 DocuXML 檢測工具（<code>https://docusky.org.tw/DocuSky/docuTools/DocuxmlValidator/</code>）找原因。</li></ol>" +
      '<p class="note">紀錄裡兩個官方頁面對檔案大小上限的寫法不一致（DocuXML 1.3 Scheme 寫 100MB，我的資料庫頁寫 120 MB），哪個是現行限制未查證；上傳前請對照該檔的大小。</p></details>';
  }

  let dxRoot = null, dxToken = 0, dxDirty = false;
  function loadExports(force) {
    if (!force && E.data.exports) return Promise.resolve(E.data.exports);
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "data/exports.js" + (force ? "?t=" + Date.now() : "");
      s.onload = () => E.data.exports ? resolve(E.data.exports) : reject(new Error(MISSING_EXPORTS));
      s.onerror = () => { s.remove(); reject(new Error(MISSING_EXPORTS)); };
      document.head.appendChild(s);
    });
  }
  function renderExports(force) {
    const box = dxRoot.querySelector(".dx-exports");
    box.innerHTML = '<p class="loading">載入匯出檔清單…</p>';
    loadExports(force).then(ex => { box.innerHTML = exportsHTML(ex); })
      .catch(e => { box.innerHTML = '<p class="err">' + esc(e.message) + '</p><p><button class="btn dx-recheck">重新檢查</button></p>'; });
  }
  function renderCodebook() {
    dxDirty = false;
    const my = ++dxToken, box = dxRoot.querySelector(".dx-codebook");
    E.version().then(v => { if (my === dxToken) box.innerHTML = codebookHTML(v); })
      .catch(e => { if (my === dxToken) box.innerHTML = '<p class="err">讀不到版本資料：' + esc(e.message) + "</p>"; });
  }

  E.view("data", {
    init(el) {
      dxRoot = el;
      el.innerHTML = '<div class="page dx"><h2>匯出檔</h2><div class="dx-exports"></div>' + docuskyHTML() +
        '<h2>欄位說明</h2><div class="dx-codebook"><p class="loading">載入…</p></div><h2>文件目錄摘要</h2><div class="dx-docs"></div></div>';
      copyHandler(el);
      el.addEventListener("click", ev => { if (ev.target.closest(".dx-recheck")) renderExports(true); });
      el.querySelector(".dx-docs").innerHTML = docsSummaryHTML();
      E.on("version", () => { if (E.state.tab === "data") renderCodebook(); else dxDirty = true; });
      renderExports(false);
      renderCodebook();
    },
    show() { if (dxDirty) renderCodebook(); }
  });

  /* ============ 說明 ============ */
  const SUMMARY_ROWS = [
    ["points", "地點"], ["official", "官方文本有的地點"], ["civil", "民間文本有的地點"], ["shared", "兩邊都有的地點"], ["jaccard", "地點重疊度（Jaccard）"],
    ["event", "事件現場的地點"], ["event_official", "事件現場：官方有的地點"], ["event_civil", "事件現場：民間有的地點"], ["event_shared", "事件現場：兩邊都有的地點"], ["event_jaccard", "事件現場的重疊度（Jaccard）"]
  ];

  function versionsTable(m, pl) {
    const vs = m.versions || [];
    const head = "<tr><th></th>" + vs.map(v => "<th>" + esc(v.label) + "</th>").join("") + "</tr>";
    const row = (label, fn) => "<tr><th>" + label + "</th>" + vs.map(v => "<td>" + fn(v) + "</td>").join("") + "</tr>";
    let body = row("說明", v => esc(v.note)) + row("事件現場的判斷", v => esc(v.scene_rule));
    body += row("引文（官方／民間）", v => { const c = pl && pl[v.id] && pl[v.id].live && pl[v.id].live.claims; return c ? (c.official + c.civil) + "（" + c.official + "／" + c.civil + "）" : "—"; });
    SUMMARY_ROWS.forEach(r => { body += row(r[1], v => v.summary && v.summary[r[0]] != null ? esc(v.summary[r[0]]) : "—"); });
    return '<table class="grid ab-table"><thead>' + head + "</thead><tbody>" + body + "</tbody></table>";
  }

  function limitsList(m) {
    const ls = m.link_stats || {};
    const vs = m.versions || [];
    const stat = v => {
      const a = (ls[v.id] || {}).all || {}; const t = Object.values(a).reduce((x, y) => x + y, 0);
      const g = k => a[k] || 0;
      return esc(v.label) + "：引文 " + t + " 筆，exact " + g("exact") + "（" + pct(g("exact"), t) + "）、partial " + g("partial") + "、fuzzy " + g("fuzzy") + "、none " + g("none") + "、no-doc " + g("no-doc");
    };
    const aug = vs.find(v => v.id === "aug");
    const a = aug && (ls.aug || {}).all || {};
    const augGap = aug ? (a.partial || 0) + (a.fuzzy || 0) + (a.none || 0) : 0;
    return "<ol class='ab-limits'>" +
      "<li><b>民報 OCR 未逐字校對。</b>《臺灣民報》全文來自 OCR，沒有逐字對照原刊，文字裡可能有認錯的字。</li>" +
      "<li><b>地名標記是自動比對，不是人工標註。</b>原文裡的地名用名稱表比對標出，可能誤標，也可能漏標。</li>" +
      "<li><b>引文不是每一筆都能完整對回原文。</b>" + vs.map(stat).join("；") + "。partial、fuzzy、none 的引文，原文段落可能對錯或對不到，各筆的結果見「流程」分頁與每筆引文的 match 欄位。</li>" +
      "<li><b>8 月版的部分引文對不回現行 raw。</b>8 月版抽取時用的 raw 在 9–10 月經過校訂，所以部分引文與現行 raw 的字不一樣" + (aug ? "（8 月版 partial、fuzzy、none 共 " + augGap + " 筆）" : "") + "。</li>" +
      "<li><b>糖廠是依名稱判斷。</b>哪些地點算糖廠，是看名稱判斷的，不是另外查證。</li></ol>";
  }

  function citeHTML() {
    const d = (E.docs || []).find(x => x.corpus === "minpao");
    if (!d) return '<p class="muted">文件目錄裡沒有《臺灣民報》。</p>';
    // 2026-12-08：第 3 段閱讀器拿掉每段的「複製引用」，改成整篇「參照資訊」＋選取文字浮出（texts.js citeFor），範例跟著用同一個格式。
    const c = E._texts && E._texts.citeFor ? E._texts.citeFor(d) : d.cite;
    // 下面這句說明是 Claude Code 擬的草稿：不是成品、待使用者重寫。
    return "<p>文本庫裡打開一份文件，「文件資訊」最下面有整篇的「參照資訊」，按旁邊的複製鈕就能複製；選取正文的文字，會浮出同樣的框，多帶選取處的原刊頁。格式範例（由文件目錄裡第一份《臺灣民報》的 cite 欄位現算，瀏覽日期是今天）：</p>" +
      '<p class="ab-cite"><code>' + esc(c) + '</code> <button class="btn" data-copy="' + esc(c) + '">複製這一行</button></p>';
  }

  function perfHTML() {
    const m = E.data.manifest || {};
    const outs = {}; (m.outputs || []).forEach(o => { outs[String(o.path).split("/").pop()] = o.bytes; });
    let res = [];
    try { res = performance.getEntriesByType("resource"); } catch (e) { /* 舊瀏覽器 */ }
    const base = u => u.split("?")[0].split("#")[0];
    const dataRes = res.filter(r => /\/data\/[^/]+\.js$/.test(base(r.name)) && !(r.responseStatus >= 400));
    const sizeOf = r => r.transferSize || r.encodedBodySize || r.decodedBodySize || 0;
    const measured = dataRes.reduce((a, r) => a + sizeOf(r), 0);
    const useManifest = dataRes.length > 0 && measured === 0;
    const rows = dataRes.map(r => {
      const nm = base(r.name).split("/").pop();
      const sz = useManifest ? outs[nm] : sizeOf(r);
      return "<tr><td><code>data/" + esc(nm) + "</code></td><td>" + (sz == null ? "—" : fmtBytes(sz)) + "</td><td>" + (r.duration ? r.duration.toFixed(0) + " ms" : "—") + "</td></tr>";
    }).join("");
    const totalBytes = useManifest ? dataRes.reduce((a, r) => a + (outs[base(r.name).split("/").pop()] || 0), 0) : measured;
    let nav = null; try { nav = performance.getEntriesByType("navigation")[0]; } catch (e) { /* 略過 */ }
    let loadMs = null, dclMs = null;
    if (nav && nav.loadEventEnd > 0) { loadMs = nav.loadEventEnd; dclMs = nav.domContentLoadedEventEnd; }
    else if (performance.timing && performance.timing.loadEventEnd > 0) { loadMs = performance.timing.loadEventEnd - performance.timing.navigationStart; dclMs = performance.timing.domContentLoadedEventEnd - performance.timing.navigationStart; }
    let html = '<p class="note">下面是這個瀏覽器分頁目前實際載入的資料檔（data/*.js）。用到才載入的資料（例如民報全文）打開對應分頁後才會出現，所以數字會隨使用變多。</p>';
    if (!dataRes.length) html += '<p class="muted">瀏覽器沒有提供資源載入紀錄，或還沒有資料檔載入。</p>';
    else {
      html += "<p>已載入 <b>" + dataRes.length + "</b> 個資料檔，合計 <b>" + fmtBytes(totalBytes) + "</b>" + (useManifest ? "。" : "（量到的傳輸大小）。") + "</p>";
      if (useManifest) html += '<p class="note">這個頁面是用 file:// 開的或瀏覽器沒有回報傳輸大小（transferSize 為 0），所以大小改用 manifest.outputs 記的檔案大小加總，不是量測值。</p>';
      html += '<table class="grid ab-table"><thead><tr><th>檔案</th><th>大小' + (useManifest ? "（manifest）" : "") + "</th><th>載入耗時</th></tr></thead><tbody>" + rows + "</tbody></table>";
    }
    html += "<p>頁面載入時間：" + (loadMs == null ? "尚未完成或瀏覽器沒有提供" : "DOMContentLoaded " + dclMs.toFixed(0) + " ms；load 事件結束 " + loadMs.toFixed(0) + " ms（從開始導覽算起）") + "。</p>";
    return html + '<p><button class="btn ab-perf-refresh">重新量測</button></p>';
  }

  E.view("about", {
    init(el) {
      const m = E.data.manifest || {};
      /* 2026-12-08：v2 原型另開公開 repo 上線（https://kevin041wii.github.io/erlin-spatial-system-v2/）。
       * 「這是什麼」只刪掉「尚未公開部署」，沒加新字；「本機」v1 連結只在本機開（file:// 或 localhost）時顯示，公開站上那個相對路徑是死連結；
       * 「公開站」那條拿掉「（目前公開站是 v1）」（v2 也有公開站了），沒加新字。 */
      const local = location.protocol === "file:" || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
      el.innerHTML = '<div class="page ab">' +
        "<h2>這是什麼</h2><p>二林蔗農事件官方文本與民間文本的地點比較系統 v2 原型（2026-11-19）。官方文本是《臺灣總督府警察沿革誌》（中譯）與《臺灣日日新報》，民間文本是《臺灣民報》。這是原型，未定案。</p>" +
        '<h2>兩個資料版本差在哪</h2><div class="ab-versions"><p class="loading">載入…</p></div>' +
        "<h2>限制</h2>" + limitsList(m) +
        "<h2>怎麼引用系統裡的原文</h2>" + citeHTML() +
        '<h2>連到 v1</h2><ul>' + (local ? '<li>本機：<a href="../erlin-system/index.html">../erlin-system/index.html</a></li>' : "") +
        '<li>公開站：<a href="https://kevin041wii.github.io/erlin-spatial-system/" target="_blank" rel="noopener">https://kevin041wii.github.io/erlin-spatial-system/</a></li></ul>' +
        '<h2>效能量測</h2><div class="ab-perf"></div></div>';
      copyHandler(el);
      el.addEventListener("click", ev => { if (ev.target.closest(".ab-perf-refresh")) el.querySelector(".ab-perf").innerHTML = perfHTML(); });
      E.load("pipeline").then(pl => pl, () => null).then(pl => { el.querySelector(".ab-versions").innerHTML = versionsTable(m, pl); });
    },
    show() {
      const box = document.querySelector("#view-about .ab-perf");
      if (box) box.innerHTML = perfHTML();
    }
  });
})();
