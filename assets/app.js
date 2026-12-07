/* 二林互動系統 v2 核心：資料載入、分頁切換、版本狀態、共用小工具。
 *
 * 給各分頁模組的介面（map.js、texts.js、places.js、pipeline.js、exports.js）：
 *   ERLIN.view(id, {init(el), show(params)})  註冊分頁；init 只在第一次顯示時呼叫一次，show 每次顯示都呼叫
 *   ERLIN.load(name) → Promise           載入 data/<name>.js（file:// 也能用），回傳 window.ERLIN.data[name]
 *   ERLIN.version() → Promise<版本物件>   目前選的資料版本（data/version-<id>.js 的內容）
 *   ERLIN.state.version                  目前版本 id（"aug" | "d53"）
 *   ERLIN.on(event, fn) / ERLIN.emit(event, payload)   事件："version"（換版本）、"tab"（換分頁）
 *   ERLIN.go(tab, params)                切分頁，params 會寫進網址 #tab?k=v，可書籤、可回上一頁
 *   ERLIN.openDoc(docId, {para, hits})   到文本庫打開某份文件、捲到某段（texts.js 實作 openDoc）
 *   ERLIN.showPlace(key)                 到地圖並選取某地點（map.js 實作 showPlace）
 *   ERLIN.docs / ERLIN.doc(docId)        文件目錄（data/docs.js）
 *   ERLIN.corpusOf(docId)                "minpao" | "nichinichi" | "annals"
 *   ERLIN.text(docId) → Promise          該文件的 {pages, articles, paras}；段落短鍵 i,g,f,a,k,t,tg（見 build.py compact_text）
 *   ERLIN.names() → Promise              地名寫法表 [{form, aug, d53, n}]
 *   ERLIN.paraHTML(para, opts)           段落文字轉 HTML：地名標記成 <mark class="tag" data-n="索引">；opts.hits=[[起,長]] 另標 <mark class="hit">
 *   ERLIN.esc(s)、ERLIN.toast(msg)、ERLIN.copy(text)、ERLIN.SIDE={official:"官方",civil:"民間"}
 */
