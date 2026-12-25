# 增量重構與新功能指令：圖網 NodeMind（第 5 版 — 18 項改動）

請在**現有** `NodeMind` 專案上（ASP.NET Core 8 MVC + EF Core SQL Server + 原生 ES Modules SVG 畫布），完整實作以下 **18 項功能與架構調整**。

> **執行原則：**
> 1. **先讀檔、出計畫、再動手：** 動工前請完整檢視所有相關檔案（`NodeMind.csproj`、`Program.cs`、`appsettings*.json`、`docker-compose.yml`、`.env.example`、`Controllers/*.cs`、`Models/**/*.cs`、`Data/NodeMindDbContext.cs`、`Services/DiagramService.cs`、`Views/**/*.cshtml`、`wwwroot/css/theme.css`、`wwwroot/js/*.js`），先輸出精簡的「分階段修改計畫、Migration 欄位清單與受影響路由表」，確認無衝突後依序施工。
> 2. **保留既有核心能力：** 不可破壞既有的策略 B 單裝置登入與心跳逾時、防 XSS/CSRF、SVG 圖片禁傳、PNG/JPG/WebP Magic Bytes 驗證、群組容器獨立本地座標系與多層鑽取、直角折線邊段拖曳、`Shift` 左右平移與 45° 鎖定、手動儲存（含離開提醒、Undo/Redo、Revision 樂觀鎖）與手機響應式設計。
> 3. **雙語系與雙主題：** 所有新增文字、錯誤訊息、動畫說明、便利貼提示、收起按鈕與 Google 登入訊息皆須收錄於 `wwwroot/js/i18n.js`（`zh-TW` / `en-US`）並支援 `theme.css` 深/亮色 CSS Variables。
> 4. **資料庫增量 Migration：** 請勿覆寫既有 `InitialCreate` 與 `AddRoutingNestedViewportAndProfile`；針對 Google 綁定欄位與必要的資料表變更（例如便利貼型別檢查）新增獨立增量 Migration（如 `AddGoogleAuthBinding`）。

---

## 第一部分：認證轉型（Google 登入綁定）與網站品牌 / 新首頁

### 需求 18：改用 Google 登入與帳號唯一綁定（避免多重註冊）
- **認證架構調整：**
  - 安裝與專案 `.NET 8` / EF Core 版本相容的 `Microsoft.AspNetCore.Authentication.Google` 套件。
  - 在 `Program.cs` 註冊 Cookie（作為 OAuth 外部暫存 Sign-In scheme）＋ Google OAuth 驗證（`CallbackPath = "/signin-google"`，向 Google 請求 `openid`、`profile`、`email` scope），並啟用 `ForwardedHeaders` Middleware（讓未來在 Docker + Nginx / Cloudflare Tunnel 反向代理下能正確產生 `https://` redirect URI）。
  - 設定檔讀取 `Authentication:Google:ClientId` 與 `Authentication:Google:ClientSecret`（支援環境變數 `Authentication__Google__ClientId` / `Authentication__Google__ClientSecret`，並同步更新 `.env.example`、`docker-compose.yml` 與 `README.md` 附上 Google Cloud Console 設定步驟）。**若未設定金鑰，不可讓應用程式於啟動時崩潰**，而是在登入頁清楚提示尚未設定 Google OAuth 金鑰（i18n）。
  - **嚴格防止將秘密金鑰寫進原始碼或 Git。**
- **資料庫與實體修改（`User.cs` + `NodeMindDbContext.cs` + 新 Migration）：**
  - 新增 `GoogleSubjectId`（`nullable nvarchar(128)`），建立 SQL Server **篩選式唯一索引**（`HasFilter("[GoogleSubjectId] IS NOT NULL")` + `IsUnique()`），確保**一個 Google 帳號（以不可變的 `sub` 為準，而非僅看 Email）只能綁定並註冊一個系統帳號**。
  - 新增 `GoogleEmail`（`nullable nvarchar(150)`）與 `GooglePictureUrl`（`nullable nvarchar(500)`）。
  - 將 `PasswordHash` 與 `PasswordSalt` 改為可為 `null`（相容既有資料列，新建立之 Google 帳號不需密碼）。
  - 保留 `ActiveSessionTokenHash`、`SessionLastSeenAt`、`PreferredTheme`、`PreferredLanguage`、`DisplayName`、`Bio`、`AvatarFileName` 等既有欄位。
