#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# 圖網 NodeMind — Linux 主機持久化目錄初始化腳本
# 建立統一資料目錄並套用正確容器非 root UID 權限（mssql=10001, dotnet app=1654）
# 用法：sudo ./deploy/init-dirs.sh
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${PROJECT_DIR}/.env"

if [[ -f "${ENV_FILE}" ]]; then
    set -a
    # shellcheck disable=SC1090
    source "${ENV_FILE}"
    set +a
    chmod 600 "${ENV_FILE}"
    echo "[OK] Secured ${ENV_FILE} permissions (chmod 600)."
else
    echo "[WARN] ${ENV_FILE} not found. Using default NODEMIND_DATA_DIR=./data."
    echo "       Run 'cp .env.example .env && chmod 600 .env' before starting containers."
fi

RAW_DATA_DIR="${NODEMIND_DATA_DIR:-./data}"
if [[ "${RAW_DATA_DIR}" = /* ]]; then
    DATA_DIR="${RAW_DATA_DIR}"
else
    DATA_DIR="${PROJECT_DIR}/${RAW_DATA_DIR#./}"
fi

echo "[INFO] Initializing persistent directories under: ${DATA_DIR}"

mkdir -p \
    "${DATA_DIR}/mssql" \
    "${DATA_DIR}/uploads" \
    "${DATA_DIR}/dataprotection-keys" \
    "${DATA_DIR}/backups"

# SQL Server 2022 Linux 容器以非 root UID 10001 (GID 0) 運行
chown -R 10001:0 "${DATA_DIR}/mssql" "${DATA_DIR}/backups"
chmod 770 "${DATA_DIR}/mssql"
chmod 775 "${DATA_DIR}/backups"

# .NET 8 aspnet 容器內建非 root 'app' 使用者（UID 1654, GID 1654）
chown -R 1654:1654 "${DATA_DIR}/uploads" "${DATA_DIR}/dataprotection-keys"
chmod 775 "${DATA_DIR}/uploads"
chmod 750 "${DATA_DIR}/dataprotection-keys"

echo "[OK] Directory layout & ownership initialized:"
ls -ld "${DATA_DIR}/mssql" "${DATA_DIR}/uploads" "${DATA_DIR}/dataprotection-keys" "${DATA_DIR}/backups"
