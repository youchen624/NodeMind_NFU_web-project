# 專案開發指令：圖網 NodeMind（SVG 規劃與心智圖 Web 工具）

你是一位資深全端系統架構師與安全工程師。請在目前工作區中，規劃並實作一個可用於 Visual Studio 2022 本機開發、且未來可直接打包為 Linux Docker Image 正式部署的全端 Web 應用程式：**圖網 NodeMind**。

> **執行原則：** 在撰寫程式碼前，先輸出精簡的「架構計畫與檔案清單」確認依賴套件與資料表關聯；確認無邏輯衝突後再依序建立專案檔案、EF Core Migration、前端互動引擎與 Docker 部署檔。不可遺漏任何列出的功能，也不可使用假資料或佔位 TODO 取代核心邏輯。

---

## 一、技術棧與部署架構

1. **後端框架：** ASP.NET Core Web App (Model-View-Controller)，目標框架 `.NET 8.0`，相容 Visual Studio 2022 開啟與偵錯（F5）。
2. **ORM 與資料庫：**
   - 使用 **Entity Framework Core 8 + SQL Server Provider**（Code-First Migration，並在啟動時自動套用待執行的 Migration 或提供清楚的初始化指令）。
   - **本機開發（免安裝資料庫）：** 預設連線至 Visual Studio 2022 內建的 `SQL Server LocalDB`（`(localdb)\MSSQLLocalDB`）。
   - **正式 Docker 部署：** 提供多階段 `Dockerfile`（Linux 基礎映像檔）與 `docker-compose.yml`（含 `app` 與 `db` 兩服務，`db` 使用 `mcr.microsoft.com/mssql/server` Linux 容器與持久化 Volume），另附 `.env.example`。所有機密（連線字串、Argon2 Pepper、Session 簽章金鑰）皆由環境變數或 `appsettings.json` 注入，禁止寫死進原始碼。
   - **非根目錄圖片儲存：** 上傳的節點圖片存於獨立可掛載的 Volume 目錄（例如 `App_Data/uploads/` 或環境變數指定的路徑），透過受控 API（驗證圖表檢視權限）串流回傳，不直接裸露靜態目錄。
3. **前端技術：** Razor Views 搭配原生模組化 JavaScript（ES Modules）與純 CSS Variables（不強制綁定龐大打包工具），畫布核心使用 **純 SVG + 精準座標疊層** 實作。

---

## 二、安全架構與帳號防護機制

1. **密碼雜湊（Argon2id + Salt + Pepper）：**
   - 安裝 NuGet 套件 `Konscious.Security.Cryptography.Argon2`。
   - 使用 **Argon2id**（建議參數可於設定檔調整，如記憶體 64 MB、迭代 3 次、並行度 2），每位使用者註冊時以 `RandomNumberGenerator` 產生獨立 16-byte 隨機 **Salt**（Base64 存資料庫）。
   - 伺服器端讀取環境變數 `SECURITY__PASSWORD_PEPPER`（本機 `appsettings.Development.json` 給開發用值）作為 **Pepper**，驗證與雜湊時將密碼與 Pepper 結合（例如 HMAC-SHA256 預先混入 Pepper 或傳入 Argon2 `KnownSecret` 參數）。
   - 驗證雜湊時必須使用固定時間比較（`CryptographicOperations.FixedTimeEquals`）防止時序攻擊。
2. **單裝置登入（策略 B：禁止第二台裝置同時登入）：**
   - 使用 `Users.ActiveSessionToken`（加密隨機 Token 經 SHA-256 雜湊後存資料庫）與 `Users.SessionLastSeenAt`。
   - 當帳號已有尚未逾時的有效 Session 時，**第二台裝置嘗試登入必須拒絕**，回傳明確錯誤訊息（i18n：「此帳號已在其他裝置登入，請先登出或等候逾時自動釋放」）。
   - **防死鎖心跳機制：** 前端登入期間每 2 分鐘發送一次 `POST /api/auth/heartbeat` 更新 `SessionLastSeenAt`；後端設定閒置逾時（可設定，預設 `30 分鐘`），若超過逾時時間未收到心跳，則視舊 Session 已失效，允許新裝置登入。
   - **登出與驗證：** 每次需授權的 API 請求都必須驗證 Cookie 內的 Session Token 是否符合資料庫中的 `ActiveSessionToken`；按下「登出」立即清空資料庫中的 `ActiveSessionToken` 與瀏覽器 Cookie。