- **登入 / 首次自動註冊流程：**
  - 移除或重新導向傳統密碼註冊頁面（`GET /register` 導向 `/login`）；`/login` 頁改以簡潔 Google 設計風格呈現**「使用 Google 帳戶繼續」**主按鈕。
  - OAuth 回呼（例如 `GET /api/auth/google/callback` 或控制器 Action）取得已驗證之 `sub`、`email`、`name`、`picture`（**僅信任後端向 Google 交換 Token 後的 Claims，絕不信任前端傳來的 Email/ID**）：
    1. 若資料庫已存在相同 `GoogleSubjectId` → 進入登入流程。
    2. 若不存在相同 `GoogleSubjectId`，但存在相同 `Email` 的**未綁定舊帳號** → 拒絕自動覆寫劫持，導向友善提示（或僅在已登入該舊帳號的「綁定 Google」流程中綁定）；若沒有重複 Email，則自動建立新 `User` 並綁定 `GoogleSubjectId`（自動產生不重複的合法 `Username` 與預設 `DisplayName`）。
    3. **保留策略 B 單裝置登入防護：** 建立 Session 前同樣檢查該帳號是否已有未逾時之 `ActiveSessionTokenHash`；若被其他裝置佔用，導向 `/login?error=already_logged_in&remaining=...` 顯示清楚訊息與剩餘自動釋放分鐘數。
    4. 若瀏覽器原本持有另一個帳號 A 的有效 Session Cookie，完成 Google 登入 B 時**務必同步清空 A 的 DB Session**（防孤兒鎖死）。
    5. 驗證通過後簽發本系統既有 `HttpOnly`、`SameSite=Lax`（HTTPS 啟用 `Secure`）Session Cookie，並導向 `/diagrams`（或原 `returnUrl`）。
- **其他連動調整：**
  - **個人資料頁 (`/profile`)：** 清楚顯示「已綁定 Google 帳戶」徽章與綁定 Google Email（設為唯讀，避免與 Google 綁定狀態脫鉤）；若該帳號沒有本地密碼，隱藏「變更密碼」區塊；**刪除帳號**改為「輸入指定確認字樣（如完整 `Username` 或 `DELETE`）＋二次確認」執行單一交易刪除。
  - 頭像顯示優先序：自訂上傳頭像 → Google 頭像（`referrerpolicy="no-referrer"`，載入失敗自動退回首字母圓形頭像）。
  - 保留 `Auth:AllowLegacyPasswordLogin` 設定開關（**預設 `false`**，僅於開發文件說明供需要轉移舊資料或無網路時暫時使用，並可於 `/profile` 提供「綁定 Google 帳戶」按鈕讓舊帳號完成綁定）。
  - 既有圖表權限分享（`圖_權限`）維持可用 `Username` 或已綁定之 `Email` 授權；`README.md` 補充完整 Google Cloud Console（OAuth 同意畫面、測試使用者、授權重新導向 URI）設定指南。

