#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOST="${HOST:-0.0.0.0}"
PORT="${PORT:-8000}"
LOG_DIR="${PROJECT_DIR}/logs"
LOG_FILE="${LOG_FILE:-${LOG_DIR}/server.log}"
PID_FILE="${LOG_DIR}/server.pid"
DB_FILE="${DB_FILE:-${PROJECT_DIR}/backend/address.db}"

mkdir -p "${LOG_DIR}"

LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
HEALTH_HOST="${HOST}"
if [[ "${HEALTH_HOST}" == "0.0.0.0" || "${HEALTH_HOST}" == "::" ]]; then
  HEALTH_HOST="127.0.0.1"
fi

print_urls() {
  echo "  監聽位址：${HOST}:${PORT}"
  echo "  本機示範頁：http://127.0.0.1:${PORT}/"
  echo "  本機測試頁：http://127.0.0.1:${PORT}/tests.html"
  if [[ -n "${LAN_IP}" ]]; then
    echo "  同網段示範頁：http://${LAN_IP}:${PORT}/"
    echo "  同網段測試頁：http://${LAN_IP}:${PORT}/tests.html"
  fi
  echo "  資料庫：${DB_FILE}"
  echo "  日誌檔：${LOG_FILE}"
}

if [[ -f "${PID_FILE}" ]]; then
  OLD_PID="$(cat "${PID_FILE}")"
  if kill -0 "${OLD_PID}" 2>/dev/null; then
    echo "服務已在背景執行中（PID: ${OLD_PID}）"
    print_urls
    exit 0
  else
    rm -f "${PID_FILE}"
  fi
fi

# 初始化並確保 SQLite 資料庫已填入臺灣真實三碼郵遞區號
(
  cd "${PROJECT_DIR}"
  python3 -m backend.data >/dev/null
)

if [[ "${1:-}" == "--foreground" || "${1:-}" == "-f" ]]; then
  echo "以前景模式啟動地址選擇器服務"
  print_urls
  echo "$$" > "${PID_FILE}"
  cd "${PROJECT_DIR}"
  exec python3 -m backend.server --host "${HOST}" --port "${PORT}" --db-file "${DB_FILE}" --log-file "${LOG_FILE}"
fi

cd "${PROJECT_DIR}"
nohup python3 -m backend.server \
  --host "${HOST}" \
  --port "${PORT}" \
  --db-file "${DB_FILE}" \
  --log-file "${LOG_FILE}" \
  >/dev/null 2>&1 &

SERVER_PID=$!
echo "${SERVER_PID}" > "${PID_FILE}"

# 等待服務就緒
for _ in $(seq 1 20); do
  if curl -sf "http://${HEALTH_HOST}:${PORT}/api/health" >/dev/null 2>&1; then
    echo "地址選擇器服務啟動成功（PID: ${SERVER_PID}）"
    print_urls
    echo "  即時檢視日誌：tail -f ${LOG_FILE}"
    echo "  停止服務：${PROJECT_DIR}/stop.sh"
    exit 0
  fi
  sleep 0.2
done

echo "服務啟動逾時，請查看日誌：${LOG_FILE}" >&2
exit 1
