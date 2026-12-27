# 圖網 NodeMind

**純 SVG 分層流程規劃與心智圖 Web 應用程式（ASP.NET Core 8 MVC + EF Core 8 + SQL Server + 原生 ES Modules）**

<!-- 專案版本與瀏覽次數 -->
![Version](https://img.shields.io/badge/Version-v1.1.0-0EA5E9?style=flat-square)
![Views](https://komarev.com/ghpvc/?username=youchen624-NodeMind-NFU-web-project&label=Views&color=0e75b6&style=flat-square)

<!-- 核心平台與執行環境 -->
![.NET 8.0](https://img.shields.io/badge/.NET-8.0-512BD4?style=flat-square&logo=dotnet&logoColor=white)
![ASP.NET Core MVC](https://img.shields.io/badge/ASP.NET%20Core%20MVC-8.0-512BD4?style=flat-square&logo=dotnet&logoColor=white)
![SQL Server](https://img.shields.io/badge/SQL%20Server-2022%20%2F%20LocalDB-CC2927?style=flat-square&logo=microsoftsqlserver&logoColor=white)

<!-- 後端相依套件與工具（對應 NodeMind.csproj 與 .config/dotnet-tools.json） -->
![EF Core SqlServer](https://img.shields.io/badge/EF%20Core%20SqlServer-8.0.11-512BD4?style=flat-square)
![EF Core Design & Tools](https://img.shields.io/badge/EF%20Core%20Design%20%2F%20Tools-8.0.11-512BD4?style=flat-square)
![Google OAuth](https://img.shields.io/badge/Authentication.Google-8.0.11-4285F4?style=flat-square&logo=google&logoColor=white)
![Argon2id](https://img.shields.io/badge/Konscious.Argon2-1.3.1-0F766E?style=flat-square)
![dotnet-ef](https://img.shields.io/badge/dotnet--ef-8.0.11-512BD4?style=flat-square)

<!-- 前端技術與容器部署 -->
![HTML5 & CSS3](https://img.shields.io/badge/HTML5%20%2F%20CSS3-CSS%20Variables-1572B6?style=flat-square&logo=css3&logoColor=white)
![JavaScript ES Modules](https://img.shields.io/badge/JavaScript-Native%20ES%20Modules%20(Zero%20Bundler)-F7DF1E?style=flat-square&logo=javascript&logoColor=black)
![Pure SVG Canvas](https://img.shields.io/badge/Canvas-Pure%20SVG-FFB13B?style=flat-square&logo=svg&logoColor=black)
![Docker](https://img.shields.io/badge/Docker-Multi--Stage%20Linux-2496ED?style=flat-square&logo=docker&logoColor=white)
![Docker Compose](https://img.shields.io/badge/Docker%20Compose-app%20%2B%20db-2496ED?style=flat-square&logo=docker&logoColor=white)

---

## 專案簡介

**圖網 NodeMind** 是一套專為系統架構設計、分層流程規劃與專案心智圖打造的全端 Web 應用程式。後端採用 **ASP.NET Core 8.0 MVC** 與 **Entity Framework Core 8 (Code-First)**，預設支援 Visual Studio 2022 內建 **SQL Server LocalDB** 免安裝開發，並提供 Linux 多階段 **Docker / Docker Compose** 部署方案；前端採**原生模組化 JavaScript（ES Modules）** 與 **純 SVG 畫布**，零第三方前端框架與打包工具依賴。

---

## 核心功能總覽

- **公開產品首頁（`/`）**：免登入瀏覽，內建純 SVG 驅動的 6 幕固定劇本互動演示動畫（支援上／下一幕、播放／暫停、繁中／英文雙語與 `prefers-reduced-motion`）。
- **圖表管理中心（`/diagrams`）**：全部／我的圖表／共用給我／公開分享分類頁籤、即時搜尋與排序、卡片（動態根層級 SVG 迷你縮圖）與雙排操作按鈕表格視圖、建立／重新命名／複製／刪除／權限分享／JSON 匯入與下載。
- **純 SVG 畫布編輯器（`/editor`）**：
  - 節點（矩形／圓角／橢圓／菱形／膠囊）、圖片節點（伺服器上傳驗證或外部 HTTP/HTTPS 網址）、**標記型便利貼**（僅存資料庫與 JSON，匯出 PNG/SVG 時自動排除）與**全節點右下角待辦勾選框（`IsChecked`）**。
  - 新增工具鼠標幽靈預覽（Ghost Preview）、格線吸附（按住 `Ctrl` 暫時關閉吸附）、`Shift` 鎖定 45° 拉線、`Shift + 滾輪` 左右平移。
- **群組容器獨立本地座標系與無限鑽取**：
  - 收起時外觀等同普通節點並附帶子數量角標；展開時外部尺寸固定不變、內部以巢狀 `<svg viewBox>` 等比向量縮放預覽，並依螢幕像素自動調整細節（LOD）。
  - 支援雙擊／按鈕專注編輯進入子層、`Ctrl + 滾輪` 連續放大自動穿透進入與縮小自動退回、麵包屑導覽列與跨層移動。
- **彈性連線與直角折線邊段拖曳**：
  - 支援貝茲曲線（含 Catmull-Rom 多點穿過）、多段直線與 90° 直角折線；支援自環、平行重複線、起終點重接、線上標籤滑動（`LabelPositionT`）。
  - 直角折線支援直接拖曳水平／垂直邊段、磁吸輔助線，以及放開後自動平化冗餘共線點。
- **右側雙分頁大綱面板**：切換「節點（樹狀結構＋待辦勾選同步）」與「連線（支援全部層級／目前層級篩選與懸停高亮）」。
- **多格式匯出與匯入**：一體化複合下載按鈕（預設高解析 **PNG**，依最深層等效字級在瀏覽器安全上限內自動升倍至 2x–4x；另提供純向量巢狀 **SVG** 與完整 **JSON** 備份／還原）。
- **手動儲存與資料安全**：不自動覆寫（提供未儲存圓點與離開確認）、完整 Undo / Redo、編輯 Modal 防拖曳誤關與未儲存三選一確認、`Revision` 樂觀並發鎖。
- **認證、協作與響應式設計**：Google OAuth 2.0 單一 `sub` 綁定、策略 B 單裝置登入與 2 分鐘心跳、角色權限（`Owner` / `Editor` / `Viewer`）與公開唯讀連結（`/share/{shareToken}`）、深／亮色主題、繁體中文／English 雙語、手機 RWD 與獨立法務閱讀頁（`/terms`、`/privacy`）。

---

## 技術棧與相依套件明細

> 下表所有套件與工具版本皆直接對應 `NodeMind/NodeMind.csproj`、`.config/dotnet-tools.json`、`Dockerfile` 與 `docker-compose.yml`。

| 層級 | 套件 / 技術名稱 | 實測版本 | 用途說明 |
| :--- | :--- | :--- | :--- |
| 後端框架 | `.NET` / `ASP.NET Core MVC` | `8.0` (`net8.0`) | MVC 視圖、Web API、Rate Limiting、Anti-Forgery、ForwardedHeaders |
| 資料庫 ORM | `Microsoft.EntityFrameworkCore.SqlServer` | `8.0.11` | EF Core Code-First SQL Server 提供者（LocalDB & SQL Server Linux） |
| EF 設計工具 | `Microsoft.EntityFrameworkCore.Design` | `8.0.11` | Migration 產生與設計階段支援（`PrivateAssets=all`） |
| EF 套件工具 | `Microsoft.EntityFrameworkCore.Tools` | `8.0.11` | Visual Studio Package Manager Console 指令支援 |
| CLI 工具 | `dotnet-ef` (`.config/dotnet-tools.json`) | `8.0.11` | 本機命令列建立與套用資料庫 Migration |
| 外部認證 | `Microsoft.AspNetCore.Authentication.Google` | `8.0.11` | Google OAuth 2.0（`openid`、`profile`、`email`）登入與帳號綁定 |
| 密碼雜湊 | `Konscious.Security.Cryptography.Argon2` | `1.3.1` | 舊版密碼帳號（選用）之 Argon2id + 隨機 Salt + Pepper 雜湊 |
| 前端引擎 | HTML5 / CSS3 / 原生 JS ES Modules / Pure SVG | 瀏覽器原生（零 npm 打包依賴） | 互動畫布、模組化狀態管理、匯出引擎、雙語與深亮色變數 |
| 容器映像 | `mcr.microsoft.com/dotnet/sdk` & `aspnet` | `8.0` | 多階段建置並以非 root `app` 使用者執行於 Linux 容器 |
| 資料庫容器 | `mcr.microsoft.com/mssql/server` | `2022-latest` | Docker Compose 正式環境 SQL Server 2022 Express 容器 |

---

## 專案架構與目錄樹

```text
NodeMind_NFU_web-project/
├── NodeMind.sln
├── Dockerfile                          # .NET 8 Linux 多階段建置（非 root USER app）
├── docker-compose.yml                  # app + db (SQL Server 2022) 雙服務編排
├── .env.example                        # 環境變數範本（含 Google OAuth、安全金鑰與法務設定）
├── .config/
│   └── dotnet-tools.json               # dotnet-ef 8.0.11 本機工具清單
└── NodeMind/
    ├── NodeMind.csproj
    ├── Program.cs                      # DI、.env 載入、OAuth、Rate Limiting、安全標頭、AutoMigrate
    ├── appsettings.json                # 基礎設定（LocalDB、Security、Storage、Legal）
    ├── appsettings.Development.json    # 本機開發設定（開發用 Pepper / SessionKey）
    ├── Properties/launchSettings.json  # VS 2022 啟動設定（http:5280 / https:7280）
    ├── Options/                        # SecurityOptions、GoogleAuthOptions、StorageOptions、LegalOptions
    ├── Models/
    │   ├── Entities/                   # User、Diagram、DiagramNode、DiagramEdge、DiagramPermission
    │   └── Dtos/                       # AuthDtos、DiagramDtos、PermissionDtos
    ├── Data/
    │   ├── NodeMindDbContext.cs        # Fluent API、篩選式唯一索引、NoAction 防多重串聯
    │   └── NodeMindDbContextFactory.cs # 設計階段 DbContext 工廠
    ├── Migrations/                     # 4 份增量 EF Core Migration
    ├── Security/
    │   ├── SessionAuthenticationHandler.cs  # 單裝置 Session Cookie 驗證處理常式
    │   ├── SessionTokenService.cs           # HMAC-SHA256 Cookie 簽章、SHA-256、固定時間比對
    │   ├── PasswordHasherService.cs         # Argon2id + 16-byte Salt + Pepper
    │   └── ImageValidationService.cs        # 副檔名、Magic Bytes、禁傳 SVG、路徑邊界檢查
    ├── Services/
    │   └── DiagramService.cs           # 圖表 CRUD、快照交易、樂觀鎖、圖形驗證、匯入複製
    ├── Controllers/                    # Home、Auth、Diagrams、Images、Permissions、Share
    ├── Views/
    │   ├── Shared/_Layout.cshtml       # 全站版面、Import Map、條件式心跳載入
    │   └── Home/                       # Landing、Index、Diagrams、Profile、Login、Register、Share、Terms、Privacy
    └── wwwroot/
        ├── favicon.svg / favicon-32x32.png / apple-touch-icon.png
        ├── css/theme.css               # 深／亮色 CSS Variables、RWD 與列印樣式
        └── js/                         # 17 個原生 ES Modules（app、canvas、geometry、exporter、modals、legal 等）
```

---

## 路由與核心 API 總覽

### 頁面路由（MVC Views）

| 路由 | 存取權限 | 說明 |
| :--- | :--- | :--- |
| `GET /` | 公開 | 產品首頁與 6 幕純 SVG 演示動畫（若附 `?diagramId={id}` 自動 302 導向 `/editor`） |
| `GET /editor`、`GET /editor/{id}` | 需登入 | 純 SVG 圖表畫布編輯器（支援 `?diagramId={id}`） |
| `GET /diagrams` | 需登入 | 圖表管理頁（CRUD、分類、搜尋、卡片 SVG 縮圖與雙排表格檢視） |
| `GET /profile` | 需登入 | 個人資料、頭像、Google 綁定狀態、單裝置狀態與永久刪除帳號 |
| `GET /login` | 公開 | Google OAuth 2.0 登入頁（`GET /register` 預設 302 導向 `/login`） |
| `GET /share/{shareToken}` | 公開 | 匿名唯讀公開分享檢視頁（支援容器鑽取與條件式下載） |
| `GET /terms`、`GET /privacy` | 公開 | 獨立精簡排版之使用條款與隱私權政策（繁中／EN、深亮色、零心跳、可列印） |

### 核心 REST API

| 群組 | 主要端點 | 說明 |
| :--- | :--- | :--- |
| 認證與個人資料 | `GET /api/auth/config`、`GET /api/auth/google/login`、`GET /api/auth/google/callback`、`GET /api/auth/google/link`、`GET /api/auth/csrf`、`POST /api/auth/logout`、`POST /api/auth/heartbeat`、`GET /api/auth/me`、`GET/PUT /api/auth/profile`、`PATCH /api/auth/preferences`、`POST/DELETE/GET /api/auth/avatar`、`DELETE /api/auth/account` | Google 登入／綁定、CSRF Token、單裝置心跳、個人資料、頭像與刪帳（舊版 `/api/auth/login` 與 `/api/auth/register` 預設關閉） |
| 圖表操作 | `GET/POST /api/diagrams`、`GET /api/diagrams/{id}`、`GET /api/diagrams/{id}/thumbnail`、`PUT /api/diagrams/{id}/meta`、`PUT /api/diagrams/{id}/snapshot`、`POST /api/diagrams/{id}/duplicate`、`DELETE /api/diagrams/{id}`、`POST /api/diagrams/import` | 圖表清單、縮圖、中繼資料、含 `Revision` 樂觀鎖之快照交易、複製、刪除與 JSON 匯入 |
| 圖片服務 | `POST /api/diagrams/{diagramId}/images`、`GET /api/diagrams/{diagramId}/images/{fileName}`、`GET /api/diagrams/{diagramId}/images/{fileName}/data-uri` | 受權限與圖表引用控管之圖片上傳與串流（禁 SVG、驗證 Magic Bytes、公開 `data-uri` 同步檢查 `AllowPublicDownload`） |
| 權限與分享 | `GET/POST /api/diagrams/{diagramId}/permissions`、`DELETE /api/diagrams/{diagramId}/permissions/{targetUserId}`、`PUT /api/diagrams/{diagramId}/share`、`GET /api/share/{shareToken}` | 擁有者管理協作者角色、開關公開連結／下載權限與重置 `ShareToken` |

---

## 本機開發快速上手（Visual Studio 2022 + LocalDB）

### 事前準備
- [.NET 8.0 SDK](https://dotnet.microsoft.com/download/dotnet/8.0) 或 Visual Studio 2022（含 ASP.NET 與網頁開發工作負載 + SQL Server LocalDB）

### 1. 設定機密（擇一方式，勿提交進 Git）

**方式 A：專案根目錄建立 `.env`（`Program.cs` 啟動時會自動載入且不覆寫既有系統環境變數）**
```powershell
Copy-Item .env.example .env
# 編輯 .env 填入 Authentication__Google__ClientId 與 Authentication__Google__ClientSecret
```

**方式 B：使用 .NET User Secrets（`NodeMind.csproj` 已內建 `UserSecretsId`）**
```powershell
cd NodeMind
dotnet user-secrets set "Authentication:Google:ClientId" "你的-client-id.apps.googleusercontent.com"
dotnet user-secrets set "Authentication:Google:ClientSecret" "你的-client-secret"
```

### 2. 資料庫 Migration（4 份增量 Migration）
`appsettings.json` 預設 `Database:AutoMigrate = true`，啟動時會自動連線至 `(localdb)\MSSQLLocalDB`（資料庫 `NodeMindDb`）並套用以下 4 份 Migration：
1. `20261224152449_InitialCreate` — 5 張核心表與索引
2. `20261225035801_AddRoutingNestedViewportAndProfile` — 連線控制點、標籤位置、容器本地視角與個人資料欄位
3. `20261225061446_AddGoogleAuthBinding` — `GoogleSubjectId` 篩選式唯一索引、`GoogleEmail`、`GooglePictureUrl` 與可為空密碼欄位
4. `20261225082654_AddNodeChecklistState` — `DiagramNodes.IsChecked` 待辦勾選狀態

如需手動套用 Migration：
```powershell
dotnet tool restore
dotnet ef database update --project NodeMind/NodeMind.csproj
```

### 3. 啟動執行
- **Visual Studio 2022：** 開啟 `NodeMind.sln`，選擇 `https`（`https://localhost:7280`）或 `http`（`http://localhost:5280`）設定檔按 `F5`。
- **命令列：**
  ```powershell
  dotnet run --project NodeMind/NodeMind.csproj --launch-profile https
  ```

---

## Google OAuth 2.0 設定指南

1. 前往 [Google Cloud Console](https://console.cloud.google.com/) 建立或選取專案。
2. 於 **APIs & Services → OAuth consent screen（Google Auth Platform）** 設定應用程式名稱、支援信箱，並加入 Scope：`openid`、`profile`、`email`（測試階段請將測試帳號加入 Test Users）。
3. 於 **Credentials → Create Credentials → OAuth client ID（Web application）**，填入 **Authorized redirect URIs**：
   - 本機 HTTPS 開發：`https://localhost:7280/signin-google`
   - 本機 HTTP 開發：`http://localhost:5280/signin-google`
   - IIS Express（若使用）：`https://localhost:44380/signin-google`
   - 正式環境：`https://你的網域/signin-google`
4. 將產生的 **Client ID** 與 **Client Secret** 填入 `.env`、User Secrets 或容器環境變數（`Authentication__Google__ClientId`、`Authentication__Google__ClientSecret`）。
5. **關於舊本地帳號衝突：** 當 `Auth:AllowLegacyPasswordLogin = false`（預設）且 Google Email 與既有未綁定本地帳號重疊時，系統基於防帳號劫持原則會拒絕靜默覆寫；若為本機測試階段需重置舊測試帳號，可參考下方「常用除錯 SQL」。

---

## Docker Compose 正式部署與環境變數

```bash
cp .env.example .env
# 務必替換 .env 內所有密碼、Pepper、SessionSigningKey 與 Google OAuth 憑證
docker compose up -d --build
```

- 預設 Web 服務監聽主機 `${APP_HOST_PORT:-8080}`（容器內以非 root 使用者 `app` 監聽 `8080`）。
- 預設 SQL Server 僅綁定主機 `127.0.0.1:${MSSQL_HOST_PORT:-14333}`（避免 1433 直接對公網暴露）。
- 正式對外建議在前端配置反向代理（Nginx / Caddy / Cloudflare Tunnel）提供 HTTPS；若需限制受信任反向代理來源 IP，可於設定檔配置 `ForwardedHeaders:KnownProxies`。

### 主要環境變數對照表

| 環境變數（`.env` / Compose） | 預設值 | 說明 |
| :--- | :--- | :--- |
| `APP_HOST_PORT` | `8080` | Web 應用對外埠號 |
| `MSSQL_HOST_BIND` / `MSSQL_HOST_PORT` | `127.0.0.1` / `14333` | SQL Server 主機綁定位址與埠號 |
| `MSSQL_SA_PASSWORD` | *(必填)* | SQL Server `sa` 高強度密碼 |
| `SECURITY__PASSWORD_PEPPER` | *(必填)* | Argon2id 伺服器端 Pepper（建議 >= 32 字元隨機值） |
| `SECURITY__SESSION_SIGNING_KEY` | *(必填)* | Session Cookie HMAC-SHA256 簽章金鑰（建議 >= 32 字元隨機值） |
| `Authentication__Google__ClientId` / `ClientSecret` | `""` | Google OAuth 2.0 憑證（留空不會造成啟動崩潰，登入頁會提示未設定） |
| `AUTH_ALLOW_LEGACY_PASSWORD_LOGIN` | `false` | 舊版帳密登入過渡開關（正式建議維持 `false`） |
| `SECURITY_SESSION_IDLE_MINUTES` | `30` | 策略 B 單裝置工作階段閒置自動釋放分鐘數 |
| `SECURITY_STRICT_DEVICE_REGISTER` / `_FINGERPRINT` | `true` / `true` | 舊版註冊單裝置防重複開關 |
| `STORAGE_MAX_IMAGE_BYTES` | `10485760` | 單張圖片上傳上限（10 MB） |
| `LEGAL_OPERATOR_NAME` | `圖網 NodeMind` | `/terms` 與 `/privacy` 顯示之服務／營運名稱 |
| `LEGAL_CONTACT_EMAIL` | `""` | `/terms` 與 `/privacy` 聯絡信箱（留空時誠實顯示未設定提示） |
| `LEGAL_EFFECTIVE_DATE` | `2026-12-25` | 條款與隱私權政策生效／更新日期 |
| `LEGAL_GOVERNING_LAW` | `""` | 條款準據法（留空時依部署營運者所在地適用法律） |

---

## 資料庫結構（5 張核心表）

> 為避免 SQL Server *Multiple Cascade Paths* 錯誤，`DiagramNodes.ParentNodeId`（自我關聯）、`DiagramEdges.SourceNodeId`/`TargetNodeId`（雙外鍵）與 `DiagramPermissions.GrantedByUserId` 均設為 `DeleteBehavior.NoAction`，刪除與快照覆寫統一由後端資料庫交易依序處理。

1. **`Users`**：帳號識別（`Username` / `Email` 唯一索引）、Google 綁定（`GoogleSubjectId` 篩選式唯一索引、`GoogleEmail`、`GooglePictureUrl`）、個人資料（`DisplayName`、`Bio`、`AvatarFileName`）、單裝置狀態（`ActiveSessionTokenHash`、`SessionLastSeenAt`）、介面偏好（`PreferredTheme`、`PreferredLanguage`）及選用舊版密碼／裝置雜湊欄位。
2. **`Diagrams`**：所屬擁有者、標題說明、畫布背景色、格線與預設連線樣式、視角狀態、公開分享（`IsPublic`、`ShareToken` 篩選式唯一索引、`AllowPublicDownload`）與樂觀並發版本號（`Revision`）。
3. **`DiagramNodes`**：類型（`node` / `container` / `image` / `sticky`）、形狀、標題與詳細內容、圖片設定、所屬層級本地座標（`PosX`/`PosY`）與尺寸樣式、容器收合／內部預設視角／子數量角標與待辦勾選（`IsChecked`）。
4. **`DiagramEdges`**：起終點節點（允許自環與平行多線，驗證同層級且禁止連至便利貼）、錨點模式與正規化座標、線型／箭頭／虛實線、標籤、自訂控制點（`WaypointsJson`）與標籤位置比例（`LabelPositionT`）。
5. **`DiagramPermissions`**：`(DiagramId, UserId)` 複合唯一索引，紀錄 `viewer` / `editor` 協作角色與授權者。

---

## 快捷鍵與畫布操作速查

| 快捷鍵 / 操作 | 作用說明 |
| :--- | :--- |
| `V` / `N` / `G` / `I` / `S` / `L` / `H` | 切換工具：選取 / 新增節點 / 群組容器 / 圖片節點 / 便利貼 / 連線 / 平移 |
| `Ctrl`（或 `Cmd`）`+ S` | 手動儲存目前圖表 |
| `Ctrl + Z` / `Ctrl + Y`（或 `Ctrl + Shift + Z`） | 復原（Undo）／ 重做（Redo） |
| `Ctrl + C` / `Ctrl + X` / `Ctrl + V` | 複製 / 剪下 / 貼上選取節點 |
| `Delete` / `Backspace` | 刪除目前選取之節點或連線 |
| `Alt + ←` / `Esc` | 返回上一層容器 / 取消工具、關閉彈窗或退出專注層級 |
| `Ctrl + 滾輪` | 以游標為中心縮放畫布（持續放大自動穿透進入容器、持續縮小自動退回父層） |
| `Shift + 滾輪` | 水平左右平移畫布 |
| 拖曳節點或控制點時按住 `Ctrl` | 暫時關閉格線吸附與正交軸線磁吸 |
| 拖曳連線時按住 `Shift` | 鎖定 45° 增量角度 |
| 編輯模式雙擊容器 / 檢視模式雙擊容器 | 編輯模式進入專注編輯；檢視模式先原地展開縮圖、再雙擊進入子層 |

---

## 安全架構、誠實限制與法務文件

- **法務與隱私文件：** 內建獨立免登入頁面 `/terms`（使用條款）與 `/privacy`（隱私權政策，依循 Google API Services User Data Policy 有限使用原則撰寫）。
- **已實作防護：** Google OAuth 2.0 `sub` 唯一綁定與 `email_verified` 檢查、策略 B 單裝置工作階段（每 2 分鐘心跳、閒置逾時自動釋放）、HMAC-SHA256 簽章 `HttpOnly`/`SameSite=Lax` Cookie、全站 Anti-Forgery CSRF、API 速率限制、基本安全回應標頭、圖片 Magic Bytes 驗證與禁止上傳 SVG、圖表圖片權限／引用／路徑邊界控管、舊密碼 Argon2id + Salt + Pepper。
- **誠實已知限制：**
  - 圖表標題、節點文字、詳細內容、便利貼與連線標籤係以一般可讀格式儲存於 SQL Server（未實作端對端加密 E2EE）。
  - 本系統採手動儲存且無內建自動異地備份，重要圖表請定期透過 JSON 匯出留存。
  - 若啟用舊版單裝置註冊防護，瀏覽器無痕模式或手動清除 Cookie / `localStorage` 屬瀏覽器端先天邊界。

---

## 常見問題排解與開發驗證指令

### 常用驗證指令
```powershell
# 1. 建置專案（確認 0 錯誤 0 警告）
dotnet build NodeMind.sln

# 2. 相依套件弱點掃描
dotnet list NodeMind.sln package --vulnerable --include-transitive

# 3. 檢視或套用 EF Core Migration
dotnet ef migrations list --project NodeMind/NodeMind.csproj
dotnet ef database update --project NodeMind/NodeMind.csproj
```

### 常見排解
- **`redirect_uri_mismatch`（Google 登入錯誤）：** 確認 Google Cloud Console 填寫的重新導向 URI 與實際存取網址協議／埠號完全一致（結尾必為 `/signin-google`）；若透過反向代理提供 HTTPS，請確認代理正確轉送 `X-Forwarded-Proto: https`。
- **本機開發 HTTPS 憑證未信任：** 執行 `dotnet dev-certs https --trust`。
- **本機測試卡住單裝置鎖定（手動釋放單一測試帳號，不會刪除圖表）：**
  ```sql
  UPDATE dbo.Users
  SET ActiveSessionTokenHash = NULL, SessionLastSeenAt = NULL
  WHERE Email = 'test@example.com';
  ```
- **本機測試重置舊本地測試帳號（以便重新測試 Google 註冊流程，請僅於開發測試庫執行）：**
  ```sql
  -- 依 NoAction 外鍵順序清除單一測試帳號
  DECLARE @uid UNIQUEIDENTIFIER = (SELECT Id FROM dbo.Users WHERE Email = 'test@example.com');
  DELETE FROM dbo.DiagramPermissions WHERE UserId = @uid OR GrantedByUserId = @uid OR DiagramId IN (SELECT Id FROM dbo.Diagrams WHERE OwnerId = @uid);
  DELETE FROM dbo.DiagramEdges WHERE DiagramId IN (SELECT Id FROM dbo.Diagrams WHERE OwnerId = @uid);
  UPDATE dbo.DiagramNodes SET ParentNodeId = NULL WHERE DiagramId IN (SELECT Id FROM dbo.Diagrams WHERE OwnerId = @uid);
  DELETE FROM dbo.DiagramNodes WHERE DiagramId IN (SELECT Id FROM dbo.Diagrams WHERE OwnerId = @uid);
  DELETE FROM dbo.Diagrams WHERE OwnerId = @uid;
  DELETE FROM dbo.Users WHERE Id = @uid;
  ```

---

## 授權說明

本專案根目錄目前尚未包含 `LICENSE` 授權條款檔案。如需公開發行或商業使用，請先向專案作者確認授權方式或自行補上適當的授權檔案。
