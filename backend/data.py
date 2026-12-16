"""地址 SQLite 資料庫與查詢邏輯。

使用 Python 內建 sqlite3 建立持久化資料庫（預設 backend/address.db），
並填入經中華郵政查證之臺灣真實使用中的三碼郵遞區號（對應題目六筆行政區）。
"""

from __future__ import annotations

import re
import sqlite3
from pathlib import Path
from typing import Any

ZIP_CODE_PATTERN = re.compile(r"^[0-9]{3}$")
DEFAULT_DB_PATH = Path(__file__).resolve().parent / "address.db"

# 經中華郵政三碼郵遞區號查證之臺灣真實使用號碼（對應題目六筆教學資料）
REAL_TW_SAMPLE_RECORDS: tuple[dict[str, str], ...] = (
    {"zipCode": "244", "city": "新北市", "district": "林口區"},
    {"zipCode": "220", "city": "新北市", "district": "板橋區"},
    {"zipCode": "241", "city": "新北市", "district": "三重區"},
    {"zipCode": "105", "city": "臺北市", "district": "松山區"},
    {"zipCode": "110", "city": "臺北市", "district": "信義區"},
    {"zipCode": "106", "city": "臺北市", "district": "大安區"},
)

# 保留別名供既有引用相容
SAMPLE_RECORDS = REAL_TW_SAMPLE_RECORDS


def is_valid_zip_code(zip_code: Any) -> bool:
    """檢查郵遞區號是否為三個半形數字字串。"""
    return isinstance(zip_code, str) and bool(ZIP_CODE_PATTERN.fullmatch(zip_code))


def validate_records(records: Any) -> list[dict[str, str]]:
    """驗證地址清單格式與唯一性，回傳正規化後的清單副本。"""
    if not isinstance(records, (list, tuple)) or len(records) == 0:
        raise ValueError("地址資料不可為空且必須為陣列")

    seen_zips: set[str] = set()
    seen_pairs: set[tuple[str, str]] = set()
    validated: list[dict[str, str]] = []

    for item in records:
        if not isinstance(item, dict):
            raise ValueError("每筆地址資料必須為物件")

        zip_code = item.get("zipCode")
        city = item.get("city")
        district = item.get("district")

        if not is_valid_zip_code(zip_code):
            raise ValueError(f"無效的郵遞區號格式：{zip_code!r}")
        if not isinstance(city, str) or not city.strip():
            raise ValueError(f"無效的縣市名稱：{city!r}")
        if not isinstance(district, str) or not district.strip():
            raise ValueError(f"無效的行政區名稱：{district!r}")

        if zip_code in seen_zips:
            raise ValueError(f"重複的郵遞區號：{zip_code}")
        pair = (city, district)
        if pair in seen_pairs:
            raise ValueError(f"重複的縣市與行政區組合：{pair}")

        seen_zips.add(zip_code)
        seen_pairs.add(pair)
        validated.append(
            {
                "zipCode": zip_code,
                "city": city,
                "district": district,
            }
        )

    return validated


def init_database(
    db_path: Path | str = DEFAULT_DB_PATH,
    records: tuple[dict[str, str], ...] | list[dict[str, str]] = REAL_TW_SAMPLE_RECORDS,
    reset: bool = False,
) -> Path:
    """初始化 SQLite 資料庫結構並寫入臺灣真實三碼郵遞區號資料。"""
    validated = validate_records(records)
    path = Path(db_path)
    path.parent.mkdir(parents=True, exist_ok=True)

    with sqlite3.connect(path) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS addresses (
                zip_code TEXT PRIMARY KEY,
                city TEXT NOT NULL,
                district TEXT NOT NULL,
                sort_order INTEGER NOT NULL,
                UNIQUE(city, district)
            )
            """
        )
        if reset:
            conn.execute("DELETE FROM addresses")

        count = conn.execute("SELECT COUNT(*) FROM addresses").fetchone()[0]
        if count == 0:
            conn.executemany(
                """
                INSERT INTO addresses (zip_code, city, district, sort_order)
                VALUES (?, ?, ?, ?)
                """,
                [
                    (item["zipCode"], item["city"], item["district"], idx)
                    for idx, item in enumerate(validated, start=1)
                ],
            )
        conn.commit()

    return path


class AddressRepository:
    """基於 SQLite 的地址查詢倉儲，封裝三隻 API 所需的查詢方法。"""

    def __init__(
        self,
        db_path: Path | str = DEFAULT_DB_PATH,
        records: tuple[dict[str, str], ...] | list[dict[str, str]] = REAL_TW_SAMPLE_RECORDS,
        reset: bool = False,
    ) -> None:
        self.db_path = init_database(db_path=db_path, records=records, reset=reset)

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def get_all_records(self) -> list[dict[str, str]]:
        """回傳資料庫中所有地址紀錄（依 sort_order 排序）。"""
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT zip_code, city, district FROM addresses ORDER BY sort_order ASC"
            ).fetchall()
        return [
            {"zipCode": row["zip_code"], "city": row["city"], "district": row["district"]}
            for row in rows
        ]

    def get_cities(self) -> list[str]:
        """回傳所有不重複的縣市清單（保留原始順序）。"""
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT city
                FROM addresses
                GROUP BY city
                ORDER BY MIN(sort_order) ASC
                """
            ).fetchall()
        return [row["city"] for row in rows]

    def get_districts(self, city: str) -> list[dict[str, str]] | None:
        """依縣市回傳行政區與郵遞區號陣列；查無縣市時回傳 None。"""
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT district, zip_code
                FROM addresses
                WHERE city = ?
                ORDER BY sort_order ASC
                """,
                (city,),
            ).fetchall()
        if not rows:
            return None
        return [{"name": row["district"], "zipcode": row["zip_code"]} for row in rows]

    def get_address_by_zip_code(self, zip_code: str) -> dict[str, str] | None:
        """依三碼郵遞區號查詢完整地址；查無資料時回傳 None。"""
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT zip_code, city, district
                FROM addresses
                WHERE zip_code = ?
                """,
                (zip_code,),
            ).fetchone()
        if row is None:
            return None
        return {
            "zipCode": row["zip_code"],
            "city": row["city"],
            "district": row["district"],
        }


if __name__ == "__main__":
    db = init_database(reset=True)
    repo = AddressRepository(db_path=db)
    print(f"已初始化 SQLite 資料庫：{db}")
    for rec in repo.get_all_records():
        print(f"  {rec['zipCode']} {rec['city']} {rec['district']}")
