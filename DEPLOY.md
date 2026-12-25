# 圖網 NodeMind — Ubuntu Linux Server Docker 部署與備份手冊

本文件適用於自架 **Ubuntu Server（如 24.04 / 26.04 LTS，16GB RAM 多服務共存）** 使用 **Docker + Docker Compose** 正式部署 **圖網 NodeMind**，並搭配 **Cloudflare Tunnel / Nginx** 反向代理與外接硬碟冷備份。

---

## 一、持久化檔案與目錄對照表

所有持久化狀態皆統一集中於主機的 `${NODEMIND_DATA_DIR}`（預設 `./data`，可指向獨立資料磁區如 `/srv/nodemind/data`），容器可隨時重建而不遺失任何資料：

| 資料項目 | 主機路徑（Bind Mount） | 容器內部路徑 | 擁有者 UID:GID | 備份方式 |
| :--- | :--- | :--- | :--- | :--- |
| SQL Server 資料庫檔 | `${NODEMIND_DATA_DIR}/mssql` | `/var/opt/mssql` (`db`) | `10001:0` | **嚴禁熱拷貝 `.mdf`**，須由 `deploy/backup.sh` 產出一致性 `.bak` |
| 圖表圖片與個人頭像 | `${NODEMIND_DATA_DIR}/uploads` | `/data/uploads` (`app`) | `1654:1654` (`app`) | 納入 `deploy/backup.sh` 打包至 `.tar.gz` |
| DataProtection 金鑰環 | `${NODEMIND_DATA_DIR}/dataprotection-keys` | `/data/dataprotection-keys` (`app`) | `1654:1654` (`app`) | 納入 `deploy/backup.sh` 打包（確保 OAuth / CSRF Cookie 重建不斷線） |
| 資料庫備份暫存與歸檔 | `${NODEMIND_DATA_DIR}/backups` | `/backups` (`db`) | `10001:0` | `deploy/backup.sh` 產出 `.tar.gz` + `.sha256` 並可同步至冷備份硬碟 |
| 機密與組態設定 | 專案根目錄 `.env` | Docker 環境變數注入 | `root/部署者` (`chmod 600`) | **不納入 `.tar.gz` 明文包**，須另行加密妥善保存（密碼管理員 / GPG） |

> **從舊版 Named Volume 遷移提示：** 若先前版本使用 Docker Named Volume（`nodemind_mssql_data`、`nodemind_uploads`），請先將舊資料備份匯出或以暫時容器複製至 `./data/mssql` 與 `./data/uploads`，再執行 `./deploy/init-dirs.sh` 修正權限後啟動新版 `docker-compose.yml`。

---

## 二、Ubuntu Server 首次部署步驟

### 1. 取得專案並準備 `.env`
```bash
git clone <你的倉庫網址> nodemind
cd nodemind
cp .env.example .env
chmod 600 .env
```

使用高熵隨機值產生必要金鑰（請寫入 `.env`）：
```bash
# 產生 SECURITY__PASSWORD_PEPPER
openssl rand -base64 36
# 產生 SECURITY__SESSION_SIGNING_KEY
openssl rand -base64 36
```

編輯 `.env` 確認以下必填欄位：
- `MSSQL_SA_PASSWORD`：須至少 8 碼並含大小寫、數字、符號中至少 3 類（否則 SQL Server 無法啟動）。
- `SECURITY__PASSWORD_PEPPER`、`SECURITY__SESSION_SIGNING_KEY`：上述產生的隨機值。
- `AUTHENTICATION__GOOGLE__CLIENTID`、`AUTHENTICATION__GOOGLE__CLIENTSECRET`：Google Cloud Console 憑證。
- `NODEMIND_DATA_DIR`：預設 `./data`（或改成 `/srv/nodemind/data`）。
- `LEGAL__OPERATORNAME`、`LEGAL__CONTACTEMAIL`、`LEGAL__GOVERNINGLAW`：填入實際站台營運資訊（留空時 `/terms`、`/privacy` 會顯示未設定提示）。

### 2. 初始化持久化目錄與非 root 權限
```bash
chmod +x deploy/init-dirs.sh deploy/backup.sh deploy/restore.sh
sudo ./deploy/init-dirs.sh
```

### 3. 建置映像檔並啟動服務
```bash
docker compose up -d --build
```

### 4. 驗證啟動、自動 Migration 與健康檢查
```bash
# 確認兩個容器皆為 healthy
docker compose ps

# 驗證匿名健康檢查端點（預設綁定 127.0.0.1:8080）
curl -fsS http://127.0.0.1:8080/healthz
# 預期輸出：{"status":"ok"}

# 檢查自動 EF Core Migration 與啟動紀錄
docker compose logs --tail=50 app
```

---

