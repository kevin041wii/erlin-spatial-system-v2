# 二林互動系統 v2 匯出檔

產生時間：2026-11-19T09:18:03+08:00。產生方式：在 `projects/gis-internship/erlin-corpus/scripts` 下執行

```
export PYTHONUTF8=1
python -m system_v2.build --exports
```

所有檔案都由 `erlin-corpus/scripts/system_v2/exports.py` 從同一份資料產生，不要手改。檔案清單（路徑、大小、SHA-256）在 `../data/exports.js`。

## 限制（先看這裡）

- 文本是 OCR（民報、臺日新）或中譯稿（沿革誌），**未逐字校對**。
- 地名標記（DocuXML 的 `LocName`、TEI 的 `placeName`）是用「地名寫法表」**自動比對**出來的，不是人工標註；寫法表的來源是兩個版本的引文所對到的地名，所以只標得到引文提過的寫法。可能有漏標，也可能把同字面但不同地方的詞標成同一地點。
- 引文與原文段落的對應（`match`、`paras`）也是程式比對：`exact` 子字串完全相符、`partial` 只對到「……」切開的最長一段、`fuzzy` 近似、`none` 對不到。
- 兩個版本是各自獨立的資料層，不要混算：`aug`＝8 月版（27 點，v1 系統）、`d53`＝D5.3 全文版（34 點，10/02 凍結）。DocuXML／TEI 的內文標記以 D5.3 地點為準，D5.3 沒有該寫法才用 8 月版（TEI 的 `ref` 則兩版都列）。
- 授權與公開範圍尚未決定；原刊物著作權狀態未在這裡處理。

## 檔案一覽

| 檔案 | 格式 | 內容與筆數 |
|---|---|---|
| `docuxml/minpao.xml` | DocuXML 1.3（DocuSky） | 民報 56 期，每篇文章一個 document，共 1566 個（含 55 個「其他」） |
| `docuxml/official.xml` | DocuXML 1.3（DocuSky） | 沿革誌按節、臺日新按報導，共 503 個 document（含 0 個「其他」） |
| `tei/minpao.xml` | TEI P5 | 民報 56 期；issue／article div、pb、placeName、standOff listPlace（兩個版本） |
| `tei/official.xml` | TEI P5 | 沿革誌第二編中卷第六章（中譯）與臺日新 10 篇；結構同上 |
| `geojson/places-aug.geojson` | GeoJSON（WGS84） | 8 月版（成果發表／v1 系統，27 點）：36 個地點（含另列點） |
| `geojson/places-d53.geojson` | GeoJSON（WGS84） | D5.3（DADH 全文，10/02 凍結，34 點）：34 個地點（含另列點） |
| `csv/claims-aug.csv` | CSV（UTF-8 BOM） | 8 月版（成果發表／v1 系統，27 點）：引文 609 筆 |
| `csv/claims-d53.csv` | CSV（UTF-8 BOM） | D5.3（DADH 全文，10/02 凍結，34 點）：引文 1185 筆 |
| `csv/places-aug.csv` | CSV（UTF-8 BOM） | 8 月版（成果發表／v1 系統，27 點）：地點 36 筆 |
| `csv/places-d53.csv` | CSV（UTF-8 BOM） | D5.3（DADH 全文，10/02 凍結，34 點）：地點 34 筆 |
| `csv/docs.csv` | CSV（UTF-8 BOM） | 文件目錄 67 筆 |
| `sqlite/erlin-v2.sqlite` | SQLite 3＋FTS5 | docs、articles、paras、names、para_tags、places、claims、claim_points、claim_paras、paras_fts（tokenize=trigram） |

## DocuXML（給 DocuSky）