3. **單裝置單註冊防護（長效 Token）：**
   - 註冊時寫入長效（例如 365 天）的 `HttpOnly`、`SameSite=Lax`（HTTPS 環境啟用 `Secure`）裝置識別 Cookie，同時於前端產生 `localStorage` Device Token 並搭配輕量瀏覽器特徵雜湊（User-Agent、時區、螢幕解析度、語系雜湊，不侵擾隱私），送至後端計算 `RegisterDeviceHash` 存入 `Users`。
   - 若該裝置 Token 或 Cookie 對應之雜湊已註冊過帳號，則拒絕重複註冊。
   - **誠實防護邊界與 Demo 開關：** 於 `appsettings.json` 提供 `Security:StrictDeviceRegister`（預設 `true`）及 `Security:StrictDeviceFingerprintCheck`（預設 `true`，但允許測試時關閉避免教室共用裝置誤擋），並於 `README.md` 註明瀏覽器端清除 Cookie / 無痕模式之先天限制。
4. **其他基礎安全：** 全站啟用 Anti-Forgery Token（CSRF 防護）、輸入內容 XSS 跳脫、圖片上傳驗證副檔名（`.png`/`.jpg`/`.jpeg`/`.webp`/`.gif`）、魔術數字（Magic Bytes）與檔案大小上限（預設 10 MB），**禁止直接上傳與渲染未消毒的 `.svg` 作為節點圖片**以免觸發 Stored XSS。

---

## 三、資料庫結構（5 張核心資料表）

請使用 EF Core 實體與明確的 Foreign Key 設定，並**特別避免 SQL Server *Multiple Cascade Paths* 錯誤**（涉及自我關聯 `ParentNodeId` 與雙外鍵 `SourceNodeId` / `TargetNodeId` 皆設為 `DeleteBehavior.NoAction`，於後端交易 Transaction 中手動依序刪除關聯連線與遞迴刪除子節點）：

1. **`Users`（使用者）**
   - `Id` (PK, GUID 或 int identity)
   - `Username` (Unique, nvarchar(50))
   - `Email` (Unique, nvarchar(150))
   - `PasswordHash` (nvarchar(256))
   - `PasswordSalt` (nvarchar(64))
   - `ActiveSessionTokenHash` (nullable nvarchar(128))
   - `SessionLastSeenAt` (nullable datetime2)
   - `RegisterDeviceHash` (nullable nvarchar(128))
   - `RegisterDeviceTokenHash` (nullable nvarchar(128))
   - `PreferredTheme` (`dark` | `light`, 預設 `dark`)
   - `PreferredLanguage` (`zh-TW` | `en-US`, 預設 `zh-TW`)
   - `CreatedAt` (datetime2)

2. **`Diagrams`（圖s）**
   - `Id` (PK, GUID)
   - `OwnerId` (FK -> `Users.Id`)
   - `Title` (nvarchar(120))
   - `Description` (nullable nvarchar(500))
   - `BackgroundColor` (nullable nvarchar(32)，留空則隨深/亮主題自適應)
   - `GridEnabled` (bit, 預設 `true`)
   - `GridSnapEnabled` (bit, 預設 `true`)
   - `GridSize` (int, 預設 `20`)
   - `GridStyle` (`dots` | `lines`, 預設 `dots`)
   - `ViewportX` / `ViewportY` (float, 預設 `0`)
   - `ViewportZoom` (float, 預設 `1.0`)
   - `IsPublic` (bit, 預設 `false`)
   - `ShareToken` (Unique nullable nvarchar(64))
   - `AllowPublicDownload` (bit, 預設 `true`)
   - `Revision` (int, 預設 `1`，作為樂觀並發控制，儲存時驗證並遞增)
   - `CreatedAt` / `UpdatedAt` (datetime2)