## 三、反向代理設定（Cloudflare Tunnel / Nginx）與 Google OAuth

`app` 容器預設綁定 `127.0.0.1:8080`（不直接對公網開放），SQL Server `1433` 預設**完全不綁定主機埠**（僅容器內網互通）。

### 1. Cloudflare Tunnel（`cloudflared`）
在 Zero Trust → Access → Tunnels 新增 Public Hostname：
- **Hostname**：`nodemind.你的網域.com`
- **Service**：`http://127.0.0.1:8080`（若 `cloudflared` 跑在同 Docker 網路內可用 `http://nodemind-app:8080`）
- Cloudflare Tunnel 會自動轉送 `X-Forwarded-Proto: https` 與 `X-Forwarded-For`。

### 2. Nginx 反向代理範本
```nginx
server {
    listen 443 ssl http2;
    server_name nodemind.你的網域.com;

    client_max_body_size 15m; # 支援上限 10 MB 圖片上傳與 5 MB 圖表快照

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $host;
    }
}
```
> 若您希望嚴格限制 ASP.NET Core 僅信任特定反向代理 IP 或 Docker 網段，可在 `.env` 填入：
> ```env
> REVERSEPROXY__KNOWNPROXIES=127.0.0.1,::1
> REVERSEPROXY__KNOWNNETWORKS=172.16.0.0/12
> ```

### 3. Google Cloud Console 設定
在 OAuth 2.0 Web 應用程式憑證的 **Authorized redirect URIs** 補登正式網址：
```text
https://nodemind.你的網域.com/signin-google
```
確認反向代理正確傳遞 `X-Forwarded-Proto: https`，即可避免 Google OAuth 誤產生 `http://` 回呼網址與 `redirect_uri_mismatch`。

---

## 四、整機資料備份與災難還原 SOP

### 重要原則
1. **切勿直接冷拷貝執行中的 `${NODEMIND_DATA_DIR}/mssql/*.mdf`**：活體資料庫檔直接複製可能導致交易不完整而毀損。請一律使用 `deploy/backup.sh` 執行 SQL Server 線上一致性 `BACKUP DATABASE ... WITH CHECKSUM, INIT`（已避開 Express 版不支援的 `WITH COMPRESSION`，改由主機端 `gzip` 壓縮）。
2. **`.env` 必須另行加密備份**：`SECURITY__PASSWORD_PEPPER`、`SECURITY__SESSION_SIGNING_KEY`、`MSSQL_SA_PASSWORD` 與 Google OAuth 金鑰不放入 `.tar.gz`。若遺失 `.env`，將影響舊本地密碼驗證與設定重建。

### 手動執行備份並同步至 2TB 冷備份硬碟
```bash
./deploy/backup.sh --dest /mnt/cold-backup/nodemind --keep 30
```
每次執行會產生：
- `nodemind_backup_YYYYMMDD_HHMMSS.tar.gz`（含 `database.bak`、`uploads/`、`dataprotection-keys/`）
- `nodemind_backup_YYYYMMDD_HHMMSS.tar.gz.sha256`（完整性校驗檔）

### 設定每日排程備份（`crontab -e`）
```cron
# 每日凌晨 03:30 執行一致性備份並同步至外接冷備份硬碟（保留 30 份）
30 3 * * * cd /srv/nodemind && /bin/bash ./deploy/backup.sh --dest /mnt/cold-backup/nodemind --keep 30 >> /var/log/nodemind-backup.log 2>&1
```

### 全新主機 / 災難復原步驟
1. 於新主機 `git clone` 專案並還原先前加密保存的 `.env`（`chmod 600 .env`）。
2. 執行 `sudo ./deploy/init-dirs.sh`。
3. 執行還原腳本（會先校驗 `.sha256`、停用 `app`、還原 SQL Server 資料庫與 `uploads/` + `dataprotection-keys/` 權限，再重新啟動 `app`）：
   ```bash
   sudo ./deploy/restore.sh /mnt/cold-backup/nodemind/nodemind_backup_YYYYMMDD_HHMMSS.tar.gz
   ```
4. 驗證 `curl -fsS http://127.0.0.1:8080/healthz` 並以瀏覽器登入確認圖表、圖片與分享連結正常。

---

## 五、後續版次更新 SOP

```bash
# 1. 更新前務必先執行一次一致性備份
./deploy/backup.sh --dest /mnt/cold-backup/nodemind

# 2. 拉取最新程式碼
git pull --ff-only

# 3. 檢查 .env.example 是否有新增設定鍵，同步補入 .env

# 4. 重新建置映像檔並零停機感重建 app（啟動時自動套用新 Migration）
docker compose up -d --build

# 5. 驗證健康狀態與啟動日誌
docker compose ps
curl -fsS http://127.0.0.1:8080/healthz
docker compose logs --tail=40 app
```
