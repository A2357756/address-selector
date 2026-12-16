/**
 * 地址選擇器組件（AddressSelector）
 *
 * 職責：
 * - 處理郵遞區號、縣市、行政區三欄連動
 * - 顯示輸入驗證提示與載入錯誤提示（含重試按鈕）
 * - 發送 change 事件（整組 { zipCode, city, district }）與 retry 事件（無 payload）
 * - 不修改父頁面傳入的 value 物件，不直接送出整份表單
 *
 * 規格依據：
 * - 第 2 節 3 隻 API + 第 7 節按需查詢與共用資料層
 * - 第 6 節出錯情境（格式錯誤／查無郵遞區號時三欄清空；載入失敗保留輸入並提供重試）
 */

import { AddressLoadError, LOAD_ERROR_MESSAGE, isValidZipCode } from "./address-store.js";

export const MESSAGES = {
  INVALID_FORMAT: "請輸入三位數數字",
  ZIP_NOT_FOUND: "無此郵遞區號",
  LOAD_FAILED: LOAD_ERROR_MESSAGE, // "連線錯誤，請重新載入"
  INVALID_INITIAL: "初始地址無效",
  INVALID_DISTRICT: "請重新選擇行政區",
};

const PARTIAL_ZIP_REGEX = /^[0-9]{1,2}$/;

let instanceCounter = 0;

function normalizeAddress(value) {
  return {
    zipCode: typeof value?.zipCode === "string" ? value.zipCode : "",
    city: typeof value?.city === "string" ? value.city : "",
    district: typeof value?.district === "string" ? value.district : "",
  };
}

function isSameAddress(a, b) {
  return a.zipCode === b.zipCode && a.city === b.city && a.district === b.district;
}

function isAllEmpty(value) {
  return value.zipCode === "" && value.city === "" && value.district === "";
}

export class AddressSelector {
  /**
   * @param {Object} options
   * @param {HTMLElement} options.container 掛載容器
   * @param {import("./address-store.js").AddressStore} options.store 共用地址資料層
   * @param {{ zipCode: string, city: string, district: string }} [options.value] 初始地址值
   * @param {boolean} [options.disabled=false]
   * @param {boolean} [options.readonly=false]
   * @param {boolean} [options.required=false]
   * @param {string} [options.idPrefix]
   * @param {(value: { zipCode: string, city: string, district: string }) => void} [options.onChange]
   * @param {() => void} [options.onRetry]
   */
  constructor(options) {
    if (!options || !options.container) {
      throw new Error("AddressSelector 需要提供 container");
    }
    if (!options.store) {
      throw new Error("AddressSelector 需要提供共用 store");
    }

    instanceCounter += 1;
    this._idPrefix = options.idPrefix || `addr-selector-${instanceCounter}`;
    this._container = options.container;
    this._store = options.store;

    this._disabled = Boolean(options.disabled);
    this._readonly = Boolean(options.readonly);
    this._required = Boolean(options.required);

    // 獨立保存目前值（絕不直接修改父頁面傳入的物件）
    this._value = normalizeAddress(options.value);
    this._lastEmittedValue = { ...this._value };

    // 組件本地狀態
    this._cities = [];
    this._districts = []; // [{ name: string, zipcode: string }]
    this._citiesStatus = "idle"; // idle | loading | ready | error
    this._citiesError = null;
    this._busy = false; // 行政區或郵遞區號查詢中
    this._inputError = null;
    this._operationError = null;
    this._pendingRetry = null;
    this._opSeq = 0;
    this._initialValidationDone = false;
    this._hasPendingInitialValidation = !isAllEmpty(this._value);

    // 事件監聽器
    this._eventListeners = {
      change: new Set(),
      retry: new Set(),
    };
    if (typeof options.onChange === "function") {
      this._eventListeners.change.add(options.onChange);
    }
    if (typeof options.onRetry === "function") {
      this._eventListeners.retry.add(options.onRetry);
    }

    this._renderSkeleton();
    this._bindEvents();

    // 訂閱共用 store 的縣市載入狀態
    this._unsubscribeStore = this._store.subscribe((snapshot) => {
      this._handleCitiesStateUpdate(snapshot);
    });

    // 同步目前 store 狀態
    this._handleCitiesStateUpdate(this._store.getCitiesState());
  }

