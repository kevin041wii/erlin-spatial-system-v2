/* 二林互動系統 v2「地圖」分頁。
 *
 * 畫面：左邊 Leaflet 地圖（左上資訊框＋篩選、右上底圖／圖層、右下圖例、左下比例尺），
 *       右邊「地點卡」（手機 <760px 改成下方抽屜）。
 * 資料：ERLIN.version()（目前版本的 points／claims／summary）、ERLIN.load("boundaries")（1920 郡界、街庄界）。
 * 數字：畫面上的數字全部由資料算（summary、points、claims），不寫死。
 * 繪圖注意：preferCanvas 下所有向量圖形畫在同一張 canvas，後加的在上面、先接到點擊；
 *           郡界是非同步載入或由圖層面板後開的，所以每次加圖層後都把地點重新拉到最上面（frontPoints）。
 * 介面：ERLIN.view("map", {init, show})；show({place}) 選取並置中；網址 #map?place=<key> 可書籤。
 */
(function () {
  const E = window.ERLIN;
  const FACTORY_RE = /工場|製糖|糖廠|製糖所/;
  const CAT_LABEL = { official: "只見於官方", civil: "只見於民間", shared: "兩邊都有", none: "未列官方或民間" };
  const MATCH_LABEL = { exact: "原文找到", partial: "部分對到", fuzzy: "部分對到", none: "原文對不到", "no-doc": "文本庫沒有這份文件" };
  const SCOPE_LABEL = { event: "事件現場", background: "現場之外" };
  const PAGE = 40;           // 每欄先列幾條引文，其餘按「顯示其餘」
  const QUOTE_CUT = 80;      // 引文先顯示前幾字
  const MOBILE = "(max-width:760px)";

  let root, mapEl, cardEl, map = null, colors = {};
  let V = null, drawing = null, selectedKey = null, selectedName = "", cardTab = "official";
  let firstView = true, boundariesLoaded = false;
  const filt = { scope: "all", side: "all" };
  const layers = {}, ctl = {};
  const claimById = new Map();

  // ---------- 小工具 ----------
  const cat = p => {
    const o = (p.sides || []).includes("official"), c = (p.sides || []).includes("civil");
    return o && c ? "shared" : o ? "official" : c ? "civil" : "none";
  };
  const nCites = p => (p.n_official || 0) + (p.n_civil || 0);
  const radius = n => 4 + 0.9 * Math.sqrt(Math.max(0, n));
  const isFactory = p => FACTORY_RE.test(p.name || "");
  const fmtKm = x => (typeof x === "number" ? x.toFixed(2) : "—");
  const fmtJ = x => (typeof x === "number" ? x.toFixed(4) : "—");
  const isMobile = () => window.matchMedia && window.matchMedia(MOBILE).matches;
  const findPoint = key => (V && V.points || []).find(p => p.key === key);
  const chars = s => Array.from(String(s || ""));

  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (name, fb) => (cs.getPropertyValue(name) || "").trim() || fb;
    return {
      official: v("--official", "#2f3b47"), civil: v("--civil", "#b23a2f"), shared: v("--shared", "#8a6a2a"),
      factory: v("--factory", "#5c3a1e"), ink: v("--ink", "#23272e"), paper: v("--panel", "#fffdf6"),
      soft: v("--ink-soft", "#5a6270"), none: "#7d8590"
    };
  }
  function passFilter(p) {
    if (filt.scope !== "all" && p.scope !== filt.scope) return false;
    if (filt.side !== "all" && cat(p) !== filt.side) return false;
    return true;
  }
  function setHash(key) {
    try { history.replaceState(null, "", "#map" + (key ? "?place=" + encodeURIComponent(key) : "")); } catch (e) { /* file:// 某些瀏覽器不准，略過 */ }
  }

  // ---------- 地圖骨架 ----------
  function buildMap() {
    colors = readColors();
    map = L.map(mapEl, { preferCanvas: true, zoomControl: false });
    L.control.zoom({ position: "topright", zoomInTitle: "放大", zoomOutTitle: "縮小" }).addTo(map);
    L.control.scale({ position: "bottomleft", imperial: false }).addTo(map);

    const osmUrl = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
    const osmAttr = "&copy; OpenStreetMap contributors";
    layers.osm = L.tileLayer(osmUrl, { maxZoom: 19, attribution: osmAttr });
    layers.sat = L.layerGroup([
      L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "&copy; Esri" }),
      L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Reference_Overlay/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19 })
    ]);
    // 1904 堡圖只有 8–16 級；底下墊 OSM，縮到 8 級以下才不會一片空白（同 v1）
    layers.hist = L.layerGroup([
      L.tileLayer(osmUrl, { maxZoom: 19, attribution: osmAttr }),
      L.tileLayer("https://gis.sinica.edu.tw/tileserver/file-exists.php?img=JM20K_1904-jpg-{z}-{x}-{y}",
        { minZoom: 8, maxZoom: 16, opacity: 0.58, attribution: "1904 臺灣堡圖｜中央研究院人社中心 GIS 專題中心" })
    ]);
    layers.osm.addTo(map);

    layers.districts = L.layerGroup().addTo(map);   // 1920 郡界：預設開
    layers.streets = L.layerGroup();                // 1920 街庄界：預設關
    layers.circle = L.layerGroup().addTo(map);      // 20 km 圓
    layers.extra = L.layerGroup();                  // 另列點：預設關
    layers.points = L.layerGroup().addTo(map);
    layers.marks = L.layerGroup().addTo(map);       // 二林原點、選取框

    map.on("overlayadd overlayremove", () => { frontPoints(); renderLegend(); renderInfoCount(); });

    const Info = L.Control.extend({
      options: { position: "topleft" },
      onAdd() {
        const d = L.DomUtil.create("div", "map-info");
        L.DomEvent.disableClickPropagation(d); L.DomEvent.disableScrollPropagation(d);
        return d;
      }
    });
    ctl.info = new Info().addTo(map);
    ctl.info.getContainer().addEventListener("click", onInfoClick);

    const Legend = L.Control.extend({
      options: { position: "bottomright" },
      onAdd() {
        const d = L.DomUtil.create("div", "map-legend");
        L.DomEvent.disableClickPropagation(d); L.DomEvent.disableScrollPropagation(d);
        return d;
      }
    });
    ctl.legend = new Legend().addTo(map);

    if (window.ResizeObserver) {
      let t = null;
      new ResizeObserver(() => { clearTimeout(t); t = setTimeout(() => map && map.invalidateSize(), 60); }).observe(mapEl);
    }
    loadBoundaries();
  }

  function districtStyle(f) {
    const near = f.properties && f.properties.erlin;
    return near
      ? { color: colors.civil, weight: 2.6, opacity: 0.85, fillColor: colors.civil, fillOpacity: 0.06 }
      : { color: "#7d8590", weight: 1, opacity: 0.7, fillColor: "#9aa0a8", fillOpacity: 0.025 };
  }
  function streetStyle(f) {
    const near = f.properties && f.properties.erlin;
    return { color: near ? "#c2412d" : "#5d7290", weight: near ? 1.6 : 0.9, opacity: 0.65,
      fillColor: near ? "#d97757" : "#91a5bf", fillOpacity: near ? 0.07 : 0.02, dashArray: "4,3" };
  }
  function loadBoundaries() {
    E.load("boundaries").then(B => {
      const tip = (f, layer, fallback) => layer.bindTooltip(E.esc((f.properties && f.properties.name) || fallback)
        + (f.properties && f.properties.period ? "｜" + E.esc(f.properties.period) : ""), { sticky: true, className: "map-area-tip" });
      if (B.districts) layers.districts.addLayer(L.geoJSON(B.districts, { style: districtStyle, onEachFeature: (f, l) => tip(f, l, "未具名郡") }));
      if (B.streets) layers.streets.addLayer(L.geoJSON(B.streets, { style: streetStyle, onEachFeature: (f, l) => tip(f, l, "未具名街庄") }));
      boundariesLoaded = true;
      frontPoints();
      if (selectedKey) fillDistrict(findPoint(selectedKey));
    }).catch(err => { console.error(err); E.toast("郡界資料載入失敗：" + err.message); });
  }
  // canvas 上後畫的接點擊：把地點與標記拉回最上層
  function frontPoints() {
    [layers.points, layers.extra, layers.marks].forEach(g => {
      if (!map.hasLayer(g)) return;
      g.eachLayer(l => { if (l.bringToFront) l.bringToFront(); });
    });
  }
  function rebuildLayerControl() {
    if (ctl.layers) ctl.layers.remove();
    const overlays = {
      "1920 郡界（二林周邊加粗）": layers.districts,
      "1920 街庄界（北斗郡）": layers.streets,
      ["距二林 " + V.threshold_km + " km 圓"]: layers.circle,
      "另列點（不計入地點數）": layers.extra
    };
    ctl.layers = L.control.layers(
      { "OpenStreetMap": layers.osm, "衛星影像（Esri）": layers.sat, "1904 臺灣堡圖": layers.hist },
      overlays, { position: "topright", collapsed: true }).addTo(map);
  }

  // ---------- 版本 ----------
  function ensure() {
    const vid = E.state.version;
    if (V && V.id === vid) return Promise.resolve(V);
    if (!drawing || drawing.vid !== vid) {
      drawing = E.version().then(v => {
        if (vid === E.state.version) { V = v; renderVersion(); }
        return v;
      });
      drawing.vid = vid;
    }
    return drawing.then(() => (V && V.id === E.state.version ? V : ensure()));
  }

  function renderVersion() {
    claimById.clear();
    (V.claims || []).forEach(c => claimById.set(c.id, c));
    if (!map) return;
    layers.circle.clearLayers();
    L.circle(V.origin, { radius: V.threshold_km * 1000, color: colors.soft, weight: 2, dashArray: "7,5",
      fill: true, fillColor: colors.soft, fillOpacity: 0.04, interactive: false }).addTo(layers.circle);
    rebuildLayerControl();
    if (firstView) {
      firstView = false;
      map.setView(V.origin, 10);
      fitTo(V.points.filter(p => !p.extra && p.scope === "event"));
    }
    renderInfo();
    renderMarkers();
    renderLegend();
    if (selectedKey) {
      const p = findPoint(selectedKey);
      if (p) { renderCard(p); drawSelection(p); }
      else {
        const gone = selectedName || selectedKey;
        closeCard(false);
        E.toast(V.label + " 沒有「" + gone + "」這個地點，已關閉地點卡");
      }
    }
  }

  function fitTo(pts) {
    if (!map || !pts.length) return;
    if (pts.length === 1) { map.setView([pts[0].lat, pts[0].lon], Math.max(map.getZoom() || 10, 11)); return; }
    map.fitBounds(L.latLngBounds(pts.map(p => [p.lat, p.lon])).pad(0.15), { maxZoom: 12 });
  }

  // ---------- 點 ----------
  function renderMarkers() {
    layers.points.clearLayers(); layers.extra.clearLayers(); layers.marks.clearLayers();
    V.points.forEach(p => {
      if (!passFilter(p)) return;
      const k = cat(p), col = colors[k] || colors.none, r = radius(nCites(p));
      const group = p.extra ? layers.extra : layers.points;
      const m = L.circleMarker([p.lat, p.lon], {
        radius: r, color: col, weight: 2, opacity: 1,
        fillColor: p.scope === "event" ? col : colors.paper, fillOpacity: 0.9,
        dashArray: p.extra ? "3,3" : null
      });
      m.bindTooltip(E.esc(p.name) + "｜" + CAT_LABEL[k] + "｜引文 " + nCites(p) + (p.extra ? "｜另列點" : ""),
        { direction: "top", offset: [0, -r], className: "map-pt-tip" });
      m.on("click", () => select(p.key, { center: false, fromClick: true }));
      group.addLayer(m);
      if (isFactory(p)) {
        group.addLayer(L.circleMarker([p.lat, p.lon], { radius: r + 4, color: colors.factory, weight: 1.6,
          dashArray: "2,3", fill: false, interactive: false }));
      }
    });
    const o = L.circleMarker(V.origin, { radius: 4, color: colors.ink, weight: 2, fillColor: colors.paper, fillOpacity: 1, interactive: false });
    o.bindTooltip("二林（距離原點）", { permanent: true, direction: "right", offset: [8, 0], className: "map-origin-label" });
    layers.marks.addLayer(o);
    if (selectedKey) { const p = findPoint(selectedKey); if (p) drawSelection(p); }
    frontPoints();
    renderInfoCount();
  }
  function drawSelection(p) {
    if (layers.sel) layers.marks.removeLayer(layers.sel);
    layers.sel = L.circleMarker([p.lat, p.lon], { radius: radius(nCites(p)) + 7, color: colors.ink, weight: 3,
      fill: false, interactive: false });
    layers.marks.addLayer(layers.sel);
  }

  // ---------- 資訊框 ----------
  function renderInfo() {
    const s = V.summary || {};
    const rows = [
      ["地點數", s.points, s.event],
      ["官方", s.official, s.event_official],
      ["民間", s.civil, s.event_civil],
      ["兩邊都有", s.shared, s.event_shared],
      ["Jaccard", fmtJ(s.jaccard), fmtJ(s.event_jaccard)]
    ];
    let c20 = "";
    const sc = V.summary_circle20;
    if (sc) {
      c20 = '<p class="map-info-c20">' + E.esc(V.threshold_km) + " km 圓檢查（事件現場改用圓內）：地點 " + E.esc(sc.event_union)
        + "、官方 " + E.esc(sc.event_official) + "、民間 " + E.esc(sc.event_civil) + "、兩邊都有 " + E.esc(sc.event_shared)
        + "、Jaccard " + fmtJ(sc.event_jaccard) + "</p>";
    }
    const seg = (name, opts) => '<div class="map-seg" role="group" data-filter="' + name + '">'
      + opts.map(([v, label]) => '<button type="button" data-v="' + v + '" aria-pressed="' + (filt[name] === v) + '">' + label + "</button>").join("")
      + "</div>";
    const open = isMobile() ? "" : " open";
    ctl.info.getContainer().innerHTML =
      '<details class="map-info-box"' + open + "><summary>" + E.esc(V.label) + "</summary>"
      + '<p class="map-info-note">' + E.esc(V.note) + "</p>"
      + '<p class="map-info-rule"><b>事件現場規則</b>：' + E.esc(V.scene_rule) + "</p>"
      + '<table class="map-info-tbl"><thead><tr><th></th><th>全部</th><th>事件現場</th></tr></thead><tbody>'
      + rows.map(r => "<tr><th>" + r[0] + "</th><td>" + E.esc(r[1]) + "</td><td>" + E.esc(r[2]) + "</td></tr>").join("")
      + "</tbody></table>" + c20
      + '<p class="map-info-src note">數字取自資料檔 summary；Jaccard＝兩邊都有／（官方∪民間）。另列點不計入。</p>'
      + seg("scope", [["all", "全部"], ["event", "事件現場"], ["background", "現場之外"]])
      + seg("side", [["all", "全部"], ["official", "只見於官方"], ["civil", "只見於民間"], ["shared", "兩邊都有"]])
      + '<p class="map-info-count note" aria-live="polite"></p>'
      + "</details>";
    renderInfoCount();
  }
  function renderInfoCount() {
    if (!V || !ctl.info) return;
    const el = ctl.info.getContainer().querySelector(".map-info-count");
    if (!el) return;
    const reg = V.points.filter(p => !p.extra && passFilter(p)).length;
    const ex = V.points.filter(p => p.extra && passFilter(p)).length;
    const exTotal = V.points.filter(p => p.extra).length;
    let t = "目前顯示 " + reg + " 個地點";
    if (exTotal) t += map.hasLayer(layers.extra) ? "＋另列點 " + ex + " 個" : "（另列點 " + exTotal + " 個，圖層面板可開）";
    el.textContent = t;
  }
  function onInfoClick(ev) {
    const b = ev.target.closest(".map-seg button");
    if (!b) return;
    const name = b.parentElement.dataset.filter;
    filt[name] = b.dataset.v;
    b.parentElement.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
    renderMarkers();
    if (name === "scope") {
      const vis = V.points.filter(p => passFilter(p) && (!p.extra || map.hasLayer(layers.extra)));
      fitTo(vis);
    }
  }

  // ---------- 圖例 ----------
  function renderLegend() {
    if (!V || !ctl.legend) return;
    const ns = V.points.filter(p => !p.extra).map(nCites).filter(n => n > 0).sort((a, b) => a - b);
    const sizes = ns.length ? Array.from(new Set([ns[0], ns[Math.floor(ns.length / 2)], ns[ns.length - 1]])) : [];
    const circ = (r, stroke, fill, dash) => {
      const w = Math.ceil(r * 2 + 6);
      return '<svg width="' + w + '" height="' + w + '" aria-hidden="true"><circle cx="' + w / 2 + '" cy="' + w / 2 + '" r="' + r
        + '" stroke="' + stroke + '" stroke-width="2" fill="' + fill + '"' + (dash ? ' stroke-dasharray="' + dash + '"' : "") + "/></svg>";
    };
    const row = (sym, label) => '<div class="map-lg-row">' + sym + "<span>" + label + "</span></div>";
    let h = '<details class="map-lg-box"' + (isMobile() ? "" : " open") + "><summary>圖例</summary>";
    h += row(circ(6, colors.official, colors.official), "只見於官方");
    h += row(circ(6, colors.civil, colors.civil), "只見於民間");
    h += row(circ(6, colors.shared, colors.shared), "兩邊都有");
    h += row(circ(6, colors.soft, colors.soft) + circ(6, colors.soft, colors.paper), "實心＝事件現場；空心＝現場之外");
    if (sizes.length) {
      h += '<div class="map-lg-row map-lg-sizes">' + sizes.map(n => '<span class="map-lg-size">' + circ(radius(n), colors.soft, "none") + "<small>" + n + "</small></span>").join("")
        + "<span>大小＝引文數（官方＋民間，依平方根）</span></div>";
    }
    h += row(circ(8, colors.factory, "none", "2,3"), "糖廠類（依名稱判斷：名稱含 工場／製糖／糖廠／製糖所）");
    h += row(circ(4, colors.ink, colors.paper), "二林（距離原點）");
    if (map.hasLayer(layers.circle)) h += row('<span class="map-lg-line map-lg-dash"></span>', "距二林 " + E.esc(V.threshold_km) + " km 圓");
    if (map.hasLayer(layers.districts)) h += row('<span class="map-lg-line map-lg-district"></span>', "1920 郡界（粗線＝二林周邊的郡）");
    if (map.hasLayer(layers.streets)) h += row('<span class="map-lg-line map-lg-street"></span>', "1920 街庄界（北斗郡）");
    if (map.hasLayer(layers.extra)) h += row(circ(5, colors.soft, colors.paper, "3,3"), "虛線框＝另列點（不計入地點數）");
    h += "</details>";
    ctl.legend.getContainer().innerHTML = h;
  }

  // ---------- 地點卡 ----------
  function select(key, opts) {
    opts = opts || {};
    const p = findPoint(key);
    if (!p) {
      closeCard(false);
      E.toast("目前版本（" + (V ? V.label : E.state.version) + "）沒有這個地點：" + key);
      return;
    }
    selectedKey = key; selectedName = p.name;
    renderCard(p);
    if (map) {
      drawSelection(p); frontPoints();
      if (opts.center) {
        map.invalidateSize({ pan: false });   // 地點卡剛打開，地圖變窄，先更新尺寸再置中
        map.setView([p.lat, p.lon], Math.max(map.getZoom() || 10, 12));
        if (isMobile()) map.panBy([0, Math.round(cardEl.offsetHeight / 2)], { animate: false });
      }
    }
    if (opts.fromClick) setHash(key);
  }
  function closeCard(silent) {
    selectedKey = null;
    cardEl.hidden = true; cardEl.innerHTML = "";
    root.classList.remove("map-has-card");
    if (layers.sel && map) { layers.marks.removeLayer(layers.sel); layers.sel = null; }
    if (!silent) setHash(null);
    if (map) setTimeout(() => map.invalidateSize(), 0);
  }

  function claimsFor(key) {
    const out = { official: [], civil: [], skipped: [] };
    (V.claims || []).forEach(c => {
      const ref = (c.points || []).find(x => x[0] === key);
      if (!ref) return;
      if (c.skip) { out.skipped.push(c); return; }
      (out[c.side] || (out[c.side] = [])).push({ c, role: ref[1], form: ref[2] });
    });
    const docDate = id => { const d = E.doc(id); return (d && d.date) || "9999"; };
    const ord = (a, b) => docDate(a.c.doc).localeCompare(docDate(b.c.doc)) || String(a.c.doc).localeCompare(String(b.c.doc))
      || String((a.c.paras || [])[0] || "").localeCompare(String((b.c.paras || [])[0] || ""));
    out.official.sort(ord); out.civil.sort(ord);
    return out;
  }

  function renderCard(p) {
    const k = cat(p), cl = claimsFor(p.key);
    const fact = (label, val) => val === "" || val == null ? "" : "<tr><th>" + label + "</th><td>" + val + "</td></tr>";
    let scope = E.esc(SCOPE_LABEL[p.scope] || p.scope);
    if (typeof p.circle20 === "boolean") scope += '<span class="muted">；' + E.esc(V.threshold_km) + " km 圓" + (p.circle20 ? "內" : "外") + "</span>";
    const nO = cl.official.length, nC = cl.civil.length;
    const roleCount = arr => { const m = arr.filter(x => x.role === "main").length; return "主要 " + m + "、相關 " + (arr.length - m); };

    let h = '<div class="map-card-head"><div><h2 class="map-card-name">' + E.esc(p.name) + "</h2>"
      + '<code class="map-card-key">' + E.esc(p.key) + "</code></div>"
      + '<button type="button" class="map-card-close" aria-label="關閉地點卡" title="關閉（Esc）">×</button></div>';
    h += '<div class="map-card-body">';
    h += '<p class="map-card-badges"><span class="map-badge map-badge-' + k + '">' + CAT_LABEL[k] + "</span>"
      + '<span class="map-badge map-badge-scope">' + E.esc(SCOPE_LABEL[p.scope] || p.scope) + "</span>"
      + (isFactory(p) ? '<span class="map-badge map-badge-factory">糖廠類（依名稱判斷）</span>' : "")
      + (p.extra ? '<span class="map-badge map-badge-extra">' + E.esc(p.extra) + "</span>" : "") + "</p>";
    h += '<table class="map-facts"><tbody>'
      + fact("範圍", scope)
      + fact("距二林", fmtKm(p.dist_km) + " km")
      + fact("座標", '<span class="mono">' + p.lat.toFixed(5) + ", " + p.lon.toFixed(5) + "</span>")
      + fact("座標來源", E.esc(p.coord_source))
      + fact("1920 郡", '<span class="map-card-district muted">' + (E.placeDistrict ? "計算中…" : "—") + "</span>")
      + fact("引文數（資料檔）", "官方 " + E.esc(p.n_official) + "、民間 " + E.esc(p.n_civil))
      + "</tbody></table>";
    if (p.notes && p.notes.length) {
      h += '<div class="map-notes"><h3>註記</h3><ul>' + p.notes.map(n => "<li>" + E.esc(n) + "</li>").join("") + "</ul></div>";
    }
    if (p.names && Object.keys(p.names).length) {
      const ent = Object.entries(p.names).sort((a, b) => b[1] - a[1]);
      h += '<details class="map-names"><summary>原文寫法與次數（' + ent.length + " 種，共 " + ent.reduce((s, x) => s + x[1], 0) + " 次）</summary>"
        + '<ul class="map-names-list">' + ent.map(([f, n]) => "<li>" + E.esc(f) + " <b>" + n + "</b></li>").join("") + "</ul></details>";
    }
    h += '<div class="map-cites-head"><h3>引文</h3><p class="note">本版本引文表中「地點」含此地點的引文：官方 ' + nO + " 條（" + roleCount(cl.official)
      + "）、民間 " + nC + " 條（" + roleCount(cl.civil) + "）。主要＝這條引文的地點欄；相關＝引文另外提到的地點。";
    if (nO !== (p.n_official || 0) || nC !== (p.n_civil || 0)) h += "此數與上方「引文數（資料檔）」算法不同，兩者並列。";
    if (cl.skipped.length) h += "另有 " + cl.skipped.length + " 條已排除（" + cl.skipped.map(c => E.esc(c.skip === true ? "已排除" : c.skip)).join("；") + "）。";
    h += "</p></div>";
    h += '<div class="map-cite-tabs" role="tablist">'
      + '<button type="button" role="tab" data-tab="official" aria-selected="' + (cardTab === "official") + '">官方文本 ' + nO + "</button>"
      + '<button type="button" role="tab" data-tab="civil" aria-selected="' + (cardTab === "civil") + '">民間文本 ' + nC + "</button></div>";
    h += '<div class="map-cite-cols" data-tab="' + cardTab + '">'
      + col("official", "官方文本", cl.official) + col("civil", "民間文本", cl.civil) + "</div>";
    h += "</div>";
    cardEl.innerHTML = h;
    cardEl.hidden = false;
    root.classList.add("map-has-card");
    cardEl.scrollTop = 0;
    if (map) setTimeout(() => map.invalidateSize(), 0);
    fillDistrict(p);
  }

  function fillDistrict(p) {
    if (!p || !E.placeDistrict) return;
    E.placeDistrict(p.lat, p.lon).then(name => {
      const el = cardEl.querySelector(".map-card-district");
      if (el && selectedKey === p.key) { el.textContent = name || "郡界外"; el.classList.remove("muted"); }
    }).catch(() => { const el = cardEl.querySelector(".map-card-district"); if (el) el.textContent = "（郡界資料載入失敗）"; });
  }

  function col(side, title, arr) {
    let h = '<section class="map-cite-col map-cite-' + side + '" data-side="' + side + '"><h4>' + title + "（" + arr.length + "）</h4>";
    if (!arr.length) return h + '<p class="note">這一邊沒有連到這個地點的引文。</p></section>';
    h += '<ol class="map-claims">' + arr.slice(0, PAGE).map(claimHTML).join("") + "</ol>";
    if (arr.length > PAGE) h += '<button type="button" class="btn map-more" data-side="' + side + '" data-shown="' + PAGE + '">顯示其餘 ' + (arr.length - PAGE) + " 條</button>";
    return h + "</section>";
  }

  // 收合：引文前 QUOTE_CUT 字；展開：全文＋模型摘要＋地點欄（短引文也能展開看後兩項）
  function quoteHTML(c, full) {
    const q = chars(c.quote);
    const btn = (f, label) => ' <button type="button" class="link map-expand" data-id="' + E.esc(c.id) + '" data-full="' + f + '">' + label + "</button>";
    if (!full) return E.esc(q.length > QUOTE_CUT ? q.slice(0, QUOTE_CUT).join("") + "…" : c.quote) + btn(1, "展開");
    return E.esc(c.quote) + btn(0, "收合") + '<span class="map-claim-extra">'
      + (c.claim ? "<span><b>模型摘要</b>：" + E.esc(c.claim) + "</span>" : "")
      + (c.place_raw || c.place_norm ? "<span><b>地點欄</b>：" + E.esc(c.place_raw || "") + (c.place_norm && c.place_norm !== c.place_raw ? " → " + E.esc(c.place_norm) : "") + "</span>" : "")
      + "</span>";
  }

  function claimHTML(item) {
    const c = item.c, d = E.doc(c.doc), pv = c.prov || {};
    const m = MATCH_LABEL[c.match] || c.match;
    const ratio = (c.match === "partial" || c.match === "fuzzy") && typeof c.ratio === "number" ? "（相似度 " + c.ratio.toFixed(2) + "）" : "";
    const role = item.role === "main" ? "主要" : item.role === "related" ? "相關" : E.esc(item.role);
    const paras = c.paras || [];
    let act;
    if (c.match === "no-doc" || !d) {
      act = '<button type="button" class="btn" disabled>看原文</button><span class="note">文本庫沒有這份文件</span>';
    } else if (paras.length) {
      act = '<button type="button" class="btn map-open" data-doc="' + E.esc(c.doc) + '" data-para="' + E.esc(paras[0]) + '">看原文</button>'
        + (paras.length > 1 ? '<span class="note">共 ' + paras.length + " 段，先跳第一段</span>" : "");
    } else {
      act = '<button type="button" class="btn map-open" data-doc="' + E.esc(c.doc) + '">看原文</button><span class="note">對不到段落，只開文件</span>';
    }
    const provBits = [pv.model, pv.prompt_version ? "prompt " + pv.prompt_version : "", pv.run_id, pv.chunk != null ? "chunk " + pv.chunk : ""].filter(Boolean);
    return '<li class="map-claim" data-id="' + E.esc(c.id) + '">'
      + '<div class="map-claim-tags"><span class="map-role map-role-' + E.esc(item.role) + '" title="points 角色：' + E.esc(item.role) + '">' + role + "</span>"
      + '<span class="map-match map-match-' + E.esc(c.match) + '">' + E.esc(m) + ratio + "</span>"
      + (item.form ? '<span class="map-form">寫法「' + E.esc(item.form) + "」</span>" : "") + "</div>"
      + '<blockquote class="map-quote">' + quoteHTML(c, false) + "</blockquote>"
      + '<div class="map-claim-src">' + E.esc(d ? d.title : c.doc) + (d && d.date && String(d.title || "").indexOf(d.date) < 0 ? "｜" + E.esc(d.date) : "") + "</div>"
      + '<div class="map-claim-act">' + act + "</div>"
      + '<div class="map-prov" title="' + E.esc(pv.prompt_sha256 ? "prompt SHA-256 " + pv.prompt_sha256 : "") + '">' + E.esc(provBits.join(" · ")) + "</div>"
      + "</li>";
  }

  function onCardClick(ev) {
    const t = ev.target;
    if (t.closest(".map-card-close")) { closeCard(false); return; }
    const tab = t.closest(".map-cite-tabs button");
    if (tab) {
      cardTab = tab.dataset.tab;
      cardEl.querySelectorAll(".map-cite-tabs button").forEach(b => b.setAttribute("aria-selected", String(b === tab)));
      cardEl.querySelector(".map-cite-cols").dataset.tab = cardTab;
      return;
    }
    const ex = t.closest(".map-expand");
    if (ex) {
      const c = claimById.get(ex.dataset.id);
      if (c) ex.closest(".map-quote").innerHTML = quoteHTML(c, ex.dataset.full === "1");
      return;
    }
    const op = t.closest(".map-open");
    if (op) {
      // 帶上地點與引文：閱讀器頂端放回這張地點卡的鈕、引文沒逐字對上時寫一行說明（對照表第 43、44 列）
      const li = op.closest(".map-claim"), opts = {};
      if (op.dataset.para) opts.para = op.dataset.para;
      if (selectedKey) opts.place = selectedKey;
      if (li && li.dataset.id) opts.claim = li.dataset.id;
      E.openDoc(op.dataset.doc, opts);
      return;
    }
    const more = t.closest(".map-more");
    if (more && selectedKey) {
      const arr = claimsFor(selectedKey)[more.dataset.side] || [];
      const shown = +more.dataset.shown;
      const next = arr.slice(shown, shown + PAGE * 5);
      more.previousElementSibling.insertAdjacentHTML("beforeend", next.map(claimHTML).join(""));
      const now = shown + next.length;
      if (now >= arr.length) more.remove();
      else { more.dataset.shown = now; more.textContent = "顯示其餘 " + (arr.length - now) + " 條"; }
    }
  }

  // ---------- 分頁註冊 ----------
  E.view("map", {
    init(el) {
      root = el;
      el.classList.add("map-view");
      el.innerHTML = '<div class="map-wrap"><div class="map-canvas" aria-label="地圖"></div>'
        + '<aside class="map-card" hidden aria-label="地點卡"></aside></div>';
      mapEl = el.querySelector(".map-canvas");
      cardEl = el.querySelector(".map-card");
      cardEl.addEventListener("click", onCardClick);
      document.addEventListener("keydown", ev => {
        if (ev.key === "Escape" && E.state.tab === "map" && selectedKey) closeCard(false);
      });
      if (typeof L === "undefined") {
        mapEl.innerHTML = '<p class="err">地圖程式庫（Leaflet）沒有載入，可能是離線。地點清單仍可在「地點」分頁查看。</p>';
      } else {
        try { buildMap(); } catch (e) { console.error(e); mapEl.innerHTML = '<p class="err">地圖初始化失敗：' + E.esc(e.message) + "</p>"; map = null; }
      }
      E.on("version", () => { ensure().catch(err => E.toast("版本資料載入失敗：" + err.message)); });
    },
    show(params) {
      if (map) setTimeout(() => map.invalidateSize(), 0);
      ensure().then(() => {
        if (params && params.place) select(params.place, { center: true });
      }).catch(err => {
        console.error(err);
        mapEl.insertAdjacentHTML("afterbegin", '<p class="err">版本資料載入失敗：' + E.esc(err.message) + "</p>");
      });
    }
  });
})();
