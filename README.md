# 地址選擇器組件專案

依 [ai.md](../ai.md) 規格與後續確認決策建立的原生 JavaScript 前端組件 + Python 後端服務。

## 專案採用規格重點

- **三隻後端 API（按需查詢）**：
  1. `GET /api/cities`：取得縣市清單
  2. `GET /api/districts?city=<縣市>`：依縣市取得行政區陣列（`districts: [{ "name": "...", "zipcode": "..." }]`）
  3. `GET /api/addresses?zipCode=<三碼郵遞區號>`：依三碼郵遞區號查詢對應地址
- **SQLite 資料庫（臺灣真實使用中三碼郵遞區號）**：
  - 資料庫檔案位於 `backend/address.db`（由 `backend/data.py` 自動初始化並寫入經中華郵政查證的六筆真實三碼郵遞區號：`244` 林口區、`220` 板橋區、`241` 三重區、`105` 松山區、`110` 信義區、`106` 大安區）。
- **第 6 節出錯處理**：
  - 輸入非三碼半形數字（如 `ABC`、`２４４`、超過三碼）：顯示「`請輸入三位數數字`」，**三欄全部清空**。
  - 輸入三碼數字查無對應地址（如 `999`）：顯示「`無此郵遞區號`」，**三欄全部清空**。
  - 資料載入或連線失敗：顯示「`連線錯誤，請重新載入`」，**保留使用者輸入內容**並提供「**重試**」按鈕。
- **同應用共用資料與請求去重**：
  - 同一網頁應用內所有頁面與表單共用一份 `AddressStore`，進行中的相同請求不重複發送，失敗不永久快取；重新整理瀏覽器時重新建立並載入。

## 啟動時使用的服務

本專案僅使用 **Python 3 標準庫**（無需額外安裝第三方套件）：

- **Web / API 服務**：`http.server.ThreadingHTTPServer`（模組：`backend.server`）
  - 預設監聽位址：`0.0.0.0`（允許同區段內其他裝置透過 VM IP 連線使用）
  - 預設監聽埠號：`8000`（可透過環境變數 `HOST`、`PORT` 覆寫）
  - 同時提供 `/api/*` REST API 與 `frontend/` 靜態資源服務
- **資料庫引擎**：Python 內建 `sqlite3`（資料庫檔案：`backend/address.db`）

## 啟動與停止方式

### 背景啟動（預設）

```bash
cd /home/jenny/address-selector
./start.sh
```

啟動後可於同網段任一裝置或本機瀏覽器開啟（假設 VM IP 為 `192.168.2.158`）：

- **同網段示範頁**：`http://192.168.2.158:8000/`（本機：`http://127.0.0.1:8000/`）
- **同網段第 8 項前端自動化測試頁**：`http://192.168.2.158:8000/tests.html`（本機：`http://127.0.0.1:8000/tests.html`）

若要更換 Port（例如 8080）：

```bash
PORT=8080 ./start.sh
```

### 前景啟動（直接在終端機看到輸出）

```bash
./start.sh --foreground
```

### 停止背景服務

```bash
./stop.sh
```

## 查看後台 Log 的位置與方式

後端服務啟動時會將所有啟動訊息與 HTTP 請求紀錄寫入以下檔案：

- **日誌檔案位置**：`/home/jenny/address-selector/logs/server.log`
- **PID 檔案位置**：`/home/jenny/address-selector/logs/server.pid`

常用查看指令：

```bash
# 即時追蹤後台日誌
tail -f /home/jenny/address-selector/logs/server.log

# 查看最近 50 行日誌
tail -n 50 /home/jenny/address-selector/logs/server.log

# 查看完整日誌
cat /home/jenny/address-selector/logs/server.log
```

## 測試方式

### 1. 後端與資料庫自動化測試（命令列）

```bash
cd /home/jenny/address-selector
python3 -m unittest discover -s tests -v
```

### 2. 前端第 8 項自動化測試（瀏覽器）

啟動服務後於瀏覽器開啟 `http://127.0.0.1:8000/tests.html`，頁面會自動執行全部 21 項前端驗收案例與 1 項真實後端整合測試並顯示通過／失敗證據。

## 專案結構

```text
address-selector/
├── README.md
├── start.sh                    # 啟動腳本（背景／前景模式）
├── stop.sh                     # 停止背景服務腳本
├── backend/
│   ├── __init__.py
│   ├── data.py                 # SQLite 資料庫初始化與查詢倉儲（臺灣真實郵遞區號）
│   ├── server.py               # Python ThreadingHTTPServer（3 隻 API + 靜態檔案 + 日誌）
│   └── address.db              # SQLite 資料庫檔案（啟動時自動建立）
├── frontend/
│   ├── index.html              # 示範頁（註冊、修改資料、多表單、SPA 切頁、模擬連線失敗）
│   ├── tests.html              # 第 8 項前端自動化測試執行頁
│   ├── css/styles.css          # 樣式表
│   └── js/
│       ├── address-store.js    # 共用資料層（3 隻 API、快取、請求去重、格式驗證）
│       ├── address-selector.js # 地址選擇器組件
│       ├── demo.js             # 示範頁邏輯
│       └── test-runner.js      # 第 8 項前端測試案例實作
├── tests/
│   └── test_api.py             # 後端 API 與資料庫自動化測試
└── logs/
    └── server.log              # 後端服務日誌檔（啟動後產生）
```

## API 規格摘要

### 1. 取得縣市：`GET /api/cities`

```json
{
  "data": {
    "cities": ["新北市", "臺北市"]
  },
  "error": null
}
```

### 2. 取得行政區與郵遞區號：`GET /api/districts?city=新北市`

```json
{
  "data": {
    "city": "新北市",
    "districts": [
      { "name": "林口區", "zipcode": "244" },
      { "name": "板橋區", "zipcode": "220" },
      { "name": "三重區", "zipcode": "241" }
    ]
  },
  "error": null
}
```

### 3. 郵遞區號查地址：`GET /api/addresses?zipCode=244`

```json
{
  "data": {
    "zipCode": "244",
    "city": "新北市",
    "district": "林口區"
  },
  "error": null
}
```