### 需求 12：新增網站 Icon（與 Logo 相同、帶底色、Google 風格 UX）
- 設計一套簡潔、高辨識度、具 Google Material 幾何美感的 **圖網 NodeMind** 品牌標誌與網站 Icon：
  - **視覺規範：** 圓角方形底色（例如平衡的圓角 `rx="22%"`、乾淨明亮的 Google 藍或藍靛漸層底色，內部白色高對比幾何節點＋連線網格造型，與頁面頂部 `nav` Logo 完全一致），在淺色與深色瀏覽器分頁列都清楚好辨識。
  - 產生並放置於 `NodeMind/wwwroot/`：`favicon.svg`（主要向量圖示）、以及標準 PNG/ICO 回退檔（如 `favicon-32x32.png`、`apple-touch-icon.png`，若環境無圖形庫請以可靠方式生成有效二進位檔，不可放空檔或偽副檔名）。
  - 在 `_Layout.cshtml` 與所有獨立頁面 `<head>` 加上 `<link rel="icon">`、`<link rel="apple-touch-icon">` 與 `<meta name="theme-color">`（隨深/亮主題搭配）。
  - 同步更新頂部 `nav`、`/login`、新首頁與 `/share` 頁面的 Logo 圖示為這套帶底色的統一版本。

### 需求 13：新增產品首頁 `/` 並搬移編輯器位置
- **路由重新規劃（請同步檢查並更新所有控制器轉址與前端連結）：**
  - `GET /`：**全新的公開產品首頁**（`Views/Home/Landing.cshtml` 或新 `Index.cshtml` + 獨立樣式與腳本 `landing.js`，**免登入即可瀏覽，不可再一進站就直接打開畫布編輯器**）。
  - `GET /editor` 與 `GET /editor/{id}`（同時相容 `GET /editor?diagramId={id}`）：**原來的圖表編輯器**（需登入；若未登入導向 `/login?returnUrl=...`）。
  - **向下相容轉址：** 若使用者造訪 `/?diagramId={id}`，自動 `302` 導向 `/editor?diagramId={id}`。
  - 更新所有既有連結（`Diagrams.cshtml`、`diagrams.js`、`_Layout.cshtml`、`Login` 後導向、`Profile.cshtml`、`Share.cshtml`）：Logo 點擊回 `/`（首頁），編輯器「圖表管理」回 `/diagrams`，開啟圖表前往 `/editor?diagramId={id}`。
  - **確認 `session-heartbeat.js`：** 匿名訪客造訪 `/` 或 `/share/{token}` 時**不啟動**心跳定時器；僅在已登入狀態下運作。
- **首頁內容設計（乾淨 Google 風格留白、深/亮雙主題 + 繁中/EN 雙語系）：**
  1. **精簡頂部 `nav`：** 帶底色 Logo + `圖網 NodeMind`、亮/暗切換、圓角方形語言切換鈕（`中` / `EN`，見需求 9）；未登入顯示「登入」、已登入顯示「圖表管理」與使用者頭像/Profile 入口。
  2. **Hero 區塊：** 清楚的產品標題、一句核心價值副標、雙 CTA（未登入：「使用 Google 開始使用」＋「預覽互動演示」；已登入：「前往圖表管理」＋「繼續編輯」）。
  3. **假資料演示動畫區（固定劇本循環播放）：**
     - 以**純 SVG + CSS/JS 驅動**（輕量向量不失真、不依賴外部影片或重型套件），呈現一套模擬「電商系統規劃」或「專案架構流程」的**假資料節點圖表演示動畫**，按固定劇本循環演繹（支援播放/暫停與切換步驟進度點，並尊重 `prefers-reduced-motion`）：
       - 幕次 1：格線出現，依序吸附建立節點（顯示假鼠標游標移動）。
       - 幕次 2：拉出直角折線與平滑曲線、箭頭朝向目標節點、加上文字標籤。
       - 幕次 3：將子節點整理進群組容器，容器收起與展開內部等比 SVG 預覽、鑽取放大進入子層。
       - 幕次 4：貼上黃色「標記型便利貼」提醒，切換深/亮色預覽與「下載 PNG / SVG / JSON」示意。
  4. **核心功能亮點卡片（簡明 6 格）：** 嵌套群組容器與無限放大鑽取、彈性連線與直角邊段拖曳、格線吸附與便利貼標記、Google 單一綁定與單裝置防護、權限分享與公開連結、PNG/SVG/JSON 多格式輸出。
  5. **頁尾：** 簡潔版權與 `圖網 NodeMind` 連結資訊。

---