  on(eventName, handler) {
    if (this._eventListeners[eventName] && typeof handler === "function") {
      this._eventListeners[eventName].add(handler);
      return () => this._eventListeners[eventName].delete(handler);
    }
    return () => {};
  }

  _emitChange(nextValue) {
    const normalized = normalizeAddress(nextValue);
    if (isSameAddress(this._lastEmittedValue, normalized)) {
      return;
    }
    this._lastEmittedValue = { ...normalized };
    const payload = { ...normalized };
    for (const handler of this._eventListeners.change) {
      handler(payload);
    }
  }

  _emitRetry() {
    for (const handler of this._eventListeners.retry) {
      handler();
    }
  }

  getValue() {
    return { ...this._value };
  }

  getState() {
    return {
      value: { ...this._value },
      citiesStatus: this._citiesStatus,
      citiesError: this._citiesError,
      inputError: this._inputError,
      operationError: this._operationError,
      busy: this._busy,
      disabled: this._disabled,
      readonly: this._readonly,
      required: this._required,
      cities: [...this._cities],
      districts: this._districts.map((item) => item.name),
    };
  }

  _findDistrict(name) {
    return this._districts.find((item) => item.name === name) || null;
  }

  setDisabled(disabled) {
    this._disabled = Boolean(disabled);
    this._syncUI();
  }

  setReadonly(readonly) {
    this._readonly = Boolean(readonly);
    this._syncUI();
  }

  setRequired(required) {
    this._required = Boolean(required);
    this._syncUI();
  }

  /**
   * 父頁面更新或重設地址值。
   * 父頁面重設為三欄空字串時清除輸入錯誤，不回送 change。
   */
  setValue(newValue) {
    const normalized = normalizeAddress(newValue);
    this._opSeq += 1;
    this._busy = false;
    this._value = normalized;
    this._lastEmittedValue = { ...normalized };
    this._inputError = null;
    this._operationError = null;
    this._pendingRetry = null;

    if (isAllEmpty(normalized)) {
      this._districts = [];
      this._hasPendingInitialValidation = false;
      this._initialValidationDone = true;
      this._syncUI();
      return;
    }

    this._hasPendingInitialValidation = true;
    this._initialValidationDone = false;
    this._syncUI();

    if (this._citiesStatus === "ready") {
      void this._validateInitialValue();
    }
  }

  destroy() {
    this._opSeq += 1;
    if (this._unsubscribeStore) {
      this._unsubscribeStore();
      this._unsubscribeStore = null;
    }
    this._eventListeners.change.clear();
    this._eventListeners.retry.clear();
    this._container.innerHTML = "";
  }

  _isInteractionLocked() {
    return this._disabled || this._readonly || this._citiesStatus !== "ready";
  }

