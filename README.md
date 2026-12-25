# 圖網 NodeMind（SVG 規劃與心智圖 Web 工具）

**圖網 NodeMind** 是一個基於 **ASP.NET Core 8 MVC**、**Entity Framework Core 8 (SQL Server)** 與 **純 SVG + 原生 ES Modules** 打造的現代化規劃與心智圖 Web 應用程式。支援 Visual Studio 2022 本機免安裝資料庫開發（LocalDB），並附完整多階段 Linux Docker 部署方案。

---

## 核心特色

- **純 SVG 互動畫布引擎（無 `<foreignObject>`）：**
  - 支援矩形、圓角矩形、橢圓、菱形、膠囊形、多層嵌套群組容器與圖片節點。
  - 格線顯示（點狀 / 線狀）與格線吸附，**按住 `Ctrl` 鍵暫時取消吸附**；`Ctrl + 滑鼠滾輪` 以游標為中心縮放畫布（不觸發瀏覽器整頁縮放）。
  - 單擊節點顯示高亮外框、8 向縮放點、4 向預設錨點與精準定位 HTML 環繞操作鈕（編輯 Modal、拉線、新增子節點、收合/展開、移出容器、複製、置頂/置底、刪除）。
  - 群組容器支援多層嵌套、拖曳連動子孫節點、防循環嵌套檢查、收合為單一節點並隱藏後代與內部連線。
  - 連線支援預設 4 錨點與**節點外圍任意位置附著**、貝茲曲線 / 直線 / 直角折線、實線 / 虛線 / 點線、四種箭頭方向（自動跟隨線色）、文字標籤底框、**允許自環**與**允許平行多線（自動偏移不重疊）**，並於前後端嚴格**禁止跨嵌套層級連線**。
- **右側滑出層級大綱面板：** 樹狀檢視所有嵌套節點、即時關鍵字過濾、分層收合、點擊定位（自動展開收合中的祖先容器）與單鍵深拷貝複製。
- **手動存檔與並發保護：** 禁止自動儲存；頂部導覽列具未儲存狀態指示與 `Ctrl+S` 快捷鍵；離開或切換圖前自動攔截提醒；透過 `Revision` 樂觀鎖防範多人同時編輯覆蓋衝突。
- **匯出與匯入：** 匯出/匯入 JSON（匯入自動重映射所有 UUID 與檢查循環/跨層連線）；匯出離線獨立可用 SVG（自動計算 `viewBox`、`<tspan>` 換行、伺服器圖片轉 Base64 Data URI 內嵌，外部圖片 CORS 失敗時優雅降級並提示）。
- **權限控管與公開分享：** 支援 `Owner` / `Editor` / `Viewer` 授權角色與免登入 `/share/{shareToken}` 公開唯讀檢視（可控制是否允許公開下載、隨時重置 Token）。
- **預設深色 / 亮色模式 & 預設繁體中文 / 英文雙語切換：** 集中式 CSS Variables 與 `i18n.js` 字典，登入後自動同步偏好至資料庫。

---

## 本機開發啟動步驟（Visual Studio 2022 + LocalDB）

1. 確認已安裝 **.NET 8.0 SDK** 與 Visual Studio 2022（勾選 ASP.NET 與網頁開發工作負載，內建 `SQL Server LocalDB`）。
2. 使用 Visual Studio 2022 開啟根目錄的 [`NodeMind.sln`](NodeMind.sln)，直接按 **F5** 啟動。
   - 應用程式啟動時會自動連線至 `(localdb)\MSSQLLocalDB` 並套用 `NodeMind/Migrations` 中的 EF Core Migration，無需手動建立資料庫。
3. 或透過命令列啟動：
   ```powershell
   dotnet restore NodeMind.sln
   dotnet run --project NodeMind/NodeMind.csproj
   ```
   瀏覽器開啟 `http://localhost:5280` 即可使用（未登入將自動導向 `/login`）。
4. 若需手動管理 Migration，本專案已附本地工具清單（`.config/dotnet-tools.json`）：
   ```powershell
   dotnet tool restore
   dotnet ef database update --project NodeMind/NodeMind.csproj --startup-project NodeMind/NodeMind.csproj
   ```

---

## 正式環境 Linux Docker 部署步驟

1. 複製環境變數範本並填入正式強密碼與隨機金鑰：
   ```bash
   cp .env.example .env
   ```
   請務必修改 `.env` 中的：
   - `MSSQL_SA_PASSWORD`
   - `SECURITY__PASSWORD_PEPPER`
   - `SECURITY__SESSION_SIGNING_KEY`
2. 建置並啟動容器（包含 `app` 與 `db` 服務及持久化 Volume）：
   ```bash
   docker compose up -d --build
   ```
