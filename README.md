# 圖網 NodeMind（SVG 規劃與心智圖 Web 工具）

**圖網 NodeMind** 是一個基於 **ASP.NET Core 8 MVC**、**Entity Framework Core 8 (SQL Server)** 與 **純 SVG + 原生 ES Modules** 打造的現代化規劃與心智圖 Web 應用程式。支援 Visual Studio 2022 本機免安裝資料庫開發（LocalDB），並附完整多階段 Linux Docker 部署方案。

---

## 核心特色

- **公開產品首頁 (`/`) 與獨立編輯器 (`/editor`)：**
  - 未登入訪客造訪 `/` 即可瀏覽產品介紹與純 SVG 循環互動演示動畫，不會直接進入畫布或啟動心跳。
  - 已登入使用者可於 `/diagrams` 管理所有圖表（附含節點文字之動態迷你 SVG 縮圖與兩列式操作鈕）並進入 `/editor/{id}` 編輯。
- **純 SVG 互動畫布引擎（無 `<foreignObject>`）：**
  - 支援矩形、圓角矩形、橢圓、菱形、膠囊形、群組容器、圖片節點與**標記型便利貼（Sticky Note，存於資料庫與 JSON，不輸出於 SVG / PNG）**。
  - 所有節點文字支援 `10px–72px` 字級調整（含 `A-` / `A+` 快捷按鈕），自動換行與動態容器標題列高度。
  - 格線顯示與吸附（**按住 `Ctrl` 鍵暫時取消吸附與軸線磁吸**）、`Shift + 滾輪` 左右平移、`Ctrl + 滾輪` 游標縮放、拉線時按住 `Shift` 鎖定 `45°` 倍數。
  - 群組容器採**獨立本地座標系**：收起外觀與普通節點一致、展開固定外部尺寸並於內部以等比向量 SVG 顯示子流程；支援雙擊展開、專注模式編輯，以及**收起或展開狀態皆可透過 `Ctrl + 滾輪` 無限放大穿透進入子層**。
  - 連線支援預設 4 錨點與外圍任意附著、貝茲 / 直線 / 90° 直角折線（支援**直接拖曳水平/垂直邊段**、自動平化冗餘點與法線方向箭頭修正）、自環與平行多線，前後端均禁止跨嵌套層級與便利貼連線。
- **右側雙分頁大綱面板（節點 / 連線）：** 樹狀檢視所有嵌套節點與全部/當前層級連線、即時過濾、滑鼠懸停高亮畫布連線、點擊自動切換層級定位與一鍵建立副本。
- **多格式匯出與匯入：** 統一複合下載按鈕支援 **PNG（預設，2x 高解析度、自動降倍率防爆與跨網域防呆）**、**離線獨立向量 SVG** 與 **JSON**（支援匯入建立新圖或覆蓋當前畫布）。
- **手動存檔與並發保護：** 禁止自動儲存；頂部具未儲存狀態指示與 `Ctrl+S`；離開提醒與 `Revision` 樂觀鎖防覆蓋；底部操作提示可收起為角落 `i` 按鈕並記憶於 `localStorage`。
- **預設深色 / 亮色模式 & 繁體中文 (`中`) / 英文 (`EN`) 雙語切換 & 手機響應式排版（RWD）。**

---

## Google OAuth 2.0 登入與唯一綁定設定指南

系統採用 **Google 帳戶登入 + `GoogleSubjectId`（`sub`）篩選式唯一索引**，確保一個 Google 帳戶僅對應並自動建立單一工作區帳號。**若未設定金鑰，應用程式仍可正常啟動**，並於 `/login` 顯示設定提示。

