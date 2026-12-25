#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# 圖網 NodeMind — 災難復原 / 備份還原腳本
# 還原 deploy/backup.sh 產出的 .tar.gz（含 database.bak、uploads/、dataprotection-keys/）
#
# 用法：
#   sudo ./deploy/restore.sh ./data/backups/nodemind_backup_YYYYMMDD_HHMMSS.tar.gz [--yes]
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${PROJECT_DIR}/.env"

ARCHIVE_PATH="${1:-}"
AUTO_YES="${2:-}"

if [[ -z "${ARCHIVE_PATH}" || "${ARCHIVE_PATH}" == "-h" || "${ARCHIVE_PATH}" == "--help" ]]; then
    echo "Usage: sudo $0 <path/to/nodemind_backup_YYYYMMDD_HHMMSS.tar.gz> [--yes]"
    exit 1
fi

if [[ ! -f "${ARCHIVE_PATH}" ]]; then
    echo "[ERROR] Backup archive not found: ${ARCHIVE_PATH}" >&2
    exit 1
fi

if [[ ! -f "${ENV_FILE}" ]]; then
    echo "[ERROR] Missing ${ENV_FILE}. Restore your encrypted .env first before running restore." >&2
    exit 1
fi

set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

: "${MSSQL_SA_PASSWORD:?MSSQL_SA_PASSWORD must be set in .env}"
DB_NAME="${MSSQL_DB_NAME:-NodeMindDb}"

RAW_DATA_DIR="${NODEMIND_DATA_DIR:-./data}"
if [[ "${RAW_DATA_DIR}" = /* ]]; then
    DATA_DIR="${RAW_DATA_DIR}"
else
    DATA_DIR="${PROJECT_DIR}/${RAW_DATA_DIR#./}"
fi

# 1. Verify SHA-256 checksum if sibling .sha256 exists
if [[ -f "${ARCHIVE_PATH}.sha256" ]]; then
    echo "[1/6] Verifying SHA-256 checksum..."
    (cd "$(dirname "${ARCHIVE_PATH}")" && sha256sum -c "$(basename "${ARCHIVE_PATH}.sha256")")
else
    echo "[1/6] No sibling .sha256 file found; skipping checksum verification."
fi

if [[ "${AUTO_YES}" != "--yes" ]]; then
    echo ""
    echo "[WARNING] This will OVERWRITE database [${DB_NAME}], uploads/, and dataprotection-keys/ under ${DATA_DIR}!"
    read -r -p "Type RESTORE to continue: " CONFIRM
    if [[ "${CONFIRM}" != "RESTORE" ]]; then
        echo "Aborted."
        exit 1
    fi
fi

TMP_DIR="$(mktemp -d)"
RESTORE_BAK_NAME="restore_$(date -u +%Y%m%d_%H%M%S).bak"
cleanup() {
    rm -rf "${TMP_DIR}"
    rm -f "${DATA_DIR}/backups/${RESTORE_BAK_NAME}"
}
trap cleanup EXIT

cd "${PROJECT_DIR}"

echo "[2/6] Extracting archive to temporary staging directory..."
tar -xzf "${ARCHIVE_PATH}" -C "${TMP_DIR}"
if [[ ! -f "${TMP_DIR}/database.bak" ]]; then
    echo "[ERROR] Archive does not contain database.bak." >&2
    exit 1
fi

echo "[3/6] Stopping app container and ensuring db container is running..."
docker compose stop app || true
docker compose up -d db

echo "      Waiting for SQL Server health check..."
for _ in $(seq 1 30); do
    if docker compose exec -T db /opt/mssql-tools18/bin/sqlcmd \
        -S localhost -U sa -P "${MSSQL_SA_PASSWORD}" -C -Q "SELECT 1" >/dev/null 2>&1; then
        break
    fi
    sleep 2
done

echo "[4/6] Restoring SQL Server database [${DB_NAME}]..."
mkdir -p "${DATA_DIR}/backups"
cp "${TMP_DIR}/database.bak" "${DATA_DIR}/backups/${RESTORE_BAK_NAME}"
chown 10001:0 "${DATA_DIR}/backups/${RESTORE_BAK_NAME}"

docker compose exec -T db /opt/mssql-tools18/bin/sqlcmd \
    -S localhost -U sa -P "${MSSQL_SA_PASSWORD}" -C -b \
    -Q "IF DB_ID(N'${DB_NAME}') IS NOT NULL BEGIN ALTER DATABASE [${DB_NAME}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; END; RESTORE DATABASE [${DB_NAME}] FROM DISK = N'/backups/${RESTORE_BAK_NAME}' WITH REPLACE, CHECKSUM, STATS = 25; ALTER DATABASE [${DB_NAME}] SET MULTI_USER;"

echo "[5/6] Restoring uploads/ and dataprotection-keys/ with UID 1654:1654..."
rm -rf "${DATA_DIR}/uploads" "${DATA_DIR}/dataprotection-keys"
mkdir -p "${DATA_DIR}/uploads" "${DATA_DIR}/dataprotection-keys"
if [[ -d "${TMP_DIR}/uploads" ]]; then
    cp -a "${TMP_DIR}/uploads/." "${DATA_DIR}/uploads/"
fi
if [[ -d "${TMP_DIR}/dataprotection-keys" ]]; then
    cp -a "${TMP_DIR}/dataprotection-keys/." "${DATA_DIR}/dataprotection-keys/"
fi
chown -R 1654:1654 "${DATA_DIR}/uploads" "${DATA_DIR}/dataprotection-keys"
chmod 775 "${DATA_DIR}/uploads"
chmod 750 "${DATA_DIR}/dataprotection-keys"

echo "[6/6] Starting app container and verifying /healthz..."
docker compose up -d app
sleep 4
docker compose ps
echo "[OK] Restore completed. Verify with: curl -fsS http://${NODEMIND_BIND_ADDR:-127.0.0.1}:${NODEMIND_PORT:-8080}/healthz"