3. **`DiagramNodes`（圖_節點）**
   - `Id` (PK, GUID)
   - `DiagramId` (FK -> `Diagrams.Id`)
   - `ParentNodeId` (nullable FK -> `DiagramNodes.Id`，`NoAction`；`NULL` 代表畫布根層級)
   - `NodeType` (`node` | `container` | `image`)
   - `Shape` (`rect` | `rounded` | `ellipse` | `diamond` | `pill` | `container`)
   - `Title` (顯示內容, nvarchar(500))
   - `Content` (內部詳細內容, nvarchar(max))
   - `ImageSourceType` (`none` | `upload` | `url`)
   - `ImageFileName` (nullable nvarchar(255)，對應伺服器上傳檔)
   - `ImageExternalUrl` (nullable nvarchar(1000))
   - `ImageFit` (`contain` | `cover`, 預設 `contain`)
   - `PosX`, `PosY` (float — **統一採用畫布絕對座標**，拖曳父容器時遞迴平移所有後代節點)
   - `Width`, `Height` (float)
   - `ZIndex` (int, 預設 `0`)
   - `FillColor`, `TextColor`, `BorderColor` (nvarchar(32))
   - `BorderWidth` (float, 預設 `2`)
   - `BorderStyle` (`solid` | `dashed` | `dotted` | `none`, 預設 `solid`)
   - `BorderRadius` (float, 預設 `8`)
   - `FontSize` (int, 預設 `14`)
   - `IsCollapsed` (bit, 預設 `false` — 僅容器有效；收合時外部視為單一節點)
   - `CollapsedWidth`, `CollapsedHeight` (nullable float)
   - `CreatedAt`, `UpdatedAt` (datetime2)

4. **`DiagramEdges`（圖_節點關係線）**
   - `Id` (PK, GUID)
   - `DiagramId` (FK -> `Diagrams.Id`)
   - `SourceNodeId` (FK -> `DiagramNodes.Id`, `NoAction`)
   - `TargetNodeId` (FK -> `DiagramNodes.Id`, `NoAction` — **允許 `SourceNodeId == TargetNodeId` 自環**)
   - *(業務規則：後端與前端均須驗證 `Source` 與 `Target` 必須擁有相同的 `ParentNodeId`，禁止跨嵌套層級互相拉線；**允許相同兩節點之間建立多條重複連線**)*
   - `SourceAnchorMode` (`auto` | `top` | `right` | `bottom` | `left` | `custom`)
   - `SourceAnchorX`, `SourceAnchorY` (nullable float，正規化邊框座標 `0.0 ~ 1.0`，讓節點 Resize 時錨點依然貼合外圍)
   - `TargetAnchorMode` (`auto` | `top` | `right` | `bottom` | `left` | `custom`)
   - `TargetAnchorX`, `TargetAnchorY` (nullable float，正規化邊框座標 `0.0 ~ 1.0`)
   - `ArrowType` (`none` | `forward` | `backward` | `both`, 預設 `forward`)
   - `CurveType` (`straight` | `bezier` | `orthogonal`, 預設 `bezier`)
   - `LineStyle` (`solid` | `dashed` | `dotted`, 預設 `solid`)
   - `Color` (nvarchar(32))
   - `StrokeWidth` (float, 預設 `2`)
   - `Label` (nullable nvarchar(200))
   - `CreatedAt`, `UpdatedAt` (datetime2)

5. **`DiagramPermissions`（圖_權限）**
   - `Id` (PK, int identity)
   - `DiagramId` (FK -> `Diagrams.Id`)
   - `UserId` (FK -> `Users.Id`)
   - `Role` (`viewer` | `editor`)
   - `GrantedByUserId` (FK -> `Users.Id`, `NoAction`)
   - `CreatedAt` (datetime2)
   - 唯一索引：`(DiagramId, UserId)`

### 權限矩陣
- **Owner（擁有者）：** 檢視、編輯、儲存、刪除圖、管理 `DiagramPermissions`（授權/更改角色/移除使用者）、開關「完全公開」與重置 `ShareToken`。
- **Editor（已授權編輯者）：** 檢視、編輯、儲存（不可刪除圖、不可改權限/公開狀態）。
- **Viewer（已授權檢視者）：** 強制鎖定為檢視模式，隱藏所有編輯 UI。
- **匿名公開訪客（`IsPublic == true` 且經由 `/share/{shareToken}` 進入）：** 免登入即可檢視，鎖定為檢視模式（仍可平移、縮放、展開/收合容器、唯讀檢視節點內部內容；若 `AllowPublicDownload == true` 可下載 SVG/JSON）。