### 1. Google Cloud Console 建立 OAuth 憑證
1. 前往 [Google Cloud Console](https://console.cloud.google.com/) 建立或選擇專案。
2. 至 **APIs & Services → OAuth consent screen（OAuth 同意畫面）**：
   - 選擇 **External（外部）**，填寫應用程式名稱（如 `圖網 NodeMind`）與聯絡信箱。
   - 新增 Scopes：`openid`、`.../auth/userinfo.email`、`.../auth/userinfo.profile`。
   - 測試階段於 **Test users** 加入要測試的 Google 信箱。
3. 至 **APIs & Services → Credentials（憑證） → Create Credentials → OAuth client ID**：
   - 應用程式類型選擇 **Web application**。
   - 於 **Authorized redirect URIs（已授權的重新導向 URI）** 加入：
     - 本機開發：`http://localhost:5280/signin-google`（以及 Visual Studio HTTPS 埠如 `https://localhost:7280/signin-google`）
     - 正式環境：`https://<您的網域>/signin-google`（本專案已啟用 `ForwardedHeaders`，支援 Nginx / Cloudflare Tunnel 反向代理）
4. 複製產生的 **Client ID** 與 **Client Secret**。

### 2. 注入金鑰（嚴禁寫死進原始碼或 Git）
- **本機開發（建議使用 .NET User Secrets 或環境變數）：**
  ```powershell
  dotnet user-secrets --project NodeMind/NodeMind.csproj set "Authentication:Google:ClientId" "<YOUR_CLIENT_ID>"
  dotnet user-secrets --project NodeMind/NodeMind.csproj set "Authentication:Google:ClientSecret" "<YOUR_CLIENT_SECRET>"
  ```
- **Docker 正式部署：** 寫入 `.env`（參考 `.env.example`）：
  ```env
  AUTHENTICATION__GOOGLE__CLIENTID=your-google-client-id.apps.googleusercontent.com
  AUTHENTICATION__GOOGLE__CLIENTSECRET=your-google-client-secret
  AUTH__ALLOWLEGACYPASSWORDLOGIN=false
  ```
- **舊帳號過渡開關：** `Auth:AllowLegacyPasswordLogin` 預設為 `false`；若既有未綁定本地帳號需遷移至 Google 綁定，管理員可暫時設為 `true`，使用者即可於 `/login` 展開「使用既有本地帳號登入（供綁定 Google 使用）」完成登入後至 `/profile` 綁定 Google。
- **測試階段重置舊本地測試帳號：** 若本機測試時遇到 Email 與舊本地測試帳號衝突，且不需保留舊測試資料，可依外鍵順序於 LocalDB 清空測試資料表後再重新以 Google 首次登入建立帳號：
  ```sql
  DELETE FROM DiagramPermissions;
  DELETE FROM DiagramEdges;
  DELETE FROM DiagramNodes;
  DELETE FROM Diagrams;
  DELETE FROM Users;
  ```

---

## 本機開發啟動步驟（Visual Studio 2022 + LocalDB）

1. 確認已安裝 **.NET 8.0 SDK** 與 Visual Studio 2022（內建 `SQL Server LocalDB`）。
2. 使用 Visual Studio 2022 開啟根目錄 [`NodeMind.sln`](NodeMind.sln)，直接按 **F5** 啟動（自動套用所有 EF Core Migrations）。
3. 或透過命令列啟動：
   ```powershell
   dotnet restore NodeMind.sln
   dotnet run --project NodeMind/NodeMind.csproj
   ```
   瀏覽器開啟 `http://localhost:5280` 即可瀏覽產品首頁並使用。
4. 手動執行資料庫 Migration：
   ```powershell
   dotnet tool restore
   dotnet ef database update --project NodeMind/NodeMind.csproj --startup-project NodeMind/NodeMind.csproj
   ```

---

## 正式環境 Linux Docker 部署步驟

1. 複製環境變數範本並填入正式強密碼、隨機金鑰與 Google OAuth 憑證：
   ```bash
   cp .env.example .env
   ```
   請務必修改 `.env` 中的 `MSSQL_SA_PASSWORD`、`SECURITY__PASSWORD_PEPPER`、`SECURITY__SESSION_SIGNING_KEY`、`AUTHENTICATION__GOOGLE__CLIENTID` 與 `AUTHENTICATION__GOOGLE__CLIENTSECRET`。
2. 建置並啟動容器（包含 `app` 與 `db` 服務及持久化 Volume）：
   ```bash
   docker compose up -d --build
   ```
3. 啟動後瀏覽 `http://localhost:8080`（或反向代理 HTTPS 網域）。
   - 節點與頭像圖片存放於獨立掛載 Volume `/data/uploads`，均經由授權 API 驗證權限後串流回傳。

---

## 安全架構說明

1. **Google 唯一綁定 + 舊版 Argon2id 防護：**
   - 新帳號以 Google 不可變 `sub`（`Users.GoogleSubjectId` 篩選式唯一索引）唯一綁定，絕不信任前端傳入的 Email/ID。
   - 保留 Argon2id（64 MB、3 次迭代、並行度 2）+ 隨機 16-byte Salt + 環境變數 Pepper 與固定時間比對，供舊帳號過渡使用。
2. **單裝置登入（策略 B）與防死鎖心跳：**
   - 每次授權請求驗證 SHA-256 `ActiveSessionTokenHash` 與 UTC 閒置時間；第二台裝置登入將被拒絕並回報剩餘自動釋放分鐘數。
   - 瀏覽器切換登入其他帳號時，後端同步釋放原 Cookie 帳號的資料庫 Session，避免孤兒鎖定。
   - 已登入頁面由獨立模組 `session-heartbeat.js` 每 2 分鐘發送 `POST /api/auth/heartbeat`；匿名訪客瀏覽 `/` 或 `/share/{token}` 不會啟動心跳。
   - 本機測試若因清除 Cookie 導致單一測試帳號鎖定，可執行：
     ```sql
     UPDATE Users
     SET ActiveSessionTokenHash = NULL, SessionLastSeenAt = NULL
     WHERE Username = N'您的測試帳號';
     ```
3. **其他基礎防護：**
   - 全站狀態變更 API 皆驗證 Anti-Forgery Token（`X-CSRF-TOKEN`）。
   - 圖片上傳嚴格檢查副檔名（`.png` / `.jpg` / `.jpeg` / `.webp` / `.gif`）、Magic Bytes 與 10 MB 上限，**明文禁止上傳 `.svg`**。
   - 外部圖片網址僅允許 `http://` 與 `https://`，文字輸入均以安全 DOM `textContent` / SVG 文字節點渲染。