## 第二部分：下載引擎（PNG）、便利貼與全域文案/按鈕整併

### 需求 1：下載功能新增一整套「下載 PNG」
- 在 `wwwroot/js/exporter.js` 中新增共用的 `exportDiagramToPng(diagramState, options)`（供編輯器、公開分享頁與 `/diagrams` 圖表管理頁**共用同一套匯出模組**，不可重複複製貼上）：
  - **產製管線：** 呼叫既有乾淨的 SVG 輸出核心（已含 `<tspan>` 自動換行、巢狀 `<svg>` 容器、正確 `<marker>` 箭頭顏色、內嵌 Base64 上傳圖片，且**排除便利貼**，見需求 8）。
  - **高解析度與防爆：** 依 `viewBox` 尺寸以 `2x` 倍率繪製至離屏 `<canvas>`（若寬高超過瀏覽器安全上限，如單邊 `> 8192px` 或總像素 `> 32,000,000`，自動等比調降倍率並提示），預設填充目前圖表背景色（避免深色模式白字在透明底上看不清）。
  - **CORS / Tainted Canvas 防呆：** 若圖中含無法轉為 Base64 的外部圖片 URL，先將其從待轉 PNG 的 SVG 中替換為乾淨佔位框（或略過該圖檔）並顯示 i18n 警告通知，確保 PNG 下載本身**不會因 `SecurityError` 失敗**。
  - **下載與清理：** 以 `canvas.toBlob(..., 'image/png')` 觸發 `{safeTitle}.png` 下載，並立即釋放 Object URL。
  - 在編輯器頂部 `nav` 與 `/share/{shareToken}` 頁的下載選單中加入 **「下載 PNG」**（含 `JSON` / `SVG` / `PNG` 三選項，依 `AllowPublicDownload` 控管公開頁權限）。

### 需求 15：下載與下拉倒三角 `▾` 視覺合為同一顆按鈕（但底層仍為兩顆按鈕）
- 修改編輯器（`Index.cshtml`）、公開分享頁（`Share.cshtml`）、圖表管理頁（`Diagrams.cshtml` + `diagrams.js`）與 `theme.css`：
  - 外層使用 `position: relative; display: inline-flex;` 包裹一個視覺統一的 `.split-btn-face`（共用同一圈 `border`、`border-radius`、`background` 與統一的 hover/focus 狀態陰影，**`gap: 0`、無縫相貼**）。
  - 內部放置**兩個獨立 `<button>` 元素**：
    - 左側按鈕：主要下載動作（`border: none; border-radius: 0;`）。
    - 右側按鈕：倒三角箭頭 `▾`（`border: none; border-left: 1px solid var(--split-divider); border-radius: 0;`，`aria-haspopup="menu"`、`aria-expanded`）。
  - **避坑：** 下拉選單 `.split-btn-menu` 必須放在 `.split-btn-face` **外面**（作為外層 `position: relative` 的子元素），不可被 `overflow: hidden` 裁切。

### 需求 8：新增「便利貼（Sticky Note）」標記型物件（不輸出 SVG / PNG、存於 JSON）
- **資料與驗證：**
  - 擴充 `NodeType` 支援 `"sticky"`（請先檢查 `NodeMindDbContext.cs`、`DiagramService.cs`、`DiagramDtos.cs` 是否有欄位長度或白名單檢查；若僅為字串欄位且無 CHECK 約束則無須為此多加表欄，但必須更新後端允許白名單）。
  - 便利貼儲存於資料庫（隨手動儲存寫入 Snapshot）與 **JSON 匯出 / 匯入**。
  - **非主要物件約束：**
    - **預設不允許連線（Edge）連入或連出便利貼**（避免輸出 SVG/PNG 移除便利貼後留下懸空箭頭），拉線時滑鼠移過便利貼顯示不可連接提示。
    - **不可作為群組容器**，但可擺放在根層級或鑽取後的容器內部本地座標中。
    - 在 **SVG 匯出、PNG 匯出與 `/diagrams` 圖表管理頁迷你縮圖**中，**一律過濾排除所有 `sticky` 節點**。