---

## 四、介面佈局與視覺設計

1. **主題與語系：**
   - **預設深色模式（Dark Mode）**，可一鍵切換亮色模式（Light Mode），透過 CSS Variables 管理色彩並同步偏好至 `localStorage`（登入者同步至資料庫）。
   - **預設全繁體中文（`zh-TW`）**，可一鍵切換全英文（`en-US`）。建立集中式 i18n 字典檔（如 `wwwroot/js/i18n.js`），涵蓋所有導覽列、按鈕 Tooltip、彈窗表單、錯誤訊息、確認框與登入註冊頁，禁止在 JS/HTML 中散落硬編碼提示字。
2. **頂部導覽列（`nav`）：** 盡量保持單列清爽，將頁面最大面積留給中央畫布，包含以下項目：
   - **左側：** Logo（`圖網 NodeMind` + 簡潔幾何節點 SVG 圖示）。
   - **中段（圖表管理區）：**
     - **圖選擇器**（下拉選單，分組顯示「我的圖」與「共用給我的圖」，可搜尋標題）。
     - **圖的操作按鈕群：**
       - 新增圖
       - 重新命名 / 圖設定（背景色、格線樣式、格線間距、預設連線樣式）
       - **手動儲存按鈕**（當有未儲存變更時顯示醒目狀態圓點與高亮提示，支援 `Ctrl+S`）
       - 複製圖
       - 權限與公開分享設定（彈窗管理 `圖_權限`、搜尋帳號授權、開關完全公開連結與一鍵複製 `/share/{token}`）
       - 刪除圖（二次確認）
   - **右側（檢視與工具區）：**
     - **編輯 / 檢視模式切換開關**（Viewer 與匿名公開頁隱藏或鎖定於檢視模式；切換為檢視模式時立即隱藏左上角總功能欄、選取外框按鈕環與右側編輯動作，**鎖定所有新增/拖曳/刪除/修改操作**；但仍保留平移畫布、縮放、容器展開/收合，以及點擊節點唯讀查看「內部內容」彈窗）
     - **下載複合按鈕：** 主按鈕搭配右側**小下三角箭頭下拉選單**，可選擇「下載 JSON」或「下載 SVG」（匯出前若未儲存，提示目前匯出的是畫布最新狀態）
     - 右側大綱面板開關按鈕
     - 主題切換按鈕（深色 / 亮色）
     - 語系切換按鈕（繁中 / EN）
     - 登入 / 帳號工具選單（未登入導向登入/註冊；已登入顯示帳號與登出）
3. **左上角懸浮總功能欄位（非 `nav`，檢視模式下自動隱藏）：**
   - 選取 / 移動工具（`V`）
   - 新增節點（`N`：啟用後在畫布目標位置點擊，即於該座標產生新節點，並自動判斷點擊處是否位於某容器內以指派 `ParentNodeId`）
   - 新增群組容器（`G`：點擊或框選畫布產生容器）
   - 新增圖片節點（快速新增並提示選擇檔案或貼上 URL）
   - 新增連線工具（`L`：先點來源外圍/錨點，拖曳預覽至目標節點外圍/錨點）
   - 平移畫布工具（`H`，或按住空白鍵 / 滑鼠中鍵拖曳平移）
   - 復原 / 重做（`Undo` / `Redo`，支援 `Ctrl+Z` / `Ctrl+Y`，純前端歷史堆疊）
   - 格線顯示 / 吸附開關（並提示按住 `Ctrl` 可暫時取消吸附）
   - 縮放控制（`-` / 百分比 / `+` / 符合畫面 Fit View）
   - 匯入 JSON
4. **右側條件式滑出面板（節點層級大綱面板）：**
   - 點擊開啟後自右側滑出（不壓縮破壞畫布座標，預設收起或依畫面寬度展開），檢視模式亦可開啟作為唯讀導覽。
   - **完整顯示當前圖中的所有節點（含嵌套層級樹狀縮排）**，每列具備：
     - 階層展開 / 收合箭頭（可分層收納）
     - 類型圖示（一般節點 / 容器 / 圖片）與標題
     - 點擊節點名稱自動平移縮放並選取定位該節點（若目標位於收合容器內，提示或自動展開祖先容器）
     - **複製按鈕**（複製單一節點；若是群組容器則連同所有子孫節點與容器內連線一併深拷貝並微調座標偏移避免完全重疊）
     - 頂部簡易關鍵字搜尋框，可即時過濾大綱節點