  _renderSkeleton() {
    const zipId = `${this._idPrefix}-zip`;
    const cityId = `${this._idPrefix}-city`;
    const districtId = `${this._idPrefix}-district`;

    this._container.innerHTML = `
      <div class="addr-selector" data-role="root">
        <div class="addr-fields">
          <div class="addr-field">
            <label class="addr-label" for="${zipId}">
              郵遞區號 <span class="addr-required-mark" data-role="req-mark" hidden>*</span>
            </label>
            <input
              id="${zipId}"
              type="text"
              inputmode="numeric"
              class="addr-input"
              data-role="zip"
              placeholder="請輸入郵遞區號"
              autocomplete="postal-code"
            />
          </div>

          <div class="addr-field">
            <label class="addr-label" for="${cityId}">
              縣市 <span class="addr-required-mark" data-role="req-mark" hidden>*</span>
            </label>
            <select id="${cityId}" class="addr-select" data-role="city">
              <option value="">請選擇縣市</option>
            </select>
          </div>

          <div class="addr-field">
            <label class="addr-label" for="${districtId}">
              行政區 <span class="addr-required-mark" data-role="req-mark" hidden>*</span>
            </label>
            <select id="${districtId}" class="addr-select" data-role="district" disabled>
              <option value="">請選擇行政區</option>
            </select>
          </div>
        </div>

        <div class="addr-status-row">
          <span class="addr-loading-text" data-role="loading" hidden>資料載入中…</span>
          <span class="addr-error-text" data-role="input-error" role="alert" hidden></span>
        </div>

        <div class="addr-load-error" data-role="load-error-box" role="alert" hidden>
          <span class="addr-load-error-text" data-role="load-error-text"></span>
          <button type="button" class="addr-retry-btn" data-role="retry-btn">重試</button>
        </div>
      </div>
    `;

    this._els = {
      root: this._container.querySelector('[data-role="root"]'),
      zipInput: this._container.querySelector('[data-role="zip"]'),
      citySelect: this._container.querySelector('[data-role="city"]'),
      districtSelect: this._container.querySelector('[data-role="district"]'),
      loadingText: this._container.querySelector('[data-role="loading"]'),
      inputError: this._container.querySelector('[data-role="input-error"]'),
      loadErrorBox: this._container.querySelector('[data-role="load-error-box"]'),
      loadErrorText: this._container.querySelector('[data-role="load-error-text"]'),
      retryBtn: this._container.querySelector('[data-role="retry-btn"]'),
      reqMarks: Array.from(this._container.querySelectorAll('[data-role="req-mark"]')),
    };
  }

  _bindEvents() {
    this._els.zipInput.addEventListener("input", (event) => {
      void this._onZipInput(event.target.value);
    });

    this._els.citySelect.addEventListener("change", (event) => {
      void this._onCityChange(event.target.value);
    });

    this._els.districtSelect.addEventListener("change", (event) => {
      this.selectDistrict(event.target.value);
    });

    this._els.retryBtn.addEventListener("click", () => {
      void this._onRetryClick();
    });
  }

  _handleCitiesStateUpdate(snapshot) {
    this._citiesStatus = snapshot.status;
    this._citiesError = snapshot.error;
    this._cities = snapshot.cities;

    if (snapshot.status === "ready") {
      this._renderCityOptions();
      if (this._hasPendingInitialValidation && !this._initialValidationDone) {
        void this._validateInitialValue();
      }
    }

    this._syncUI();
  }

  _renderCityOptions() {
    const select = this._els.citySelect;
    const currentCity = this._value.city;
    select.innerHTML = "";

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "請選擇縣市";
    select.appendChild(placeholder);

    for (const city of this._cities) {
      const option = document.createElement("option");
      option.value = city;
      option.textContent = city;
      select.appendChild(option);
    }

    select.value = this._cities.includes(currentCity) ? currentCity : "";
  }

  _renderDistrictOptions() {
    const select = this._els.districtSelect;
    const districtNames = this._districts.map((item) => item.name);
    select.innerHTML = "";

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "請選擇行政區";
    select.appendChild(placeholder);

    for (const name of districtNames) {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = name;
      select.appendChild(option);
    }

    select.value = districtNames.includes(this._value.district) ? this._value.district : "";
  }