- **UI 與明確提示：**
  - 在左上角工具列與畫布右鍵選單加入「**新增便利貼**」（鼠標預覽同樣適用，預設柔和黃/暖色便條外觀與折角質感，深/亮色模式皆清晰易讀，支援改色、調大小、調**字體大小**、多行文字與編輯/檢視切換）。
  - 在新增選項提示、便利貼編輯 Modal、右鍵選單與大綱標記中，清楚提示：**「標記型功能（非主要物件）：僅存於資料庫與 JSON，不會顯示於匯出的 SVG / PNG」**（完整寫入 `i18n.js`）。
  - 編輯器與檢視模式中可提供一顆輕量開關（如右鍵或工具列「顯示/隱藏便利貼」）讓檢視者快速隱藏標記看主圖，但預設開啟並附上小標記提醒。

### 需求 16 & 17：全域「建立副本 / Duplicate」改名與 `/diagrams` 圖表管理頁按鈕重排
- **需求 17（全域文本一致化）：**
  - 全面檢查 `i18n.js`、所有 Razor Views、JS 模組（`app.js`、`modals.js`、`contextmenu.js`、`outline.js`、`diagrams.js`）與提示文字：凡用於「複製整張圖、複製節點或群組容器」的按鈕與選項文本，一律將 **「複製」改為「建立副本」**（英文改為 **`Duplicate`**）。
  - **保留例外：** 剪貼簿操作 `拷貝 (Ctrl+C)` 與分享網址 `複製連結 (Copy Link)` 維持原意不誤改。
- **需求 16（`/diagrams` 圖表管理頁卡片與列表重排）：**
  - **下載複合按鈕：** 不可再寫 `"JSON"`，一律改為 **「下載」**（英文 `"Download"`）搭配同體下拉倒三角 `▾`（依需求 15 樣式），選項包含 **`PNG`（預設）、`SVG`、`JSON`**；**直接點擊「下載」主按鈕預設匯出 `PNG`**（呼叫共用 `exporter.js`，透過 `GET /api/diagrams/{id}` 載入資料並提示匯出進度）。
  - **文字修正：** 「複製」→ **「建立副本」**（EN: `Duplicate`）；「權限 / 分享」→ **「分享」**（EN: `Share`）。
  - **卡片模式按鈕嚴格分為兩行：**
    - **第一行：** 左側 `[重新命名]` `[分享]`；右側 `[下載 | ▾]`（`justify-content: space-between`）。
    - **第二行：** 左側 `[刪除]`（**帶有警告視覺樣式**：警告/垃圾桶圖示＋危險紅色外框/文字/hover 底色，點擊跳二次確認 Modal）；右側 `[建立副本]`。
    - *(若使用者為 `Editor` / `Viewer`，不可執行的按鈕維持隱藏或禁用，且左右對齊不崩潰。)*
  - **長說明截斷防破版：**
    - **卡片模式：** 說明文字限制最多顯示 **2 行**（`display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word;`），滑鼠懸停 (`title`) 可看完整內容。
    - **表格/列表模式：** 說明欄位設 `min-width: 0; max-width: ...; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;`（搭配 `table-layout: fixed` 或明確欄寬），確保長字串不會撐破表格版面。

### 需求 10：圖表管理頁 `/diagrams` 頂層節點縮圖顯示文字
- 檢查 `DiagramService.cs` / `DiagramsController.cs` 的 `GET /api/diagrams/{id}/thumbnail` 與 `wwwroot/js/diagrams.js`：
  - 縮圖 API 回傳頂層非便利貼節點的 `Title`（安全截斷長度，例如最多 40 字）、`FontSize`、`TextColor`、`Shape` 等幾何資料。
  - 前端渲染迷你 SVG 縮圖時，使用原生 `<text>` + `textContent`（嚴防 XSS）在每個頂層節點中央繪製文字，搭配節點專屬 `<clipPath>` 與適當字級/省略截斷，避免文字超出框線或重疊糊成一團。

