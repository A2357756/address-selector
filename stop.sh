#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PID_FILE="${PROJECT_DIR}/logs/server.pid"

if [[ ! -f "${PID_FILE}" ]]; then
  echo "找不到 PID 檔案（${PID_FILE}），服務可能尚未啟動。"
  exit 0
fi

PID="$(cat "${PID_FILE}")"
if kill -0 "${PID}" 2>/dev/null; then
  kill "${PID}"
  rm -f "${PID_FILE}"
  echo "已停止地址選擇器服務（PID: ${PID}）。"
else
  rm -f "${PID_FILE}"
  echo "程序 ${PID} 已不存在，已清理 PID 檔案。"
fi