  _syncUI() {
    const locked = this._isInteractionLocked();
    const isInitialLoading = this._citiesStatus === "loading" || this._citiesStatus === "idle";
    const shouldLockDistrict = locked || !this._value.city || this._districts.length === 0 || this._busy;

    // 必填標記與屬性
    for (const mark of this._els.reqMarks) {
      mark.hidden = !this._required;
    }
    this._els.zipInput.required = this._required;
    this._els.citySelect.required = this._required;
    this._els.districtSelect.required = this._required;

    // 同步欄位值
    if (this._els.zipInput.value !== this._value.zipCode) {
      this._els.zipInput.value = this._value.zipCode;
    }
    this._renderCityOptions();
    this._renderDistrictOptions();

    // 停用與唯讀狀態
    this._els.zipInput.disabled = this._disabled || this._citiesStatus !== "ready";
    this._els.zipInput.readOnly = this._readonly;
    this._els.zipInput.setAttribute("aria-readonly", String(this._readonly));

    // HTML <select> 無原生 readonly，因此 readonly 時一併停用選單並標記 aria-readonly
    this._els.citySelect.disabled = locked;
    this._els.citySelect.setAttribute("aria-readonly", String(this._readonly));

    this._els.districtSelect.disabled = shouldLockDistrict;
    this._els.districtSelect.setAttribute("aria-readonly", String(this._readonly));

    this._els.root.classList.toggle("is-disabled", this._disabled);
    this._els.root.classList.toggle("is-readonly", this._readonly);

    // 載入中提示
    const showLoading = this._citiesStatus === "loading" || this._busy;
    this._els.loadingText.hidden = !showLoading;

    // 載入錯誤提示與重試按鈕
    const loadErrorMessage =
      this._citiesStatus === "error" ? this._citiesError || MESSAGES.LOAD_FAILED : this._operationError;
    if (loadErrorMessage) {
      this._els.loadErrorBox.hidden = false;
      this._els.loadErrorText.textContent = loadErrorMessage;
      this._els.retryBtn.disabled = showLoading;
    } else {
      this._els.loadErrorBox.hidden = true;
      this._els.loadErrorText.textContent = "";
    }

    // 欄位輸入錯誤提示（載入中或尚未 ready 時不顯示過期提示）
    if (this._inputError && !isInitialLoading) {
      this._els.inputError.hidden = false;
      this._els.inputError.textContent = this._inputError;
    } else {
      this._els.inputError.hidden = true;
      this._els.inputError.textContent = "";
    }
  }

  /**
   * 驗證初始值是否為全空，或與後端同一筆地址資料完全一致（案例 14）。
   */
  async _validateInitialValue() {
    if (isAllEmpty(this._value)) {
      this._initialValidationDone = true;
      this._hasPendingInitialValidation = false;
      return;
    }

    const seq = ++this._opSeq;
    const candidate = { ...this._value };
    this._busy = true;
    this._operationError = null;
    this._pendingRetry = null;
    this._syncUI();

    const invalidateInitial = () => {
      this._value = { zipCode: "", city: "", district: "" };
      this._districts = [];
      this._inputError = MESSAGES.INVALID_INITIAL;
      this._initialValidationDone = true;
      this._hasPendingInitialValidation = false;
      this._busy = false;
      this._syncUI();
      this._emitChange(this._value);
    };

    // 三欄有缺漏或郵遞區號格式錯誤 -> 直接判定無效
    if (
      !isValidZipCode(candidate.zipCode) ||
      !candidate.city ||
      !candidate.district ||
      !this._cities.includes(candidate.city)
    ) {
      if (seq !== this._opSeq) {
        return;
      }
      invalidateInitial();
      return;
    }

    try {
      const lookup = await this._store.lookupZipCode(candidate.zipCode);
      if (seq !== this._opSeq) {
        return;
      }

      if (
        !lookup.found ||
        !lookup.address ||
        lookup.address.city !== candidate.city ||
        lookup.address.district !== candidate.district
      ) {
        invalidateInitial();
        return;
      }

      const districts = await this._store.getDistricts(candidate.city);
      if (seq !== this._opSeq) {
        return;
      }

      const matchedDistrict = Array.isArray(districts)
        ? districts.find((item) => item.name === candidate.district)
        : null;
      if (!matchedDistrict || matchedDistrict.zipcode !== candidate.zipCode) {
        invalidateInitial();
        return;
      }

      this._districts = districts;
      this._inputError = null;
      this._operationError = null;
      this._initialValidationDone = true;
      this._hasPendingInitialValidation = false;
      this._busy = false;
      this._syncUI();
    } catch (err) {
      if (seq !== this._opSeq) {
        return;
      }
      this._busy = false;
      this._operationError = err instanceof AddressLoadError ? err.message : MESSAGES.LOAD_FAILED;
      this._pendingRetry = () => this._validateInitialValue();
      this._syncUI();
    }
  }