---

## 五、核心 SVG 畫布互動規範

1. **格線輔助與 `Ctrl` 取消吸附：**
   - 預設啟用格線顯示與格線吸附（`GridSnapEnabled = true`，間距預設 `20px` 可調）。
   - 放置新節點、拖曳移動節點、調整節點尺寸（Resize）時預設自動吸附至格線。
   - **按住 `Ctrl` 鍵期間暫時取消吸附**，提供像素級自由對位；同時必須對 `Ctrl + 滑鼠滾輪` 執行 `e.preventDefault()`，改為以游標為中心的畫布縮放，避免誤觸瀏覽器整頁縮放。
2. **單擊選取外框 + 環繞動作按鈕列：**
   - 在編輯模式下，**單擊**任一節點或容器後，出現清晰高亮外框、8 向縮放控制點（Resize Handles），以及**圍繞在節點外框周圍的浮動功能按鈕**：
     - **編輯**（點擊後彈出完整屬性設定 **Modal 彈窗**）
     - **新增連線**（從此節點開始拉線）
     - **新增子節點**（僅容器顯示）
     - **收合 / 展開**（僅容器顯示）
     - **移出父容器**（僅 `ParentNodeId != NULL` 的子節點顯示）
     - **複製**（複製該節點；容器連同子樹深拷貝）
     - **置頂 / 置底（調整 `ZIndex`）**
     - **刪除**（若為非空容器，提示將連同子節點與內部連線一併刪除）
   - 環繞按鈕的大小應適度維持不隨畫布過度縮小或放大而失效（可使用 HTML 疊層依螢幕座標定位，點擊手感最佳）。
3. **節點編輯彈窗（Modal）：**
   - 支援完整調整：
     - **顯示內容**（畫布直接顯示的標題/摘要文字，自動依寬度計算 `<tspan>` 換行，**避免使用 `<foreignObject>`** 以確保匯出 SVG 跨平台穩定）
     - **內部內容**（較長的規劃備註/規格說明，多行文字編輯器；在檢視模式下點擊節點會開啟唯讀視窗展示）
     - **位置與大小：** `X`, `Y`, `Width`, `Height` 數值精準輸入
     - **形狀：** 矩形、圓角矩形、橢圓/圓形、菱形、膠囊/藥丸形、容器框
     - **配色與文字：** 填色（含透明度/無填色）、文字顏色、字級大小
     - **邊框：** 邊框顏色、粗細、樣式（實線 / 虛線 / 點線 / 無邊框）、圓角半徑
     - **圖片：** 可選擇「上傳本機圖片檔（存伺服器）」、「貼上外部圖片 URL」、「無圖片」，並設定填充模式（`contain` / `cover`）
4. **同畫布群組容器（嵌套節點）規則：**
   - 支援多層嵌套。容器渲染在子節點下層（依層級排序 `ZIndex`）。
   - 拖曳父容器時，所有子孫節點與容器內連線自動同步平移。
   - 將節點拖入容器範圍釋放時，更新其 `ParentNodeId`（或透過明確的拖入高亮框提示）；**必須實作防循環嵌套檢查**（禁止把 A 放進 A 自己或 A 的任一子孫節點內）。
   - **容器收合（`IsCollapsed = true`）：** 收合時僅顯示精簡標題框與子節點數量徽章，**隱藏所有後代節點與內部連線**；對外部同層節點而言，它就是一顆單一普通節點。