- `docuxml/minpao.xml`：1566 個 `<document>`＝民報 56 期的 1511 篇文章（文章＝原文中的 `#` 一級標題）＋55 個「其他」（該期第一個標題之前的報頭文字，`filename` 以 `-a000` 結尾）。
- `docuxml/official.xml`：503 個 `<document>`＝沿革誌 123 節（`#`～`###` 標題；較深的標題留在該節內）＋臺日新 380 則報導（`#`～`###` 標題）＋0 個「其他」。
- 結構：`<ThdlPrototypeExport>` → `<corpus name>`（只放 `metadata_field_settings`）→ `<documents>` → `<document filename>`。
- 文件 metadata：`corpus`、`title`、`compilation_name`（刊名）、`compilation_vol`（期號／版次）、`doctype`、`time_orig_str`（來源檔的日期字串，ISO 格式）、`time_varchar`（yyyymmdd）、`year_for_grouping`、`doc_source`；自訂欄位放 `<xml_metadata>`：`source_doc_id`、`article_id`、`side`、`lang`、`page_first`／`page_last`（原刊頁碼）、`source_file`、`source_sha256`、`ocr_status`、`n_paras`、`place_tagging`。沿革誌沒有日期，不放時間欄位。
- 內文：每段一個 `<Paragraph Key="段序號" Type="p|h1|h2|li">`，地名為 `<LocName Term="地點名" RefId="xy=經度,緯度" Aux="說明">`。
- 沒有放 `geo_*` 文件層座標：一篇有多個地點，放哪一個是解讀，不是抽取。
- 規格依據（以下網址是 vault 內 `projects/gis-internship/qa/qa-20261119-dh-standards-and-systems-research.md` 第 1 節記錄為已開啟並讀過的來源；本次產生器沒有重新開啟，沒有網路依賴）：
  - DocuXML 1.3 Scheme：https://hackmd.io/@DocuSky/BksNFnEK_
  - 詮釋資料預設欄位規範表：https://docs.google.com/spreadsheets/d/1G7UPZv-G1D7Yowwj_r7pO7rZXmr16PrxEZQ22_bqFIw/edit
  - 官方建庫小工具 composeSimpleDocuXml v2.4：https://docusky.org.tw/DocuSky/docuTools/composeSimpleDocuXml2/composeSimpleDocuXml_v2.4.html
  - 官方範例 cv.xml：https://docusky.org.tw/DocuSky/docuTools/AlignedReading/example/cv.xml
  - DocuXML 檢測工具（上傳前建議先檢測）：https://docusky.org.tw/DocuSky/docuTools/DocuxmlValidator/
- **推測（規格或官方範例沒寫，沒有實際上傳測過）**：`Paragraph` 的 `Type` 值（p、h1…是自取）；`time_orig_str` 放 ISO 日期而不是「大正○年」；`Aux` 的中文說明；`xml_metadata` 的欄位名全是自訂；`encoding="UTF-8"` 宣告；`compilation_vol` 放「第122號」這種寫法；單檔大小是否受 DocuSky 上傳上限（頁面寫 100 或 120 MB，兩處不一致）影響（本檔遠小於此）。沒有官方 XSD，只能用 DocuxmlValidator 或實際上傳驗證。

## TEI P5

- `tei/minpao.xml`、`tei/official.xml`：`<teiHeader>`（fileDesc／sourceDesc 內每份來源一個 `<bibl>`，含來源檔與 SHA-256；encodingDesc 註明 OCR 與自動標記的限制）、`<standOff>` 內兩個 `<listPlace>`（`places-aug`、`places-d53`；每個 `<place xml:id="版本.地點鍵">` 有 `placeName`、`<geo>`（緯度 經度，WGS84）與 sides／dist_km／n_official／n_civil／coord_source 的 `<note>`）。
- 正文：每份來源文件一個 `<div type="issue">`（`subtype` 為 corpus；沿革誌整章也是一個 issue），文章／節一個 `<div type="article">`，原刊頁碼 `<pb n=""/>`，段落 `<p xml:id="段 id">`（標題段落：文章第一段用 `<head>`，其餘 `<p rend="h2">`），地名 `<placeName ref="#d53.地點鍵 #aug.地點鍵">`。
- 推測：`<standOff>` 放在 `<teiHeader>` 之後、`<text>` 之前是依 TEI P5 近年版本的內容模型寫的，沒有用 TEI 的 RelaxNG 驗證過；`<geo>` 沒有附 `decls`（座標系寫在 encodingDesc 的說明文字）。