(function () {
  const E = window.ERLIN = window.ERLIN || {};
  E.data = E.data || {};
  E.state = { version: null, tab: null };
  E.SIDE = { official: "官方", civil: "民間" };
  const views = {}, inited = new Set(), listeners = {}, pending = {};

  E.esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  E.on = (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); };
  E.emit = (ev, payload) => (listeners[ev] || []).forEach(fn => { try { fn(payload); } catch (e) { console.error(e); } });
  E.view = (id, impl) => { views[id] = impl; };

  E.load = function (name) {
    if (E.data[name]) return Promise.resolve(E.data[name]);
    if (pending[name]) return pending[name];
    pending[name] = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "data/" + name + ".js";
      s.onload = () => E.data[name] ? resolve(E.data[name]) : reject(new Error("資料檔沒有內容：" + name));
      s.onerror = () => reject(new Error("讀不到資料檔：data/" + name + ".js"));
      document.head.appendChild(s);
    });
    return pending[name];
  };
  E.version = () => E.load("version-" + E.state.version);
  E.names = () => E.load("names");
  E.docs = E.data.docs || [];
  const docIndex = {};
  E.docs.forEach(d => { docIndex[d.id] = d; });
  E.doc = id => docIndex[id];
  E.corpusOf = id => id.startsWith("minpao") ? "minpao" : id.startsWith("nichinichi") ? "nichinichi" : "annals";
  E.text = id => E.load("texts-" + E.corpusOf(id)).then(t => t[id]);

  E.paraHTML = function (p, opts) {
    opts = opts || {};
    const text = p.t || "";
    const marks = [];
    (p.tg || []).forEach(t => marks.push({ s: t[0], e: t[0] + t[1], open: '<mark class="tag" data-n="' + t[2] + '">', close: "</mark>", pri: 1 }));
    (opts.hits || []).forEach(h => marks.push({ s: h[0], e: h[0] + h[1], open: '<mark class="hit">', close: "</mark>", pri: 2 }));
    if (!marks.length) return E.esc(text);
    // 命中優先；與命中重疊的地名標記拿掉，避免巢狀錯位
    const hits = marks.filter(m => m.pri === 2);
    const keep = marks.filter(m => m.pri === 2 || !hits.some(h => m.s < h.e && h.s < m.e)).sort((a, b) => a.s - b.s);
    let out = "", pos = 0;
    keep.forEach(m => {
      if (m.s < pos) return;
      out += E.esc(text.slice(pos, m.s)) + m.open + E.esc(text.slice(m.s, m.e)) + m.close;
      pos = m.e;
    });
    return out + E.esc(text.slice(pos));
  };

  E.toast = function (msg) {
    const t = document.getElementById("toast");
    t.textContent = msg; t.classList.add("show");
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 1800);
  };
  E.copy = function (text) {
    const done = () => E.toast("已複製");
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, () => fallback());
    else fallback();
    function fallback() {
      const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); done(); } catch (e) { E.toast("複製失敗，請手動選取"); }
      ta.remove();
    }
  };

  function parseHash() {
    // 先切再逐段解碼：檢索詞裡的 & = ? 由 E.go 的 encodeURIComponent 保護，不能先整串解碼
    const h = location.hash.replace(/^#/, "");
    const q = h.indexOf("?");
    const tab = decodeURIComponent(q < 0 ? h : h.slice(0, q));
    const params = {};
    (q < 0 ? "" : h.slice(q + 1)).split("&").filter(Boolean).forEach(kv => {
      const i = kv.indexOf("=");
      const dec = s => { try { return decodeURIComponent(s); } catch (e) { return s; } };
      if (i < 0) params[dec(kv)] = ""; else params[dec(kv.slice(0, i))] = dec(kv.slice(i + 1));
    });
    return { tab: views[tab] ? tab : "map", params };
  }
  E.go = function (tab, params) {
    const q = Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null && v !== "")
      .map(([k, v]) => k + "=" + encodeURIComponent(v)).join("&");
    const h = "#" + tab + (q ? "?" + q : "");
    if (location.hash === h) show(tab, params || {}); else location.hash = h;
  };
  function show(tab, params) {
    document.querySelectorAll(".view").forEach(v => v.classList.toggle("active", v.dataset.view === tab));
    document.querySelectorAll("nav#tabs button").forEach(b => b.setAttribute("aria-selected", b.dataset.tab === tab ? "true" : "false"));
    const el = document.getElementById("view-" + tab);
    const impl = views[tab];
    E.state.tab = tab;
    if (!impl) { el.innerHTML = '<p class="err">這個分頁還沒做好。</p>'; return; }
    try {
      if (!inited.has(tab)) { inited.add(tab); impl.init(el); }
      impl.show && impl.show(params || {});
    } catch (e) { console.error(e); el.insertAdjacentHTML("afterbegin", '<p class="err">分頁出錯：' + E.esc(e.message) + "</p>"); }
    E.emit("tab", tab);
  }
  E.openDoc = function (docId, opts) { E.go("texts", Object.assign({ doc: docId }, opts || {})); };
  E.showPlace = function (key) { E.go("map", { place: key }); };

  E.start = function () {
    const m = E.data.manifest || { versions: [], default_version: "aug" };
    const sel = document.getElementById("version-select");
    let saved = null;
    try { saved = localStorage.getItem("erlin-v2-version"); } catch (e) { /* 私密視窗 */ }
    E.state.version = m.versions.some(v => v.id === saved) ? saved : m.default_version;
    sel.innerHTML = m.versions.map(v => '<option value="' + v.id + '">' + E.esc(v.label) + "</option>").join("");
    sel.value = E.state.version;
    sel.addEventListener("change", () => {
      E.state.version = sel.value;
      try { localStorage.setItem("erlin-v2-version", sel.value); } catch (e) { /* 略過 */ }
      E.emit("version", sel.value);
    });
    document.querySelectorAll("nav#tabs button").forEach(b => b.addEventListener("click", () => E.go(b.dataset.tab)));
    window.addEventListener("hashchange", () => { const r = parseHash(); show(r.tab, r.params); });
    const r = parseHash(); show(r.tab, r.params);
  };
})();