5. **連線、錨點與樣式規則：**
   - **嵌套限制：** **僅允許相同 `ParentNodeId` 的節點互相連線**（含根層級互連、同一容器內的子節點互連）。不同嵌套層級之間嘗試拉線時，預覽線顯示禁止紅色，釋放時取消連線並顯示 i18n 提示。
   - **自環（`Source == Target`）：** 允許！以平滑外擴環狀貝茲曲線繪製於節點外側；若同節點有多條自環，自動遞增環半徑避免疊在一起。
   - **重複平行連線：** 允許兩節點間存在多條連線！依配對索引自動給予不同的曲線彎曲偏移或折線間距，確保每條線及其標籤都清楚可辨且可單獨點擊選取。
   - **錨點附著：**
     - 預設在節點上、下、左、右 4 個位置顯示吸附錨點（Ports）。
     - **允許附著於節點外圍任意位置：** 拖曳線端接近外圍邊界時，計算游標在該節點形狀邊界上的最近點（矩形/圓角矩形/橢圓/菱形/藥丸形皆需計算邊界交點或正規化外框座標），存為 `custom` 模式與 `(0..1, 0..1)` 正規化座標。
   - **連線屬性（點擊連線後出現浮動編輯/刪除鈕或開啟編輯 Modal）：**
     - 文字標籤（`Label`，自動於線段中點繪製半透明/實色底框避免被線條壓字）
     - 箭頭方向：雙向（`both`）、單向正向（`forward`）、單向反向（`backward`）、無箭頭（`none`），使用 `<marker>` 實作且箭頭顏色自動與線色一致
     - 線型：直線（`straight`）、貝茲曲線（`bezier`）、直角折線（`orthogonal`）
     - 線條樣式：實線（`solid`）、虛線（`dashed`）、點線（`dotted`）
     - 顏色、粗細
6. **存檔策略（無自動儲存 + 離開提醒）：**
   - **禁止自動儲存。** 所有畫布異動只留在前端狀態與 Undo/Redo 堆疊，並標記 `isDirty = true`。
   - 使用者點擊頂部 `nav` 的「手動儲存」或按 `Ctrl+S` 時，將整張圖的狀態（圖屬性 + 節點清單 + 連線清單 + `ExpectedRevision`）以單一原子交易 `PUT /api/diagrams/{id}/snapshot` 寫入資料庫；若 `Revision` 不符（例如被另一位 Editor 搶先儲存），回傳 `409 Conflict` 並提示使用者重新載入或檢視差異。
   - **離開提醒：** 當 `isDirty == true` 時，關閉分頁/重新整理觸發 `beforeunload` 原生提醒；站內切換圖、登出、返回列表等導覽操作皆攔截並跳出「儲存並離開 / 捨棄變更離開 / 取消」確認框。
7. **匯出 JSON / SVG 與匯入 JSON：**
   - **匯出 JSON：** 包含 `schemaVersion`、圖設定、所有節點、所有連線（與匯出時的語系/主題預設色）。
   - **匯入 JSON：** 支援選擇 `.json` 檔匯入建立為一張「新圖」（或經確認覆蓋當前圖）；後端與前端驗證格式合法性，重新生成所有 UUID 並正確重映射 `ParentNodeId`、`SourceNodeId`、`TargetNodeId`，禁止無效循環與跨嵌套連線。
   - **匯出 SVG（離線獨立可用）：**
     - 自動依內容包圍盒（Bounding Box）加留白計算 `viewBox`，輸出完整的 `xmlns="http://www.w3.org/2000/svg"` 標準檔，包含所有 `<defs><marker>` 箭頭定義、背景色塊、依層級排序的節點與連線（**收合容器的隱藏子項不輸出**）、以及 `<tspan>` 換行文字。
     - **圖片處理：** 伺服器上傳之圖片於匯出時自動轉換為 **Base64 Data URI** 內嵌進 `<image href="data:..." />`；外部 URL 圖片嘗試轉換，若因 CORS 失敗則保留原網址並在下載時於畫面顯示友善警告通知。

---

## 六、建議 API 端點設計

- **帳號與防護：**
  - `POST /api/auth/register`（含單裝置長效 Token 驗證與寫入）
  - `POST /api/auth/login`（Argon2id + Pepper 驗證 + 策略 B 單裝置檢查）
  - `POST /api/auth/logout`（清除 `ActiveSessionTokenHash` 與 Cookie）
  - `POST /api/auth/heartbeat`（更新 `SessionLastSeenAt`）
  - `GET /api/auth/me`（取得目前帳號資訊與主題/語系偏好）
  - `PATCH /api/auth/preferences`（儲存深/亮主題與繁中/英文偏好）