## GeoJSON

- `geojson/places-aug.geojson`、`places-d53.geojson`：WGS84，座標順序經度,緯度。properties：`key`、`name`、`sides`（陣列）、`scope`（event／background）、`dist_km`（距二林庄役場）、`n_official`、`n_civil`（引文筆數）、`coord_source`、`version`，另有 `event`、`circle20`（僅 d53）、`extra`（僅 8 月版的市場點與名單點，不計入 27 點）、`notes`、`names`（d53：地名寫法→引文數）。

## CSV（UTF-8 with BOM，Excel 可直接開）

- `csv/claims-aug.csv`、`claims-d53.csv`：每筆引文一列。`points`＝`地點鍵:角色;…`（角色 main／related；一筆引文可對到多個點，也可為空）；`paras`＝對到的段落 id（分號分隔）；`match`／`ratio` 為比對結果；`prov_*` 欄為抽取來源（run_id、provider、model、prompt_version、prompt_sha256、script_commit…，各版本欄位不全同，缺的留空）；`skip` 有字＝該筆依規則不計入地點。
- `csv/places-aug.csv`、`places-d53.csv`：每個地點一列（欄位同 GeoJSON properties 加 lat／lon）。
- `csv/docs.csv`：67 份文件的 metadata（含 `raw_sha256`、頁數、文章數、段數、字數、各版本被引段落數）。

## SQLite

- `sqlite/erlin-v2.sqlite`（SQLite 3.50.4）。表與筆數：docs 67、articles 2014、paras 18230、names 144、para_tags 1844、places 70、claims 1794、claim_points 941、claim_paras 1805、paras_fts 18230。
- `docs`、`articles`、`paras`（para_id、doc_id、seq、page、pdf、article_id、kind、text；沒有文章歸屬的段落 article_id 為 NULL）、`names`（地名寫法表）、`para_tags`（每段的地名標記位置）、`places`（version, key, …）、`claims`（version, claim_id, …，`prov_json` 存完整 provenance）、`claim_points`、`claim_paras`。
- 全文檢索：`paras_fts`（FTS5，`tokenize='trigram'`）。trigram 的 MATCH 要三個字以上；兩個字的詞（例如「二林」）用 `LIKE '%二林%'`（trigram 表支援，會全表掃描，這個量級很快）。

### 範例查詢（以下筆數是產生時實際執行的結果）

**Q1 含「二林」的段落（兩個字，trigram 的 MATCH 不收，改用 LIKE；三字以上可用 MATCH，例如 '二林庄'）**：共 232 筆。

```sql
SELECT para_id, substr(text,1,30) FROM paras_fts WHERE text LIKE '%二林%' LIMIT 5;
```

**Q2 D5.3 版地點 twgis_21163（二林/二林庄）的所有引文（分官方／民間）**：共 265 筆。

```sql
SELECT c.side, c.claim_id, c.doc_id, substr(c.quote,1,30) FROM claim_points cp JOIN claims c ON c.version=cp.version AND c.claim_id=cp.claim_id WHERE cp.version='d53' AND cp.point_key='twgis_21163' ORDER BY c.side, c.claim_id LIMIT 5;
```

**Q3 民報各期被 D5.3 引文引用的段落數**：共 26 筆。

```sql
SELECT d.issue, d.date, count(DISTINCT cpa.para_id) AS cited_paras FROM claim_paras cpa JOIN paras p ON p.para_id=cpa.para_id JOIN docs d ON d.doc_id=p.doc_id WHERE cpa.version='d53' AND d.corpus='minpao' GROUP BY d.doc_id ORDER BY cited_paras DESC LIMIT 5;
```

（以上為取前 5 筆的寫法；筆數用對應的 count 查詢得到。）

## 版本與來源

- 兩個資料版本的差異、事件現場定義見網站「版本」頁與 `../DESIGN.md`。
- 每個匯出檔的 SHA-256 在 `../data/exports.js`；來源文本的 SHA-256 在 `csv/docs.csv`、DocuXML 的 `source_sha256`、TEI 的 `<bibl>`。
