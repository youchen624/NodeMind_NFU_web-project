#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# 圖網 NodeMind — 一致性線上備份腳本（適用 SQL Server Express + 檔案集中打包）
# 注意：SQL Server Express 不支援 BACKUP DATABASE ... WITH COMPRESSION，
#       本腳本先執行 WITH CHECKSUM, INIT 產出一致性 .bak 並驗證，
#       再於主機端連同 uploads/ 與 dataprotection-keys/ 以 gzip 壓縮打包並輸出 .sha256。
#
# 用法：
#   ./deploy/backup.sh
#   ./deploy/backup.sh --dest /mnt/cold-backup/nodemind --keep 30
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${PROJECT_DIR}/.env"

DEST_DIR=""
KEEP_OVERRIDE=""

while [[ $# -gt 0 ]]; do
    case "$1" in
        --dest)
            DEST_DIR="${2:-}"
            shift 2
            ;;
        --keep)
            KEEP_OVERRIDE="${2:-}"
            shift 2
            ;;
        -h|--help)
            echo "Usage: $0 [--dest /mnt/cold-backup/nodemind] [--keep 14]"
            exit 0
            ;;
        *)
            echo "[ERROR] Unknown argument: $1" >&2
            exit 1
            ;;
    esac
done

if [[ ! -f "${ENV_FILE}" ]]; then
    echo "[ERROR] Missing ${ENV_FILE}. Cannot read MSSQL_SA_PASSWORD / NODEMIND_DATA_DIR." >&2
    exit 1
fi

set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

: "${MSSQL_SA_PASSWORD:?MSSQL_SA_PASSWORD must be set in .env}"
DB_NAME="${MSSQL_DB_NAME:-NodeMindDb}"
KEEP_COUNT="${KEEP_OVERRIDE:-${BACKUP_KEEP_COUNT:-14}}"

RAW_DATA_DIR="${NODEMIND_DATA_DIR:-./data}"
if [[ "${RAW_DATA_DIR}" = /* ]]; then
    DATA_DIR="${RAW_DATA_DIR}"
else
    DATA_DIR="${PROJECT_DIR}/${RAW_DATA_DIR#./}"
fi

BACKUP_DIR="${DATA_DIR}/backups"
mkdir -p "${BACKUP_DIR}"

TIMESTAMP="$(date -u +%Y%m%d_%H%M%S)"
BAK_FILE="nodemind_${TIMESTAMP}.bak"
ARCHIVE_NAME="nodemind_backup_${TIMESTAMP}.tar.gz"
ARCHIVE_PATH="${BACKUP_DIR}/${ARCHIVE_NAME}"
SHA_PATH="${ARCHIVE_PATH}.sha256"

TMP_STAGE="$(mktemp -d)"
cleanup() {
    rm -rf "${TMP_STAGE}"
    rm -f "${BACKUP_DIR}/${BAK_FILE}"
}
trap cleanup EXIT

cd "${PROJECT_DIR}"

echo "[1/4] Running consistent SQL Server backup (${DB_NAME}) without WITH COMPRESSION (Express-safe)..."
docker compose exec -T db /opt/mssql-tools18/bin/sqlcmd \
    -S localhost -U sa -P "${MSSQL_SA_PASSWORD}" -C -b \
    -Q "BACKUP DATABASE [${DB_NAME}] TO DISK = N'/backups/${BAK_FILE}' WITH CHECKSUM, INIT, STATS = 25;"

echo "[2/4] Verifying backup integrity (RESTORE VERIFYONLY WITH CHECKSUM)..."
docker compose exec -T db /opt/mssql-tools18/bin/sqlcmd \
    -S localhost -U sa -P "${MSSQL_SA_PASSWORD}" -C -b \
    -Q "RESTORE VERIFYONLY FROM DISK = N'/backups/${BAK_FILE}' WITH CHECKSUM;"

echo "[3/4] Packing database .bak + uploads + dataprotection-keys with gzip compression..."
cp "${BACKUP_DIR}/${BAK_FILE}" "${TMP_STAGE}/database.bak"
tar -czf "${ARCHIVE_PATH}" \
    -C "${TMP_STAGE}" database.bak \
    -C "${DATA_DIR}" uploads dataprotection-keys

(cd "${BACKUP_DIR}" && sha256sum "${ARCHIVE_NAME}" > "${SHA_PATH}")
chmod 640 "${ARCHIVE_PATH}" "${SHA_PATH}"

echo "[OK] Local archive created: ${ARCHIVE_PATH}"
cat "${SHA_PATH}"

if [[ -n "${DEST_DIR}" ]]; then
    echo "[4/4] Syncing backup archive + checksum to cold storage: ${DEST_DIR}"
    mkdir -p "${DEST_DIR}"
    cp -p "${ARCHIVE_PATH}" "${SHA_PATH}" "${DEST_DIR}/"
    # Rotate cold storage archives
    mapfile -t DEST_OLD < <(ls -1t "${DEST_DIR}"/nodemind_backup_*.tar.gz 2>/dev/null | tail -n +"$((KEEP_COUNT + 1))" || true)
    for f in "${DEST_OLD[@]}"; do
        rm -f "${f}" "${f}.sha256"
    done
else
    echo "[4/4] No --dest specified; backup kept in ${BACKUP_DIR}."
fi

# Rotate local backup archives
mapfile -t LOCAL_OLD < <(ls -1t "${BACKUP_DIR}"/nodemind_backup_*.tar.gz 2>/dev/null | tail -n +"$((KEEP_COUNT + 1))" || true)
for f in "${LOCAL_OLD[@]}"; do
    rm -f "${f}" "${f}.sha256"
done

echo ""
echo "[REMINDER] For security, .env (containing SECURITY__PASSWORD_PEPPER, SECURITY__SESSION_SIGNING_KEY,"
echo "           MSSQL_SA_PASSWORD, and Google OAuth secrets) is NOT included in the tar.gz archive."
echo "           Back up .env separately using an encrypted store/archive for disaster recovery."
