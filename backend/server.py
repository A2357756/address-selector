"""地址組件後端 HTTP 伺服器。

使用 Python 標準庫 ThreadingHTTPServer 提供：
1. GET /api/cities
2. GET /api/districts?city=<縣市>
3. GET /api/addresses?zipCode=<三碼郵遞區號>
4. 前端靜態檔案服務（示範頁與自動化測試頁）
"""

from __future__ import annotations

import argparse
import json
import logging
import mimetypes
import os
import sys
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from backend.data import AddressRepository, DEFAULT_DB_PATH, is_valid_zip_code

PROJECT_ROOT = Path(__file__).resolve().parent.parent
FRONTEND_DIR = PROJECT_ROOT / "frontend"
DEFAULT_LOG_FILE = PROJECT_ROOT / "logs" / "server.log"


def configure_logging(log_file: Path | None = None) -> logging.Logger:
    """設定後端服務日誌（同時輸出至標準輸出與日誌檔）。"""
    logger = logging.getLogger("address_server")
    logger.setLevel(logging.INFO)
    logger.handlers.clear()

    formatter = logging.Formatter(
        fmt="%(asctime)s [%(levelname)s] %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )

    stream_handler = logging.StreamHandler(sys.stdout)
    stream_handler.setFormatter(formatter)
    logger.addHandler(stream_handler)

    if log_file is not None:
        log_file.parent.mkdir(parents=True, exist_ok=True)
        file_handler = logging.FileHandler(log_file, encoding="utf-8")
        file_handler.setFormatter(formatter)
        logger.addHandler(file_handler)

    return logger


class AddressHTTPServer(ThreadingHTTPServer):
    """持有共用 AddressRepository、前端目錄與 logger 的 HTTP Server。"""

    allow_reuse_address = True

    def __init__(
        self,
        server_address: tuple[str, int],
        repository: AddressRepository | None = None,
        frontend_dir: Path = FRONTEND_DIR,
        logger: logging.Logger | None = None,
    ) -> None:
        self.repository = repository or AddressRepository()
        self.frontend_dir = frontend_dir.resolve()
        self.logger = logger or logging.getLogger("address_server")
        super().__init__(server_address, AddressRequestHandler)


class AddressRequestHandler(BaseHTTPRequestHandler):
    """處理三隻地址 API 與前端靜態檔案請求。"""

    server: AddressHTTPServer  # type: ignore[assignment]

    def log_message(self, format: str, *args: Any) -> None:
        self.server.logger.info("%s - %s", self.address_string(), format % args)

    def _send_json(self, status: HTTPStatus, payload: dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def _send_static_file(self, url_path: str) -> None:
        relative = "index.html" if url_path in ("", "/") else url_path.lstrip("/")
        target = (self.server.frontend_dir / relative).resolve()

        # 防止目錄遍歷攻擊
        try:
            target.relative_to(self.server.frontend_dir)
        except ValueError:
            self._send_json(HTTPStatus.FORBIDDEN, {"data": None, "error": "禁止存取此路徑"})
            return

        if not target.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "File not found")
            return

        content_type, _ = mimetypes.guess_type(str(target))
        if target.suffix == ".js":
            content_type = "application/javascript; charset=utf-8"
        elif target.suffix == ".css":
            content_type = "text/css; charset=utf-8"
        elif target.suffix == ".html":
            content_type = "text/html; charset=utf-8"
        elif content_type is None:
            content_type = "application/octet-stream"

        data = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self) -> None:
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query, keep_blank_values=True)

        if path == "/api/cities":
            self._handle_get_cities()
        elif path == "/api/districts":
            self._handle_get_districts(query)
        elif path == "/api/addresses":
            self._handle_get_addresses(query)
        elif path == "/api/health":
            self._send_json(HTTPStatus.OK, {"data": {"status": "ok"}, "error": None})
        elif path.startswith("/api/"):
            self._send_json(HTTPStatus.NOT_FOUND, {"data": None, "error": "找不到對應的 API 路徑"})
        else:
            self._send_static_file(path)

    def _handle_get_cities(self) -> None:
        cities = self.server.repository.get_cities()
        self._send_json(
            HTTPStatus.OK,
            {
                "data": {"cities": cities},
                "error": None,
            },
        )

    def _handle_get_districts(self, query: dict[str, list[str]]) -> None:
        city_values = query.get("city")
        city = city_values[0].strip() if city_values else ""
        if not city:
            self._send_json(
                HTTPStatus.BAD_REQUEST,
                {"data": None, "error": "缺少縣市參數"},
            )
            return

        districts = self.server.repository.get_districts(city)
        if districts is None:
            self._send_json(
                HTTPStatus.NOT_FOUND,
                {"data": None, "error": "查無此縣市"},
            )
            return

        self._send_json(
            HTTPStatus.OK,
            {
                "data": {
                    "city": city,
                    "districts": districts,
                },
                "error": None,
            },
        )

    def _handle_get_addresses(self, query: dict[str, list[str]]) -> None:
        zip_values = query.get("zipCode")
        zip_code = zip_values[0] if zip_values else ""
        if not is_valid_zip_code(zip_code):
            self._send_json(
                HTTPStatus.BAD_REQUEST,
                {"data": None, "error": "請輸入三位數數字"},
            )
            return

        address = self.server.repository.get_address_by_zip_code(zip_code)
        if address is None:
            self._send_json(
                HTTPStatus.NOT_FOUND,
                {"data": None, "error": "無此郵遞區號"},
            )
            return

        self._send_json(
            HTTPStatus.OK,
            {
                "data": address,
                "error": None,
            },
        )


def create_server(
    host: str = "0.0.0.0",
    port: int = 8000,
    repository: AddressRepository | None = None,
    db_path: Path | str = DEFAULT_DB_PATH,
    log_file: Path | None = None,
) -> AddressHTTPServer:
    """建立已設定好的 AddressHTTPServer 實例。"""
    logger = configure_logging(log_file)
    repo = repository or AddressRepository(db_path=db_path)
    return AddressHTTPServer(
        (host, port),
        repository=repo,
        frontend_dir=FRONTEND_DIR,
        logger=logger,
    )


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="地址選擇器後端服務")
    parser.add_argument("--host", default=os.environ.get("HOST", "0.0.0.0"), help="監聽主機位址（預設 0.0.0.0 供同網段存取）")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8000")), help="監聽埠號")
    parser.add_argument(
        "--db-file",
        default=os.environ.get("DB_FILE", str(DEFAULT_DB_PATH)),
        help="SQLite 資料庫檔案路徑",
    )
    parser.add_argument(
        "--log-file",
        default=os.environ.get("LOG_FILE", str(DEFAULT_LOG_FILE)),
        help="後台日誌檔案路徑（設為空字串則不寫入檔案）",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    args = parse_args(argv)
    log_path = Path(args.log_file) if args.log_file else None
    server = create_server(host=args.host, port=args.port, db_path=args.db_file, log_file=log_path)
    server.logger.info(
        "地址選擇器服務已啟動：http://%s:%d（資料庫：%s，前端示範頁：/，測試頁：/tests.html）",
        args.host,
        args.port,
        server.repository.db_path,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.logger.info("收到中斷訊號，正在停止服務...")
    finally:
        server.server_close()
        server.logger.info("服務已關閉")


if __name__ == "__main__":
    main()