---

## 第三部分：編輯器互動、大綱、容器與幾何箭頭優化

### 需求 2：所有節點（包含群組容器與便利貼）支援放大字體
- 檢查 `modals.js`、`canvas.js`、`geometry.js`、`exporter.js` 與後端 `DiagramDtos.cs` / `DiagramService.cs`：
  - 確保 **一般節點、群組容器（標題文字）、圖片節點（標題/說明）與便利貼** 全部吃得到 `node.fontSize`（不可被寫死的 CSS `font-size` 或固定 SVG `font-size="12"` 蓋掉）。
  - 擴充合法字體範圍（例如 `10px` ~ `72px`），編輯 Modal 內除數值輸入框外，加上快捷 `A-` / `A+` 微調按鈕。
  - 動態依據 `node.fontSize` 調整 `<tspan>` 行高、自動換行估算與群組容器標題列高度，確保放大字體後（例如 `32px` 或 `48px`）文字不會切邊或被裁掉；SVG / PNG 匯出完全同步。

### 需求 3：「節點大綱」移至三點按鈕旁，且大綱內可檢視「連線大綱」
- **按鈕位置：** 在編輯器頂部 `nav` 中（桌面版），將「節點大綱」開關按鈕移到**三點功能按鈕 (`⋯`) 旁邊**，視覺緊湊協調（並保留手機版頂部不爆版）。
- **新增「連線大綱」分頁（`outline.js`）：**
  - 將右側滑出大綱面板升級為**「節點 / 連線」雙分頁**（各自顯示目前圖總數徽章，例如 `節點 (12)` / `連線 (9)`，或可摺疊雙區塊）。
  - **連線大綱每列顯示：** 箭頭方向圖示（`→`、`←`、`↔`、`—`）、`來源節點標題` → `目標節點標題`（若為自環標示「自環」、若為平行多線顯示序號或線型）、線上標籤 `Label`（若有）、線型徽章（直線 / 曲線 / 折線），並支援按「目前層級 / 全部層級」篩選與關鍵字搜尋（搜尋標籤與端點標題）。
  - **互動連動：** 點擊連線項目時，自動切換 `currentScopeParentId` 至該連線所屬層級、平滑平移視角至連線中點並選取該連線；滑鼠移入項目時同步在畫布上高亮該連線。

### 需求 4：「編輯 / 檢視」整顆改為單一按鈕（選中字較大、另一字較小）
- 將原本的編輯/檢視雙格或上下兩行控制項，改成**單一 `<button>` 元素**：
  - 內含「編輯」與「檢視」（EN: `Edit` / `View`）兩個 `<span>`。
  - **點擊整顆按鈕**即可在 Edit 與 View 之間切換（`Viewer` 與 `/share` 頁依舊鎖定唯讀不可切回編輯）。
  - **動態字級對比：** 目前選中的文字使用**較大字級與粗體高對比色**（例如 `14px–15px`、`font-weight: 700`）；未選中文字使用**較小字級與柔和低對比色**（例如 `10px–11px`、`opacity: 0.55`），搭配滑順 CSS transition，一眼就能分辨目前模式。

### 需求 5：群組容器展開時不再顯示「群組容器」等多餘文字，保留角落進入/收起按鈕
- 檢查 `canvas.js` 與 `exporter.js` 中群組容器展開（`IsCollapsed == false`）時的繪製邏輯：
  - **隱藏所有冗餘的類型說明標籤/徽章**（例如 `"群組容器"` / `"Group Container"` / `"容器"` 輔助標籤文字；若節點使用者未自訂命名而留有預設佔位提示，也不可額外重複塞滿畫布上方）。
  - **角落控制按鈕：** 在展開容器右上角（或指定固定角落）保留簡潔、低遮擋的 **「進入子流程」** 與 **「收起」** 小圖示按鈕（帶 i18n Tooltip），其餘區域最大化留給內嵌 SVG 等比向量預覽與使用者自訂標題（若有）。