3. 啟動後瀏覽 `http://localhost:8080`（或 `.env` 設定的 `APP_HOST_PORT`）。
   - 資料庫自動等待 SQL Server Healthy 後執行 EF Core Migration。
   - 節點圖片存放於獨立掛載 Volume `/data/uploads`（非 `wwwroot` 靜態根目錄），所有圖片請求均經由 `/api/diagrams/{id}/images/{fileName}` 驗證權限後串流回傳。

---

## 安全架構與設定開關說明

### 1. 密碼雜湊（Argon2id + Salt + Pepper）
- 採用 `Konscious.Security.Cryptography.Argon2`（**Argon2id**），預設記憶體 64 MB、迭代 3 次、並行度 2。
- 每位使用者註冊時以 `RandomNumberGenerator` 產生 16-byte 隨機 Salt 存於資料庫，並結合伺服器端環境變數 `SECURITY__PASSWORD_PEPPER`（透過 Argon2 `KnownSecret` 混入），驗證時使用固定時間比較（`CryptographicOperations.FixedTimeEquals`）。

### 2. 單裝置登入（策略 B）與防死鎖心跳
- 登入成功後產生隨機 Token，以 SHA-256 雜湊存入 `Users.ActiveSessionTokenHash` 並簽章寫入 `HttpOnly` Cookie。
- 每次授權請求均比對資料庫雜湊與 UTC 閒置時間；若帳號已有未逾時之有效 Session，**第二台裝置嘗試登入將被拒絕（`409`）並回報剩餘自動釋放分鐘數**。
- 若瀏覽器原已持有帳號 A 的有效 Cookie 並直接登入帳號 B 或註冊新帳號，後端會先同步釋放帳號 A 的資料庫 Session，避免孤兒鎖定。
- 前端於登入期間由獨立模組 `session-heartbeat.js`（不依賴畫布引擎）每 2 分鐘發送 `POST /api/auth/heartbeat` 更新 UTC `SessionLastSeenAt`；若超過閒置時間（預設 30 分鐘，可於 `Security:SessionIdleTimeoutMinutes` 調整），舊 Session 自動失效以防帳號死鎖。
- **開發／誤清 Cookie 復原選項：**
  - `Security:AllowForceTakeoverWithPassword`（正式與開發預設皆為 `false`，維持嚴格策略 B）：若設為 `true`，遇到 `409` 時登入頁會顯示「強制登出舊裝置並登入」按鈕，再次驗證完整 Argon2id 密碼後即可接管並釋放舊裝置。
  - 若於本機 LocalDB 開發測試時不慎清除瀏覽器 Cookie 導致單一測試帳號暫時鎖定，可執行以下安全 SQL 僅釋放該單一帳號（不動任何圖表資料）：
    ```sql
    UPDATE Users
    SET ActiveSessionTokenHash = NULL, SessionLastSeenAt = NULL
    WHERE Username = N'您的測試帳號';
    ```

### 3. 單裝置單註冊防護、教室 Demo 開關與誠實安全邊界
- 註冊時寫入 365 天長效 `HttpOnly` Cookie (`NodeMind.DeviceId`)，同時搭配前端 `localStorage` Device Token 與輕量瀏覽器特徵雜湊（時區、語系、螢幕解析度、User-Agent），送至後端計算 HMAC-SHA256 存於 `Users.RegisterDeviceTokenHash` 與 `Users.RegisterDeviceHash`。
- **教室共用電腦 / 測試展示開關：**
  於 `NodeMind/appsettings.Development.json`（或 Docker `.env`）提供兩個開關：
  - `Security:StrictDeviceRegister`（預設 `true`）：設為 `false` 可暫時關閉單裝置註冊阻擋，方便於同一台電腦建立多個測試帳號進行權限/協作展示。
  - `Security:StrictDeviceFingerprintCheck`（預設 `true`）：設為 `false` 可僅依 Cookie 與 Device Token 檢查，避免同教室規格完全相同的電腦因指紋相同而被誤擋。
- **安全邊界說明：** 受限於標準 Web 瀏覽器沙盒架構，若使用者主動清除所有瀏覽器 Cookie 與 `localStorage` 並切換至無痕模式（且關閉指紋比對或更改環境特徵），純網頁應用程式無法取得硬體序號來永久識別實體主機；本機制旨在提供無侵入性且實務有效的防濫用門檻。

### 4. 其他防護
- 全站狀態變更 API 皆驗證 Anti-Forgery Token（`X-CSRF-TOKEN`）。
- 圖片上傳嚴格檢查副檔名（`.png` / `.jpg` / `.jpeg` / `.webp` / `.gif`）、檔案標頭 Magic Bytes 與 10 MB 大小上限，**明文禁止上傳 `.svg`** 以杜絕 Stored XSS。
- 外部圖片網址僅允許 `http://` 與 `https://` 協定，所有使用者文字輸入皆以安全 DOM `textContent` / SVG 文字節點渲染。