  /**
   * 處理郵遞區號輸入（第 5、6 節規則）
   */
  async _onZipInput(rawValue) {
    if (this._isInteractionLocked()) {
      this._syncUI();
      return;
    }

    const seq = ++this._opSeq;
    const inputValue = typeof rawValue === "string" ? rawValue : "";
    this._operationError = null;
    this._pendingRetry = null;
    this._busy = false;

    // 1. 清空郵遞區號：三欄清空、行政區選單封鎖、清除提示
    if (inputValue === "") {
      this._value = { zipCode: "", city: "", district: "" };
      this._districts = [];
      this._inputError = null;
      this._syncUI();
      this._emitChange(this._value);
      return;
    }

    // 2. 1~2 碼半形數字：保留輸入、清空縣市與行政區、不顯示錯誤、等待輸入完成
    if (PARTIAL_ZIP_REGEX.test(inputValue)) {
      this._value = { zipCode: inputValue, city: "", district: "" };
      this._districts = [];
      this._inputError = null;
      this._syncUI();
      this._emitChange(this._value);
      return;
    }

    // 3. 非三碼半形數字（含英文 ABC、全形 ２４４、超過三碼等）：
    //    依第 6 節出錯情境：提示「請輸入三位數數字」，三欄全部清空
    if (!isValidZipCode(inputValue)) {
      this._value = { zipCode: "", city: "", district: "" };
      this._districts = [];
      this._inputError = MESSAGES.INVALID_FORMAT;
      this._syncUI();
      this._emitChange(this._value);
      return;
    }

    // 4. 完整三碼半形數字：即時呼叫 API 3 查詢地址
    this._inputError = null;
    this._value = { zipCode: inputValue, city: "", district: "" };
    this._districts = [];
    this._busy = true;
    this._syncUI();

    await this._executeZipLookup(inputValue, seq);
  }

  async _executeZipLookup(zipCode, seq) {
    try {
      const result = await this._store.lookupZipCode(zipCode);
      if (seq !== this._opSeq) {
        return;
      }

      // 查無郵遞區號：依第 6 節出錯情境，提示「無此郵遞區號」，三欄全部清空
      if (!result.found || !result.address) {
        this._busy = false;
        this._value = { zipCode: "", city: "", district: "" };
        this._districts = [];
        this._inputError = result.invalidFormat ? MESSAGES.INVALID_FORMAT : MESSAGES.ZIP_NOT_FOUND;
        this._syncUI();
        this._emitChange(this._value);
        return;
      }

      // 查到地址後，同時取得該縣市的行政區清單供選單顯示
      const districts = await this._store.getDistricts(result.address.city);
      if (seq !== this._opSeq) {
        return;
      }

      if (!Array.isArray(districts) || districts.length === 0) {
        throw new AddressLoadError(MESSAGES.LOAD_FAILED);
      }

      // 系統一次回填三欄，不觸發手動切換縣市的清空流程，僅發送一次 change
      this._busy = false;
      this._districts = districts;
      this._value = {
        zipCode: result.address.zipCode,
        city: result.address.city,
        district: result.address.district,
      };
      this._inputError = null;
      this._operationError = null;
      this._pendingRetry = null;
      this._syncUI();
      this._emitChange(this._value);
    } catch (err) {
      if (seq !== this._opSeq) {
        return;
      }
      // 依第 6 節出錯情境：載入失敗顯示「連線錯誤，請重新載入」，保留使用者輸入內容並提供重試
      this._busy = false;
      this._operationError = err instanceof AddressLoadError ? err.message : MESSAGES.LOAD_FAILED;
      this._pendingRetry = () => {
        const retrySeq = ++this._opSeq;
        this._busy = true;
        this._operationError = null;
        this._syncUI();
        return this._executeZipLookup(zipCode, retrySeq);
      };
      this._syncUI();
      this._emitChange(this._value);
    }
  }

