"""後端三隻 API、SQLite 資料庫與靜態資源自動化測試。"""

from __future__ import annotations

import json
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import urlopen

from backend.data import AddressRepository, REAL_TW_SAMPLE_RECORDS, init_database, validate_records
from backend.server import create_server


class AddressDatabaseTests(unittest.TestCase):
    """驗證 SQLite 資料庫結構、真實郵遞區號資料與驗證規則。"""

    def test_init_database_seeds_real_tw_postal_codes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "test_address.db"
            init_database(db_path=db_path, reset=True)

            with sqlite3.connect(db_path) as conn:
                rows = conn.execute(
                    "SELECT zip_code, city, district FROM addresses ORDER BY sort_order ASC"
                ).fetchall()

            expected = [
                ("244", "新北市", "林口區"),
                ("220", "新北市", "板橋區"),
                ("241", "新北市", "三重區"),
                ("105", "臺北市", "松山區"),
                ("110", "臺北市", "信義區"),
                ("106", "臺北市", "大安區"),
            ]
            self.assertEqual(rows, expected)

    def test_validate_records_rejects_invalid_and_duplicate_data(self) -> None:
        with self.assertRaises(ValueError):
            validate_records([])
        with self.assertRaises(ValueError):
            validate_records([{"zipCode": "24", "city": "新北市", "district": "林口區"}])
        with self.assertRaises(ValueError):
            validate_records([{"zipCode": "２４４", "city": "新北市", "district": "林口區"}])
        with self.assertRaises(ValueError):
            validate_records(
                [
                    {"zipCode": "244", "city": "新北市", "district": "林口區"},
                    {"zipCode": "244", "city": "新北市", "district": "板橋區"},
                ]
            )
        with self.assertRaises(ValueError):
            validate_records(
                [
                    {"zipCode": "244", "city": "新北市", "district": "林口區"},
                    {"zipCode": "220", "city": "新北市", "district": "林口區"},
                ]
            )


class AddressApiServerTests(unittest.TestCase):
    """驗證三隻後端 API 契約與前端靜態資源服務。"""

    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp_dir = tempfile.TemporaryDirectory()
        db_path = Path(cls._tmp_dir.name) / "api_test.db"
        repo = AddressRepository(db_path=db_path, records=REAL_TW_SAMPLE_RECORDS, reset=True)
        cls.server = create_server(host="127.0.0.1", port=0, repository=repo, log_file=None)
        cls.port = cls.server.server_address[1]
        cls.base_url = f"http://127.0.0.1:{cls.port}"
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=2)
        cls._tmp_dir.cleanup()

    def _get_json(self, path: str) -> tuple[int, dict]:
        url = f"{self.base_url}{path}"
        try:
            with urlopen(url, timeout=5) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except HTTPError as err:
            try:
                return err.code, json.loads(err.read().decode("utf-8"))
            finally:
                err.close()

    def test_api1_get_cities(self) -> None:
        status, body = self._get_json("/api/cities")
        self.assertEqual(status, 200)
        self.assertEqual(
            body,
            {
                "data": {"cities": ["新北市", "臺北市"]},
                "error": None,
            },
        )

    def test_api2_get_districts_new_taipei_array_format(self) -> None:
        status, body = self._get_json(f"/api/districts?city={quote('新北市')}")
        self.assertEqual(status, 200)
        self.assertEqual(
            body,
            {
                "data": {
                    "city": "新北市",
                    "districts": [
                        {"name": "林口區", "zipcode": "244"},
                        {"name": "板橋區", "zipcode": "220"},
                        {"name": "三重區", "zipcode": "241"},
                    ],
                },
                "error": None,
            },
        )

    def test_api2_get_districts_taipei_array_format(self) -> None:
        status, body = self._get_json(f"/api/districts?city={quote('臺北市')}")
        self.assertEqual(status, 200)
        self.assertEqual(
            body,
            {
                "data": {
                    "city": "臺北市",
                    "districts": [
                        {"name": "松山區", "zipcode": "105"},
                        {"name": "信義區", "zipcode": "110"},
                        {"name": "大安區", "zipcode": "106"},
                    ],
                },
                "error": None,
            },
        )

    def test_api2_get_districts_errors(self) -> None:
        status_missing, body_missing = self._get_json("/api/districts")
        self.assertEqual(status_missing, 400)
        self.assertEqual(body_missing["data"], None)
        self.assertIsNotNone(body_missing["error"])

        status_unknown, body_unknown = self._get_json(f"/api/districts?city={quote('不存在市')}")
        self.assertEqual(status_unknown, 404)
        self.assertEqual(body_unknown["data"], None)
        self.assertEqual(body_unknown["error"], "查無此縣市")

    def test_api3_get_addresses_valid_all_six_records(self) -> None:
        for record in REAL_TW_SAMPLE_RECORDS:
            status, body = self._get_json(f"/api/addresses?zipCode={record['zipCode']}")
            self.assertEqual(status, 200)
            self.assertEqual(
                body,
                {
                    "data": record,
                    "error": None,
                },
            )

    def test_api3_get_addresses_invalid_format_and_not_found(self) -> None:
        for bad_zip in ("", "24", "ABC", "1234", quote("２４４")):
            status, body = self._get_json(f"/api/addresses?zipCode={bad_zip}")
            self.assertEqual(status, 400, f"zipCode={bad_zip}")
            self.assertEqual(body, {"data": None, "error": "請輸入三位數數字"})

        status, body = self._get_json("/api/addresses?zipCode=999")
        self.assertEqual(status, 404)
        self.assertEqual(body, {"data": None, "error": "無此郵遞區號"})

    def test_static_frontend_assets_served(self) -> None:
        for path in (
            "/",
            "/tests.html",
            "/css/styles.css",
            "/js/address-store.js",
            "/js/address-selector.js",
            "/js/demo.js",
            "/js/test-runner.js",
        ):
            with urlopen(f"{self.base_url}{path}", timeout=5) as resp:
                self.assertEqual(resp.status, 200, f"static path {path}")
                self.assertGreater(len(resp.read()), 0)

    def test_unknown_api_returns_404_json(self) -> None:
        status, body = self._get_json("/api/unknown")
        self.assertEqual(status, 404)
        self.assertEqual(body["data"], None)


if __name__ == "__main__":
    unittest.main()