### 需求 6：群組容器收起時仍可透過不斷放大進入（含提示）
- 更新 `canvas.js` 的連續放大自動鑽取（Seamless Zoom Dive-In）邏輯：
  - **取消原本僅限「已展開容器」才可推進 Scope 的限制** — 即使 `IsCollapsed === true`（外觀為普通節點），只要游標位於該容器上方並持續 `Ctrl + 滾輪` 放大超過門檻，依然可平滑推進進入該容器內部本地座標系（縮小亦可退回父層）。
  - **操作提示：** 當使用者在收起的容器上進行放大且接近推進門檻時，顯示輕量浮動提示膠囊（例如 `「繼續放大即可進入子流程」` / `「Keep zooming in to enter」`）；保留既有防抖冷卻（cooldown）與拖曳中暫停換層保護。

### 需求 7：節點焦點時上下功能鍵在拉線時自動躲避鼠標
- 修正 `canvas.js` 中選取節點後的環繞／上下浮動功能按鈕列（如編輯、新增連線、複製、刪除等）：
  - **主動拉線拖曳期間（新建連線拖曳中或重接端點拖曳中）：** 立即將浮動功能列設為透明淡出且 `pointer-events: none`（不搶事件、不遮擋 4 個預設錨點與外圍任意附著邊框）。
  - **處於「新增連線 (`L`)」工具待點選狀態時：** 依鼠標相對於該焦點節點的 Y 位置動態躲避 — 若鼠標位於節點上半部或接近上方功能鍵，自動隱藏/將功能鍵移至反側；若位於下半部則躲開下方功能鍵，確保滑鼠落點與起點錨點完全清晰可見。

### 需求 9：語言切換按鈕改為圓角方形（「繁中」改為「中」）
- 修改 `theme.css`、`_Layout.cshtml`、`Index.cshtml`、`Share.cshtml` 及新首頁與 `i18n.js`：
  - 語言切換按鈕改為**等寬高圓角方形**（例如 `width: 34px; height: 34px; aspect-ratio: 1 / 1; padding: 0; border-radius: 10px;`；手機模式亦維持正方形比例或與亮暗按鈕整齊對齊）。
  - 中文顯示文字由 `"繁中"` 簡化為 **`"中"`**，英文為 **`"EN"`**（置中對齊，確保 `title` / `aria-label` 仍清楚說明切換語言）。

### 需求 11：修正箭頭連線方向，盡可能朝向節點物件（避免與邊緣平行失真）
- 徹底檢查 `geometry.js`、`canvas.js` 與 `exporter.js` 的箭頭與端點切線計算：
  1. **消滅零長度終端線段：** 若 `waypoints` 最後一點與目標錨點幾乎重疊（距離 `< 2px`），SVG `<marker orient="auto">` 會退化並指向錯誤方向（如水平向右）。產生路徑前先過濾重疊尾端點。
  2. **直角折線（`orthogonal`）強制垂直進場：** 最後一段進場線段與起點離場線段，應先沿所附著邊界**外法線方向（Normal）保留一段進場引線**（例如 `>= 16px–24px`，依短距離自動夾限），避免線段直接貼著節點邊緣平行切入，讓箭頭能垂直、俐落地指向節點本體。
  3. **貝茲曲線（`bezier`）控制點對齊法線：** 來源與目標端控制柄優先沿錨點外法線方向伸出（距離依兩端距離動態調整），讓曲線尾端切線朝向節點內部。
  4. **直線（`straight`）與任意外圍錨點（`custom`）：** 當直線以極小掠射角貼著邊緣時（或雙點非常接近），優先透過節點中心/法線檢查或合理切換為最接近邊界方向，確保箭頭尖端確實「指向目標節點物件」而非貼邊滑行。
  5. 確保 **畫布預覽、選取重繪、SVG 匯出與 PNG 匯出** 皆共用同一組 `geometry.js` 路徑演算法，避免輸出圖與畫面不一致。

