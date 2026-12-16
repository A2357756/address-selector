/**
 * 共用地址資料層（AddressStore）
 *
 * 對應三隻後端 API：
 * 1. GET /api/cities
 * 2. GET /api/districts?city=<縣市>
 * 3. GET /api/addresses?zipCode=<三碼郵遞區號>
 *
 * 特性：
 * - 同一網頁應用內共用已取得的資料與進行中的請求（避免重複發送）
 * - 每次操作僅按需查詢對應縣市的行政區或郵遞區號
 * - 連線失敗或回傳格式錯誤不永久快取，允許使用者按「重試」重新請求
 */

export const LOAD_ERROR_MESSAGE = "連線錯誤，請重新載入";
export const ZIP_CODE_REGEX = /^[0-9]{3}$/;

export function isValidZipCode(value) {
  return typeof value === "string" && ZIP_CODE_REGEX.test(value);
}

export function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

export class AddressLoadError extends Error {
  constructor(message = LOAD_ERROR_MESSAGE, cause = null) {
    super(message);
    this.name = "AddressLoadError";
    this.cause = cause;
  }
}

function validateCitiesPayload(payload) {
  if (!payload || payload.error !== null || !payload.data || !Array.isArray(payload.data.cities)) {
    throw new AddressLoadError(LOAD_ERROR_MESSAGE);
  }
  const { cities } = payload.data;
  if (cities.length === 0 || !cities.every(isNonEmptyString)) {
    throw new AddressLoadError(LOAD_ERROR_MESSAGE);
  }
  return [...cities];
}

function validateDistrictsPayload(payload, expectedCity) {
  if (
    !payload ||
    payload.error !== null ||
    !payload.data ||
    payload.data.city !== expectedCity ||
    !Array.isArray(payload.data.districts) ||
    payload.data.districts.length === 0
  ) {
    throw new AddressLoadError(LOAD_ERROR_MESSAGE);
  }

  const normalized = [];
  const seenNames = new Set();
  const seenZips = new Set();
  for (const item of payload.data.districts) {
    if (!item || typeof item !== "object") {
      throw new AddressLoadError(LOAD_ERROR_MESSAGE);
    }
    const name = item.name;
    const zipcode = item.zipcode;
    if (
      !isNonEmptyString(name) ||
      !isValidZipCode(zipcode) ||
      seenNames.has(name) ||
      seenZips.has(zipcode)
    ) {
      throw new AddressLoadError(LOAD_ERROR_MESSAGE);
    }
    seenNames.add(name);
    seenZips.add(zipcode);
    normalized.push({ name, zipcode });
  }
  return normalized;
}

function validateAddressPayload(payload) {
  if (!payload || payload.error !== null || !payload.data || typeof payload.data !== "object") {
    throw new AddressLoadError(LOAD_ERROR_MESSAGE);
  }
  const { zipCode, city, district } = payload.data;
  if (!isValidZipCode(zipCode) || !isNonEmptyString(city) || !isNonEmptyString(district)) {
    throw new AddressLoadError(LOAD_ERROR_MESSAGE);
  }
  return { zipCode, city, district };
}

export class AddressStore {
  /**
   * @param {Object} [options]
   * @param {string} [options.baseUrl=""] API 基底網址
   * @param {typeof fetch} [options.fetcher] 自訂 fetch 實作（供測試或模擬失敗使用）
   * @param {(entry: Object) => void} [options.onRequestLog] 請求紀錄回呼
   */
  constructor(options = {}) {
    this.baseUrl = options.baseUrl ?? "";
    this._fetcher = options.fetcher ?? ((url, init) => window.fetch(url, init));
    this._onRequestLog = typeof options.onRequestLog === "function" ? options.onRequestLog : null;

    this.cities = [];
    this.loadState = {
      status: "idle", // idle | loading | ready | error
      error: null,
    };

    this._citiesPromise = null;
    this._districtsCache = new Map();
    this._districtsPromises = new Map();
    this._addressCache = new Map();
    this._addressPromises = new Map();
    this._listeners = new Set();

    this._stats = {
      totalRequests: 0,
      citiesRequests: 0,
      districtsRequests: 0,
      addressesRequests: 0,
    };
  }

  setFetcher(fetcher) {
    this._fetcher = fetcher;
  }

  getStats() {
    return { ...this._stats };
  }

  getCitiesState() {
    return {
      status: this.loadState.status,
      error: this.loadState.error,
      cities: [...this.cities],
    };
  }

  getCachedDistricts(city) {
    const cached = this._districtsCache.get(city);
    if (!cached) {
      return null;
    }
    return cached.map((item) => ({ ...item }));
  }