  /**
   * 處理縣市選擇變更（第 5 節操作表）
   */
  async _onCityChange(nextCity) {
    if (this._isInteractionLocked()) {
      this._syncUI();
      return;
    }

    const city = typeof nextCity === "string" ? nextCity : "";

    // 重選相同縣市：保持原值、不清空、不重複發送 change
    if (city === this._value.city && !this._operationError) {
      return;
    }

    const seq = ++this._opSeq;
    this._inputError = null;
    this._operationError = null;
    this._pendingRetry = null;

    // 清空縣市：三欄清空、行政區清空並封鎖、清除提示
    if (city === "") {
      this._busy = false;
      this._districts = [];
      this._value = { zipCode: "", city: "", district: "" };
      this._syncUI();
      this._emitChange(this._value);
      return;
    }

    // 選擇新縣市：清空郵遞區號與行政區，立即通知父頁面，並呼叫 API 2 載入該縣市行政區
    this._districts = [];
    this._value = { zipCode: "", city, district: "" };
    this._busy = true;
    this._syncUI();
    this._emitChange(this._value);

    await this._executeDistrictsFetch(city, seq);
  }

  async _executeDistrictsFetch(city, seq) {
    try {
      const districts = await this._store.getDistricts(city);
      if (seq !== this._opSeq) {
        return;
      }

      if (!Array.isArray(districts) || districts.length === 0) {
        throw new AddressLoadError(MESSAGES.LOAD_FAILED);
      }

      this._busy = false;
      this._districts = districts;
      this._operationError = null;
      this._pendingRetry = null;
      this._syncUI();
    } catch (err) {
      if (seq !== this._opSeq) {
        return;
      }
      // 保留已選取的縣市，顯示「連線錯誤，請重新載入」與重試按鈕
      this._busy = false;
      this._districts = [];
      this._operationError = err instanceof AddressLoadError ? err.message : MESSAGES.LOAD_FAILED;
      this._pendingRetry = () => {
        const retrySeq = ++this._opSeq;
        this._busy = true;
        this._operationError = null;
        this._syncUI();
        return this._executeDistrictsFetch(city, retrySeq);
      };
      this._syncUI();
    }
  }

  /**
   * 處理行政區選擇變更（支援 DOM 事件與程式呼叫，涵蓋案例 6、13、15）
   */
  selectDistrict(nextDistrict) {
    if (this._isInteractionLocked()) {
      this._syncUI();
      return;
    }

    const district = typeof nextDistrict === "string" ? nextDistrict : "";
    this._operationError = null;
    this._pendingRetry = null;

    // 清空行政區：保留縣市、清空郵遞區號與行政區、清除欄位訊息
    if (district === "") {
      this._inputError = null;
      this._value = { zipCode: "", city: this._value.city, district: "" };
      this._syncUI();
      this._emitChange(this._value);
      return;
    }

    // 檢查行政區是否屬於目前縣市（案例 15）
    const matched = this._findDistrict(district);
    if (!this._value.city || !matched) {
      this._value = { zipCode: "", city: this._value.city, district: "" };
      this._inputError = MESSAGES.INVALID_DISTRICT;
      this._syncUI();
      this._emitChange(this._value);
      return;
    }

    // 合法行政區：自動帶入對應郵遞區號
    this._inputError = null;
    this._value = {
      zipCode: matched.zipcode,
      city: this._value.city,
      district,
    };
    this._syncUI();
    this._emitChange(this._value);
  }

  /**
   * 點擊「重試」按鈕：
   * - 發出 retry 事件（無 payload）由頁面得知或觸發載入
   * - 若為縣市載入失敗且外部尚未接管重試，亦安全共用 store.loadCities()（載入中不重複請求）
   * - 若為行政區或郵遞區號查詢失敗，則重試該筆查詢
   */
  async _onRetryClick() {
    if (this._citiesStatus === "loading" || this._busy) {
      return;
    }

    this._emitRetry();

    if (this._citiesStatus === "error") {
      try {
        await this._store.loadCities();
      } catch {
        // 錯誤狀態已由 store 通知並呈現
      }
      return;
    }

    if (typeof this._pendingRetry === "function") {
      const retryFn = this._pendingRetry;
      this._pendingRetry = null;
      await retryFn();
    }
  }
}