### 需求 14：提示內容可收起為角落小 `i` 按鈕並儲存於 `localStorage`
- 建立共用的可收合提示元件（可寫成輕量 Helper 供編輯器、分享頁等各處常駐提示使用，例如操作提示條、格線吸附提示、便利貼標記提示等）：
  - 每則提示條的結尾加上清晰的**「收起」**小按鈕（如收合箭頭或 `—` / `×`）。
  - 點擊後收合為一顆**貼齊畫面角落的小型圓形 `i` 按鈕**（約 `30px–34px` 圓形，半透明融合深/亮主題，避開手機左上角圓形工具鈕、右下縮放區與浮動操作列）；再次點擊 `i` 按鈕即可重新展開提示條。
  - **本地持久化：** 將收合/展開狀態儲存至 `localStorage`（如 `nodemind.hintsCollapsed`，支援逐一提示或全域紀錄），**重新載入頁面或切換圖表時維持使用者上次選擇**，不會每次都重新展開打擾。

---

## 四、驗證與自檢清單

完成後請實際執行編譯、跨檔靜態檢查與端對端驗證，並逐項回報結果：
- [ ] `wwwroot/js/*.js` 跨檔 `import`/`export` 靜態檢查 0 錯誤；`dotnet build` 0 錯誤、0 警告。
- [ ] 增量 Migration `AddGoogleAuthBinding` 成功套用（LocalDB 無錯誤，`GoogleSubjectId` 篩選式唯一索引存在）。
- [ ] 未設定 Google Client ID/Secret 時啟動不崩潰且登入頁有友善提示；配置完成後 Google 登入自動建立與綁定唯一 `sub`，重複帳號無法二次註冊，策略 B 單裝置登入與心跳維持正常，`/profile` 顯示 Google 綁定狀態並支援無密碼帳號刪除。
- [ ] 全新產品首頁 `/` 免登入可瀏覽，含產品介紹與**固定劇本循環假資料演示動畫**；`/editor` 承接原編輯器且 `/?diagramId=...` 自動轉址。
- [ ] `favicon.svg` 與回退 PNG 圖示與 Logo 一致、帶底色、分頁列辨識度佳。
- [ ] 下載複合按鈕（編輯器、分享頁、`/diagrams`）外觀確實為**同一顆按鈕內含兩獨立 button**，支援 **PNG / SVG / JSON**；PNG 高解析度匯出正常、遇跨域外部圖片不崩潰且有提示。
- [ ] 便利貼可正常放置、編輯、調字體、存 DB 與 JSON，明確顯示標記型提示，且**不出現在 SVG / PNG 匯出與 `/diagrams` 縮圖中**。
- [ ] 所有節點（一般節點、容器標題、圖片標題、便利貼）皆可放大字體至 `48px+` 不裁切、匯出同步。
- [ ] 節點大綱位於 `⋯` 按鈕旁，內含「連線大綱」分頁可搜尋與點擊定位連線。
- [ ] 編輯/檢視為單一按鈕切換且選中字大、另一字小；語言切換為圓角方形且顯示「中 / EN」。
- [ ] 群組容器展開時無多餘「群組容器」文字、角落保留進入/收起鈕；收起時持續放大仍可進入並出現提示。
- [ ] 拉線時焦點節點的上下功能鍵自動躲避鼠標不遮擋；箭頭在直線、曲線、直角折線與自訂錨點下皆明確朝向節點物件。
- [ ] 提示條結尾可收成角落小 `i` 按鈕，重整頁面後維持收合狀態（`localStorage`）。
- [ ] `/diagrams` 頂層節點縮圖顯示文字；長說明截斷不破版；下載預設 PNG（不寫 JSON）；卡片嚴格兩行排列（上：重新命名+分享 / 下載▾；下：警告刪除 / 建立副本）；全域複製項目文案皆統一為「建立副本 / Duplicate」（保留「拷貝」與「複製連結」）。