  subscribe(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  _notify() {
    const snapshot = this.getCitiesState();
    for (const listener of this._listeners) {
      listener(snapshot);
    }
  }

  async _requestJson(url, statKey) {
    const startedAt = Date.now();
    this._stats.totalRequests += 1;
    this._stats[statKey] += 1;

    try {
      const response = await this._fetcher(`${this.baseUrl}${url}`, {
        method: "GET",
        headers: { Accept: "application/json" },
      });

      let payload = null;
      try {
        payload = await response.json();
      } catch (parseErr) {
        this._logRequest(url, response.status, false, Date.now() - startedAt, "JSON 解析失敗");
        throw new AddressLoadError(LOAD_ERROR_MESSAGE, parseErr);
      }

      this._logRequest(url, response.status, response.ok, Date.now() - startedAt, payload?.error ?? null);
      return { status: response.status, ok: response.ok, payload };
    } catch (err) {
      if (err instanceof AddressLoadError) {
        throw err;
      }
      this._logRequest(url, 0, false, Date.now() - startedAt, err?.message || "網路錯誤");
      throw new AddressLoadError(LOAD_ERROR_MESSAGE, err);
    }
  }

  _logRequest(url, httpStatus, ok, durationMs, detail) {
    if (!this._onRequestLog) {
      return;
    }
    this._onRequestLog({
      time: new Date().toLocaleTimeString("zh-TW", { hour12: false }),
      url,
      httpStatus,
      ok,
      durationMs,
      detail,
    });
  }

  /**
   * API 1：GET /api/cities
   * 成功後共用快取；載入中共用同一 Promise；失敗不快取並可重試。
   */
  async loadCities() {
    if (this.loadState.status === "ready" && this.cities.length > 0) {
      return [...this.cities];
    }
    if (this._citiesPromise) {
      return this._citiesPromise;
    }

    this.loadState = { status: "loading", error: null };
    this._notify();

    const promise = (async () => {
      try {
        const { ok, payload } = await this._requestJson("/api/cities", "citiesRequests");
        if (!ok) {
          throw new AddressLoadError(LOAD_ERROR_MESSAGE);
        }
        const cities = validateCitiesPayload(payload);
        this.cities = cities;
        this.loadState = { status: "ready", error: null };
        this._notify();
        return [...cities];
      } catch (err) {
        const loadErr = err instanceof AddressLoadError ? err : new AddressLoadError(LOAD_ERROR_MESSAGE, err);
        this.cities = [];
        this.loadState = { status: "error", error: LOAD_ERROR_MESSAGE };
        this._notify();
        throw loadErr;
      } finally {
        this._citiesPromise = null;
      }
    })();

    this._citiesPromise = promise;
    return promise;
  }

  /**
   * API 2：GET /api/districts?city=<縣市>
   * 僅於選取該縣市或回填地址時查詢；成功後依縣市快取共用；載入中去重；失敗不快取。
   */
  async getDistricts(city) {
    if (!isNonEmptyString(city)) {
      return [];
    }

    const cached = this.getCachedDistricts(city);
    if (cached) {
      return cached;
    }

    if (this._districtsPromises.has(city)) {
      return this._districtsPromises.get(city);
    }

    const encodedCity = encodeURIComponent(city);
    const promise = (async () => {
      try {
        const { status, ok, payload } = await this._requestJson(
          `/api/districts?city=${encodedCity}`,
          "districtsRequests"
        );
        if (status === 404) {
          return null;
        }
        if (!ok) {
          throw new AddressLoadError(LOAD_ERROR_MESSAGE);
        }
        const districts = validateDistrictsPayload(payload, city);
        this._districtsCache.set(city, districts);
        return this.getCachedDistricts(city);
      } catch (err) {
        throw err instanceof AddressLoadError ? err : new AddressLoadError(LOAD_ERROR_MESSAGE, err);
      } finally {
        this._districtsPromises.delete(city);
      }
    })();

    this._districtsPromises.set(city, promise);
    return promise;
  }

  /**
   * API 3：GET /api/addresses?zipCode=<三碼郵遞區號>
   * 僅於輸入完整三碼半形數字或驗證初始地址時查詢。
   * 回傳：{ found: true, address: { zipCode, city, district } } 或 { found: false, address: null }
   * 連線失敗或格式異常時拋出 AddressLoadError("連線錯誤，請重新載入")。
   */
  async lookupZipCode(zipCode) {
    if (!isValidZipCode(zipCode)) {
      return { found: false, invalidFormat: true, address: null };
    }

    if (this._addressCache.has(zipCode)) {
      return { found: true, address: { ...this._addressCache.get(zipCode) } };
    }

    if (this._addressPromises.has(zipCode)) {
      return this._addressPromises.get(zipCode);
    }

    const encodedZip = encodeURIComponent(zipCode);
    const promise = (async () => {
      try {
        const { status, ok, payload } = await this._requestJson(
          `/api/addresses?zipCode=${encodedZip}`,
          "addressesRequests"
        );

        if (status === 404 && payload && payload.data === null && typeof payload.error === "string") {
          return { found: false, address: null };
        }
        if (status === 400 && payload && payload.data === null && typeof payload.error === "string") {
          return { found: false, invalidFormat: true, address: null };
        }
        if (!ok) {
          throw new AddressLoadError(LOAD_ERROR_MESSAGE);
        }

        const address = validateAddressPayload(payload);
        this._addressCache.set(zipCode, address);
        return { found: true, address: { ...address } };
      } catch (err) {
        throw err instanceof AddressLoadError ? err : new AddressLoadError(LOAD_ERROR_MESSAGE, err);
      } finally {
        this._addressPromises.delete(zipCode);
      }
    })();

    this._addressPromises.set(zipCode, promise);
    return promise;
  }
}