- **圖表與整包存檔：**
  - `GET /api/diagrams`（列出擁有 + 被授權的圖）
  - `POST /api/diagrams`（新增圖）
  - `GET /api/diagrams/{id}`（取得完整圖 + 節點 + 連線 + 自身權限角色）
  - `PUT /api/diagrams/{id}/meta`（重新命名、背景色、格線設定、公開下載開關）
  - `PUT /api/diagrams/{id}/snapshot`（**手動儲存**：單一交易更新圖屬性 + 節點增刪改 + 連線增刪改 + Revision 樂觀鎖 + 伺服器端防循環嵌套與同父層連線驗證）
  - `POST /api/diagrams/{id}/duplicate`（深拷貝整張圖）
  - `DELETE /api/diagrams/{id}`（Owner 專用，交易中清除權限、連線、節點、圖）
  - `POST /api/diagrams/import`（匯入 JSON 建立新圖並重映射所有 ID）
- **圖片：**
  - `POST /api/diagrams/{id}/images`（上傳驗證圖片檔）
  - `GET /api/diagrams/{id}/images/{fileName}`（依檢視權限或有效 `ShareToken` 串流回傳圖片）
  - `GET /api/diagrams/{id}/images/{fileName}/data-uri`（供匯出獨立 SVG 時取得 Base64 Data URI）
- **權限與公開分享：**
  - `GET /api/diagrams/{id}/permissions`（Owner 取得授權名單與公開連結狀態）
  - `POST /api/diagrams/{id}/permissions`（依 Username/Email 新增或更新 `viewer` / `editor` 授權）
  - `DELETE /api/diagrams/{id}/permissions/{userId}`（移除授權）
  - `PUT /api/diagrams/{id}/share`（切換 `IsPublic`、`AllowPublicDownload`，或重置 `ShareToken`）
  - `GET /share/{shareToken}`（公開唯讀檢視頁面，免登入）
  - `GET /api/share/{shareToken}`（取得公開唯讀圖 JSON 資料）

---

## 七、交付成果與自檢清單

完成後請提供：
1. 完整可於 Visual Studio 2022 開啟並 F5 執行的方案結構（`.sln`、`.csproj`、Controllers、Models/Data、Migrations、Views、`wwwroot`）。
2. `Dockerfile`、`docker-compose.yml`、`.dockerignore`、`.env.example` 與清晰的 `README.md`（含本機 LocalDB 啟動步驟、Docker 部署步驟、教室共用裝置 Demo 時的設定開關說明、單裝置長效 Token 之安全邊界說明）。
3. 確認並逐項驗證以下清單無誤：
   - [ ] EF Core SQL Server Migration 不觸發 Multiple Cascade Paths 錯誤
   - [ ] Argon2id + 隨機 Salt + 環境變數 Pepper 正確運作
   - [ ] 策略 B 單裝置登入阻擋第二台裝置、心跳更新與逾時釋放正常
   - [ ] 單裝置單註冊 Cookie/Token 阻擋與 `StrictDeviceRegister` 開關正常
   - [ ] 預設深色模式可切亮色、預設繁中可切全英文（無漏譯硬編碼文字）
   - [ ] 格線吸附正常且按住 `Ctrl` 可取消吸附、`Ctrl+滾輪` 縮放畫布不縮放網頁
   - [ ] 單擊節點出現外框與環繞按鈕，點編輯跳出 Modal；右側滑出大綱支援階層收合、定位與深拷貝複製
   - [ ] 群組容器可多層嵌套、拖曳連動、防循環嵌套、收合後視為單一節點
   - [ ] 禁止跨嵌套拉線、允許自環、允許重複平行線（偏移繪製不重疊）、預設 4 錨點與外圍任意附著皆正常
   - [ ] 無自動儲存，手動儲存按鈕含未儲存狀態指示、離開前有提醒、`Revision` 衝突有保護
   - [ ] `圖_權限` 授權角色（Owner / Editor / Viewer）與 `/share/{shareToken}` 公開連結唯讀檢視皆正常
   - [ ] JSON 下載/匯入與離線獨立 SVG 下載（`<tspan>` 換行、箭頭跟隨線色、上傳圖片轉 Base64 內嵌）皆正常
