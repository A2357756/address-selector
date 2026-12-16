/**
 * 第 8 項前端自動化測試程式（原生 JavaScript）
 *
 * 規格對齊：
 * - 3 隻 API：GET /api/cities、GET /api/districts?city=...（districts 陣列 [{name, zipcode}]）、GET /api/addresses?zipCode=...
 * - 第 6 節錯誤行為：格式錯誤「請輸入三位數數字」清空三欄、查無郵遞區號「無此郵遞區號」清空三欄、載入失敗「連線錯誤，請重新載入」保留輸入並提供重試
 */

import { AddressStore } from "./address-store.js";
import { AddressSelector } from "./address-selector.js";

const SAMPLE_DATA = [
  { zipCode: "244", city: "新北市", district: "林口區" },
  { zipCode: "220", city: "新北市", district: "板橋區" },
  { zipCode: "241", city: "新北市", district: "三重區" },
  { zipCode: "105", city: "臺北市", district: "松山區" },
  { zipCode: "110", city: "臺北市", district: "信義區" },
  { zipCode: "106", city: "臺北市", district: "大安區" },
];

function assert(condition, message) {
  if (!condition) {
    throw new Error(message || "斷言失敗");
  }
}

function assertEqual(actual, expected, label = "") {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) {
    throw new Error(`${label ? `${label}: ` : ""}預期 ${b}，實際為 ${a}`);
  }
}

function makeJsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function tick(ms = 0) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createMockApiFetcher(options = {}) {
  const state = {
    failCities: Boolean(options.failCities),
    malformedCities: Boolean(options.malformedCities),
    emptyCities: Boolean(options.emptyCities),
    failDistricts: Boolean(options.failDistricts),
    failAddresses: Boolean(options.failAddresses),
    citiesDeferred: options.citiesDeferred || null,
    calls: [],
  };

  const fetcher = async (url) => {
    state.calls.push(url);
    const parsed = new URL(url, "http://localhost");
    const path = parsed.pathname;

    if (path === "/api/cities") {
      if (state.citiesDeferred) {
        const d = state.citiesDeferred;
        state.citiesDeferred = null;
        return d.promise;
      }
      if (state.failCities) {
        throw new TypeError("Simulated network error");
      }
      if (state.emptyCities) {
        return makeJsonResponse({ data: { cities: [] }, error: null }, 200);
      }
      if (state.malformedCities) {
        return makeJsonResponse({ data: { cities: "invalid" }, error: null }, 200);
      }
      return makeJsonResponse({ data: { cities: ["新北市", "臺北市"] }, error: null }, 200);
    }

    if (path === "/api/districts") {
      if (state.failDistricts) {
        throw new TypeError("Simulated districts error");
      }
      const city = parsed.searchParams.get("city") || "";
      const matched = SAMPLE_DATA.filter((r) => r.city === city);
      if (matched.length === 0) {
        return makeJsonResponse({ data: null, error: "查無此縣市" }, 404);
      }
      return makeJsonResponse(
        {
          data: {
            city,
            districts: matched.map((r) => ({ name: r.district, zipcode: r.zipCode })),
          },
          error: null,
        },
        200
      );
    }

    if (path === "/api/addresses") {
      if (state.failAddresses) {
        throw new TypeError("Simulated addresses error");
      }
      const zipCode = parsed.searchParams.get("zipCode") || "";
      if (!/^[0-9]{3}$/.test(zipCode)) {
        return makeJsonResponse({ data: null, error: "請輸入三位數數字" }, 400);
      }
      const found = SAMPLE_DATA.find((r) => r.zipCode === zipCode);
      if (!found) {
        return makeJsonResponse({ data: null, error: "無此郵遞區號" }, 404);
      }
      return makeJsonResponse({ data: { ...found }, error: null }, 200);
    }

    return makeJsonResponse({ data: null, error: "Not Found" }, 404);
  };

  return { fetcher, state };
}

function createSandboxContainer() {
  const sandbox = document.getElementById("test-sandbox");
  const el = document.createElement("div");
  sandbox.appendChild(el);
  return el;
}

function getControls(container) {
  return {
    zip: container.querySelector('[data-role="zip"]'),
    city: container.querySelector('[data-role="city"]'),
    district: container.querySelector('[data-role="district"]'),
    inputError: container.querySelector('[data-role="input-error"]'),
    loadErrorBox: container.querySelector('[data-role="load-error-box"]'),
    loadErrorText: container.querySelector('[data-role="load-error-text"]'),
    retryBtn: container.querySelector('[data-role="retry-btn"]'),
  };
}

function dispatchInput(el, value) {
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function dispatchChange(el, value) {
  el.value = value;
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

const TEST_CASES = [
  {
    name: "案例 1：載入縣市資料、載入中停用三欄、disabled/readonly 仍不可編輯",
    run: async () => {
      const deferred = createDeferred();
      const mock = createMockApiFetcher({ citiesDeferred: deferred });
      const store = new AddressStore({ fetcher: mock.fetcher });

      const c1 = createSandboxContainer();
      const cDisabled = createSandboxContainer();
      const cReadonly = createSandboxContainer();

      const s1 = new AddressSelector({ container: c1, store, value: { zipCode: "", city: "", district: "" } });
      const sDisabled = new AddressSelector({ container: cDisabled, store, value: { zipCode: "", city: "", district: "" }, disabled: true });
      const sReadonly = new AddressSelector({ container: cReadonly, store, value: { zipCode: "", city: "", district: "" }, readonly: true });

      const loadPromise = store.loadCities();
      const k1 = getControls(c1);
      assert(k1.zip.disabled && k1.city.disabled && k1.district.disabled, "載入中三欄應皆停用");

      deferred.resolve(makeJsonResponse({ data: { cities: ["新北市", "臺北市"] }, error: null }, 200));
      await loadPromise;
      await tick();

      assert(!k1.zip.disabled && !k1.city.disabled && k1.district.disabled, "ready 後郵遞區號與縣市應啟用，未選縣市時行政區維持封鎖");
      assertEqual(store.getCitiesState().cities, ["新北市", "臺北市"], "縣市清單");

      const kd = getControls(cDisabled);
      const kr = getControls(cReadonly);
      assert(kd.zip.disabled && kd.city.disabled && kd.district.disabled, "disabled 仍不可編輯");
      assert(kr.zip.readOnly && kr.city.disabled && kr.district.disabled, "readonly 仍不可編輯");

      s1.destroy();
      sDisabled.destroy();
      sReadonly.destroy();
      return "載入中停用三欄，完成後解鎖正常組件並維持 disabled/readonly 鎖定";
    },
  },
  {
    name: "案例 2：連線失敗、空資料或格式錯誤顯示「連線錯誤，請重新載入」且停用三欄",
    run: async () => {
      for (const mode of ["failCities", "emptyCities", "malformedCities"]) {
        const mock = createMockApiFetcher({ [mode]: true });
        const store = new AddressStore({ fetcher: mock.fetcher });
        const container = createSandboxContainer();
        const selector = new AddressSelector({ container, store, value: { zipCode: "", city: "", district: "" } });

        await store.loadCities().catch(() => {});
        await tick();

        const controls = getControls(container);
        assert(!controls.loadErrorBox.hidden, `${mode}: 應顯示錯誤框`);
        assertEqual(controls.loadErrorText.textContent, "連線錯誤，請重新載入", `${mode} 錯誤文案`);
        assert(controls.zip.disabled && controls.city.disabled && controls.district.disabled, `${mode}: 應停用三欄`);
        assertEqual(store.getCitiesState().cities, [], `${mode}: 不使用無效資料`);
        selector.destroy();
      }
      return "連線失敗、空陣列與格式錯誤皆統一顯示「連線錯誤，請重新載入」並停用三欄";
    },
  },
  {
    name: "案例 3：按重試清除錯誤、共用進行中請求、成功後可操作（disabled 除外）",
    run: async () => {
      const mock = createMockApiFetcher({ failCities: true });
      const store = new AddressStore({ fetcher: mock.fetcher });
      const container = createSandboxContainer();
      const disabledContainer = createSandboxContainer();
      let retryEvents = 0;

      const selector = new AddressSelector({
        container,
        store,
        value: { zipCode: "", city: "", district: "" },
        onRetry: () => {
          retryEvents += 1;
        },
      });
      const disabledSelector = new AddressSelector({
        container: disabledContainer,
        store,
        value: { zipCode: "", city: "", district: "" },
        disabled: true,
      });

      await store.loadCities().catch(() => {});
      await tick();

      const retryDeferred = createDeferred();
      mock.state.failCities = false;
      mock.state.citiesDeferred = retryDeferred;

      const controls = getControls(container);
      controls.retryBtn.click();
      controls.retryBtn.click(); // 載入中連按不應重複發送請求
      assertEqual(store.getStats().citiesRequests, 2, "載入中連按重試應只新增 1 次請求");

      retryDeferred.resolve(makeJsonResponse({ data: { cities: ["新北市", "臺北市"] }, error: null }, 200));
      await tick(10);

      assert(controls.loadErrorBox.hidden, "重試成功後應隱藏錯誤框");
      assert(!controls.zip.disabled && !controls.city.disabled, "重試成功後應可操作");
      assert(getControls(disabledContainer).zip.disabled, "disabled 組件仍不可操作");
      assertEqual(retryEvents, 1, "retry 事件次數");

      selector.destroy();
      disabledSelector.destroy();
      return "重試成功恢復可用狀態，載入中連按不重複發送請求";
    },
  },
  {
    name: "案例 4：輸入 244 呼叫 API 3 與 API 2，帶入 244／新北市／林口區並更新行政區選項",
    run: async () => {
      const mock = createMockApiFetcher();
      const store = new AddressStore({ fetcher: mock.fetcher });
      await store.loadCities();

      const container = createSandboxContainer();
      const changes = [];
      const selector = new AddressSelector({
        container,
        store,
        value: { zipCode: "", city: "", district: "" },
        onChange: (val) => changes.push(val),
      });

      const controls = getControls(container);
      dispatchInput(controls.zip, "244");
      await tick(15);

      assertEqual(selector.getValue(), { zipCode: "244", city: "新北市", district: "林口區" }, "選取值");
      assertEqual(selector.getState().districts, ["林口區", "板橋區", "三重區"], "新北市行政區選項");
      assert(!controls.district.disabled, "行政區選單應解除鎖定");
      assertEqual(changes.length, 1, "change 通知次數");

      selector.destroy();
      return "輸入 244 後正確回填 244/新北市/林口區並載入新北市三區選項";
    },
  },
  {
    name: "案例 5：已填 244/新北市/林口區，改選臺北市清空郵遞區號與行政區並載入臺北市三區",
    run: async () => {
      const mock = createMockApiFetcher();
      const store = new AddressStore({ fetcher: mock.fetcher });
      await store.loadCities();

      const container = createSandboxContainer();
      const selector = new AddressSelector({
        container,
        store,
        value: { zipCode: "244", city: "新北市", district: "林口區" },
      });
      await tick(15);

      const controls = getControls(container);
      dispatchChange(controls.city, "臺北市");
      await tick(15);

      assertEqual(selector.getValue(), { zipCode: "", city: "臺北市", district: "" }, "切換縣市後值");
      assertEqual(selector.getState().districts, ["松山區", "信義區", "大安區"], "臺北市行政區選項");

      selector.destroy();
      return "改選臺北市後清空郵遞區號與行政區，並載入松山區、信義區、大安區";
    },
  },
  {
    name: "案例 6：已選臺北市，選擇松山區後自動帶入 105／臺北市／松山區",
    run: async () => {
      const mock = createMockApiFetcher();
      const store = new AddressStore({ fetcher: mock.fetcher });
      await store.loadCities();

      const container = createSandboxContainer();
      const selector = new AddressSelector({ container, store, value: { zipCode: "", city: "", district: "" } });
      const controls = getControls(container);

      dispatchChange(controls.city, "臺北市");
      await tick(15);
      dispatchChange(controls.district, "松山區");
      await tick(5);

      assertEqual(selector.getValue(), { zipCode: "105", city: "臺北市", district: "松山區" }, "選行政區後值");
      assertEqual(controls.zip.value, "105", "郵遞區號欄位");

      selector.destroy();
      return "選擇松山區後立即依 API 2 回傳資料帶入 105";
    },
  },
  {
    name: "案例 7：清空郵遞區號後三欄清空、行政區選單鎖定並清除提示",
    run: async () => {
      const mock = createMockApiFetcher();
      const store = new AddressStore({ fetcher: mock.fetcher });
      await store.loadCities();

      const container = createSandboxContainer();
      const selector = new AddressSelector({
        container,
        store,
        value: { zipCode: "244", city: "新北市", district: "林口區" },
      });
      await tick(15);

      const controls = getControls(container);
      dispatchInput(controls.zip, "");
      await tick(5);

      assertEqual(selector.getValue(), { zipCode: "", city: "", district: "" }, "清空後值");
      assertEqual(selector.getState().districts, [], "行政區選項清空");
      assert(controls.district.disabled, "行政區應封鎖");
      assert(controls.inputError.hidden, "錯誤提示清除");

      selector.destroy();
      return "清空郵遞區號後三欄與行政區選項皆已清空";
    },
  },
  {
    name: "案例 8：輸入 1～2 碼半形數字（24）保留輸入、清空縣市與行政區、不顯示錯誤",
    run: async () => {
      const mock = createMockApiFetcher();
      const store = new AddressStore({ fetcher: mock.fetcher });
      await store.loadCities();

      const container = createSandboxContainer();
      const selector = new AddressSelector({
        container,
        store,
        value: { zipCode: "244", city: "新北市", district: "林口區" },
      });
      await tick(15);

      const controls = getControls(container);
      dispatchInput(controls.zip, "24");
      await tick(5);

      assertEqual(selector.getValue(), { zipCode: "24", city: "", district: "" }, "不完整輸入值");
      assert(controls.inputError.hidden, "不應顯示錯誤提示");

      selector.destroy();
      return "輸入 24 時保留輸入並清空縣市／行政區，未顯示錯誤";
    },
  },
  {
    name: "案例 9（依第 6 節）：輸入 ABC、全形 ２４４ 或 1234 顯示「請輸入三位數數字」並清空三欄",
    run: async () => {
      const mock = createMockApiFetcher();
      const store = new AddressStore({ fetcher: mock.fetcher });
      await store.loadCities();

      const container = createSandboxContainer();
      const selector = new AddressSelector({
        container,
        store,
        value: { zipCode: "244", city: "新北市", district: "林口區" },
      });
      await tick(15);
      const controls = getControls(container);

      for (const badInput of ["ABC", "２４４", "1234"]) {
        dispatchInput(controls.zip, badInput);
        await tick(5);
        assertEqual(selector.getValue(), { zipCode: "", city: "", district: "" }, `${badInput} 應清空三欄`);
        assertEqual(controls.zip.value, "", `${badInput} DOM 輸入框應清空`);
        assertEqual(controls.inputError.textContent, "請輸入三位數數字", `${badInput} 提示文案`);
      }

      selector.destroy();
      return "ABC、全形 ２４４、超過三碼皆提示「請輸入三位數數字」並清空三欄";
    },
  },
  {
    name: "案例 10（依第 6 節）：輸入 999 查無資料，顯示「無此郵遞區號」並清空三欄",
    run: async () => {
      const mock = createMockApiFetcher();
      const store = new AddressStore({ fetcher: mock.fetcher });
      await store.loadCities();

      const container = createSandboxContainer();
      const selector = new AddressSelector({
        container,
        store,
        value: { zipCode: "244", city: "新北市", district: "林口區" },
      });
      await tick(15);

      const controls = getControls(container);
      dispatchInput(controls.zip, "999");
      await tick(15);

      assertEqual(selector.getValue(), { zipCode: "", city: "", district: "" }, "查無郵遞區號清空三欄");
      assertEqual(controls.zip.value, "", "輸入框已清空");
      assertEqual(controls.inputError.textContent, "無此郵遞區號", "提示文案");

      selector.destroy();
      return "輸入 999 呼叫 API 3 查無資料後顯示「無此郵遞區號」並清空三欄";
    },
  },
  {
    name: "案例 11：重選相同的新北市不清空、不重複通知父頁面",
    run: async () => {
      const mock = createMockApiFetcher();
      const store = new AddressStore({ fetcher: mock.fetcher });
      await store.loadCities();

      const container = createSandboxContainer();
      const changes = [];
      const selector = new AddressSelector({
        container,
        store,
        value: { zipCode: "244", city: "新北市", district: "林口區" },
        onChange: (val) => changes.push(val),
      });
      await tick(15);

      const controls = getControls(container);
      dispatchChange(controls.city, "新北市");
      await tick(10);

      assertEqual(selector.getValue(), { zipCode: "244", city: "新北市", district: "林口區" }, "保持原值");
      assertEqual(changes.length, 0, "不重複通知父頁面");

      selector.destroy();
      return "重選相同縣市維持原值且未發出多餘 change";
    },
  },
  {
    name: "案例 12：清空縣市後三欄清空、行政區清空並封鎖、清除提示",
    run: async () => {
      const mock = createMockApiFetcher();
      const store = new AddressStore({ fetcher: mock.fetcher });
      await store.loadCities();

      const container = createSandboxContainer();
      const selector = new AddressSelector({
        container,
        store,
        value: { zipCode: "244", city: "新北市", district: "林口區" },
      });
      await tick(15);

      const controls = getControls(container);
      dispatchChange(controls.city, "");
      await tick(5);

      assertEqual(selector.getValue(), { zipCode: "", city: "", district: "" }, "清空縣市後值");
      assert(controls.district.disabled, "行政區選單應封鎖");

      selector.destroy();
      return "清空縣市後三欄清空且行政區選單已封鎖";
    },
  },
  {
    name: "案例 13：清空行政區保留縣市、清空郵遞區號與行政區",
    run: async () => {
      const mock = createMockApiFetcher();
      const store = new AddressStore({ fetcher: mock.fetcher });
      await store.loadCities();

      const container = createSandboxContainer();
      const selector = new AddressSelector({
        container,
        store,
        value: { zipCode: "105", city: "臺北市", district: "松山區" },
      });
      await tick(15);

      const controls = getControls(container);
      dispatchChange(controls.district, "");
      await tick(5);

      assertEqual(selector.getValue(), { zipCode: "", city: "臺北市", district: "" }, "清空行政區後值");

      selector.destroy();
      return "清空行政區後保留臺北市並清空郵遞區號與行政區";
    },
  },
  {
    name: "案例 14：有效初始值保留；無效初始值清空三欄並提示「初始地址無效」",
    run: async () => {
      const mock = createMockApiFetcher();
      const store = new AddressStore({ fetcher: mock.fetcher });
      await store.loadCities();

      const cValid = createSandboxContainer();
      const validChanges = [];
      const sValid = new AddressSelector({
        container: cValid,
        store,
        value: { zipCode: "244", city: "新北市", district: "林口區" },
        onChange: (v) => validChanges.push(v),
      });

      const cInvalid = createSandboxContainer();
      const invalidChanges = [];
      const sInvalid = new AddressSelector({
        container: cInvalid,
        store,
        value: { zipCode: "244", city: "臺北市", district: "松山區" },
        onChange: (v) => invalidChanges.push(v),
      });

      await tick(20);

      assertEqual(sValid.getValue(), { zipCode: "244", city: "新北市", district: "林口區" }, "有效初始值保留");
      assertEqual(validChanges.length, 0, "有效初始值不發送 change");

      assertEqual(sInvalid.getValue(), { zipCode: "", city: "", district: "" }, "無效初始值應清空");
      assertEqual(getControls(cInvalid).inputError.textContent, "初始地址無效", "無效初始值提示");
      assertEqual(invalidChanges.length, 1, "無效初始值清空應通知一次 change");

      sValid.destroy();
      sInvalid.destroy();
      return "有效初始值完整保留；無效初始值自動清空並提示「初始地址無效」";
    },
  },
  {
    name: "案例 15：收到不屬於目前縣市的行政區時保留縣市、清空郵遞區號與行政區並提示「請重新選擇行政區」",
    run: async () => {
      const mock = createMockApiFetcher();
      const store = new AddressStore({ fetcher: mock.fetcher });
      await store.loadCities();

      const container = createSandboxContainer();
      const selector = new AddressSelector({
        container,
        store,
        value: { zipCode: "244", city: "新北市", district: "林口區" },
      });
      await tick(15);

      selector.selectDistrict("松山區"); // 松山區不屬於新北市
      await tick(5);

      assertEqual(selector.getValue(), { zipCode: "", city: "新北市", district: "" }, "無效行政區處理後值");
      assertEqual(getControls(container).inputError.textContent, "請重新選擇行政區", "提示文案");

      selector.destroy();
      return "不匹配的行政區保留新北市、清空郵遞區號與行政區並提示「請重新選擇行政區」";
    },
  },
  {
    name: "補充案例 A：兩個表單互不影響且共用縣市請求",
    run: async () => {
      const mock = createMockApiFetcher();
      const store = new AddressStore({ fetcher: mock.fetcher });
      await store.loadCities();

      const cA = createSandboxContainer();
      const cB = createSandboxContainer();
      const sA = new AddressSelector({ container: cA, store, value: { zipCode: "", city: "", district: "" } });
      const sB = new AddressSelector({ container: cB, store, value: { zipCode: "", city: "", district: "" } });

      dispatchInput(getControls(cA).zip, "244");
      await tick(15);
      dispatchChange(getControls(cB).city, "臺北市");
      await tick(15);
      dispatchChange(getControls(cB).district, "松山區");
      await tick(5);

      assertEqual(sA.getValue(), { zipCode: "244", city: "新北市", district: "林口區" }, "表單 A");
      assertEqual(sB.getValue(), { zipCode: "105", city: "臺北市", district: "松山區" }, "表單 B");
      assertEqual(store.getStats().citiesRequests, 1, "縣市只載入一次");

      sA.destroy();
      sB.destroy();
      return "表單 A 與 B 值各自獨立，且共用單次 /api/cities 請求";
    },
  },
  {
    name: "補充案例 B：系統回填不反向清空，change 僅通知一次",
    run: async () => {
      const mock = createMockApiFetcher();
      const store = new AddressStore({ fetcher: mock.fetcher });
      await store.loadCities();

      const container = createSandboxContainer();
      const changes = [];
      const selector = new AddressSelector({
        container,
        store,
        value: { zipCode: "", city: "", district: "" },
        onChange: (v) => changes.push(v),
      });

      dispatchInput(getControls(container).zip, "244");
      await tick(15);

      assertEqual(changes.length, 1, "change 只通知一次");
      assertEqual(changes[0], { zipCode: "244", city: "新北市", district: "林口區" }, "完整三欄");

      selector.destroy();
      return "輸入 244 系統回填完整三欄且僅發出 1 次 change 事件";
    },
  },
  {
    name: "補充案例 C：停用與唯讀狀態不可修改且不發送 change",
    run: async () => {
      const mock = createMockApiFetcher();
      const store = new AddressStore({ fetcher: mock.fetcher });
      await store.loadCities();

      const cDis = createSandboxContainer();
      const cRo = createSandboxContainer();
      let events = 0;

      const sDis = new AddressSelector({
        container: cDis,
        store,
        value: { zipCode: "220", city: "新北市", district: "板橋區" },
        disabled: true,
        onChange: () => {
          events += 1;
        },
      });
      const sRo = new AddressSelector({
        container: cRo,
        store,
        value: { zipCode: "105", city: "臺北市", district: "松山區" },
        readonly: true,
        onChange: () => {
          events += 1;
        },
      });
      await tick(20);

      dispatchInput(getControls(cDis).zip, "244");
      dispatchChange(getControls(cDis).city, "臺北市");
      dispatchInput(getControls(cRo).zip, "244");
      dispatchChange(getControls(cRo).city, "新北市");
      await tick(10);

      assertEqual(sDis.getValue(), { zipCode: "220", city: "新北市", district: "板橋區" }, "disabled 值未變");
      assertEqual(sRo.getValue(), { zipCode: "105", city: "臺北市", district: "松山區" }, "readonly 值未變");
      assertEqual(events, 0, "未發送 change");

      sDis.destroy();
      sRo.destroy();
      return "disabled 與 readonly 皆阻擋修改且未發送 change";
    },
  },
  {
    name: "補充案例 D：父頁面重設清空三欄與錯誤提示，不發送 change",
    run: async () => {
      const mock = createMockApiFetcher();
      const store = new AddressStore({ fetcher: mock.fetcher });
      await store.loadCities();

      const container = createSandboxContainer();
      const changes = [];
      const selector = new AddressSelector({
        container,
        store,
        value: { zipCode: "244", city: "新北市", district: "林口區" },
        onChange: (v) => changes.push(v),
      });
      await tick(15);

      const controls = getControls(container);
      dispatchInput(controls.zip, "999");
      await tick(15);
      assertEqual(controls.inputError.textContent, "無此郵遞區號", "重設前有錯誤提示");

      const beforeResetCount = changes.length;
      selector.setValue({ zipCode: "", city: "", district: "" });
      await tick(5);

      assertEqual(selector.getValue(), { zipCode: "", city: "", district: "" }, "三欄為空");
      assert(controls.inputError.hidden, "錯誤訊息已清除");
      assertEqual(changes.length, beforeResetCount, "父頁面重設不發送 change");

      selector.destroy();
      return "父頁面重設清除錯誤與三欄，未額外發送 change";
    },
  },
  {
    name: "補充案例 E：依序輸入 24、ABC、999 時 change 通知與第 6 節清空規則一致",
    run: async () => {
      const mock = createMockApiFetcher();
      const store = new AddressStore({ fetcher: mock.fetcher });
      await store.loadCities();

      const container = createSandboxContainer();
      const changes = [];
      const selector = new AddressSelector({
        container,
        store,
        value: { zipCode: "244", city: "新北市", district: "林口區" },
        onChange: (v) => changes.push(v),
      });
      await tick(15);

      const controls = getControls(container);
      // 244 -> 24
      dispatchInput(controls.zip, "24");
      await tick(5);
      assertEqual(changes.at(-1), { zipCode: "24", city: "", district: "" }, "24 通知");
      assert(controls.inputError.hidden, "24 無錯誤");

      // 24 -> ABC (第 6 節：清空三欄、提示「請輸入三位數數字」)
      dispatchInput(controls.zip, "ABC");
      await tick(5);
      assertEqual(changes.at(-1), { zipCode: "", city: "", district: "" }, "ABC 清空三欄通知");
      assertEqual(controls.inputError.textContent, "請輸入三位數數字", "ABC 提示");

      // 先設回 24 再輸入 999，確認 999 清空三欄並通知 change
      dispatchInput(controls.zip, "24");
      await tick(5);
      dispatchInput(controls.zip, "999");
      await tick(15);
      assertEqual(changes.at(-1), { zipCode: "", city: "", district: "" }, "999 清空三欄通知");
      assertEqual(controls.inputError.textContent, "無此郵遞區號", "999 提示");

      selector.destroy();
      return "24 保留無錯誤；ABC 與 999 皆依第 6 節清空三欄並回傳正確提示與 change";
    },
  },
  {
    name: "補充案例 F：查詢失敗保留使用者輸入並可按重試；應用內共用快取、新開應用重新載入",
    run: async () => {
      const mock = createMockApiFetcher({ failAddresses: true });
      const store = new AddressStore({ fetcher: mock.fetcher });
      await store.loadCities();

      const container = createSandboxContainer();
      const selector = new AddressSelector({ container, store, value: { zipCode: "", city: "", district: "" } });
      const controls = getControls(container);

      dispatchInput(controls.zip, "244");
      await tick(15);

      assertEqual(controls.zip.value, "244", "連線失敗時應保留使用者輸入的 244");
      assertEqual(controls.loadErrorText.textContent, "連線錯誤，請重新載入", "錯誤訊息");

      mock.state.failAddresses = false;
      controls.retryBtn.click();
      await tick(15);

      assertEqual(selector.getValue(), { zipCode: "244", city: "新北市", district: "林口區" }, "重試成功帶入地址");

      // 同應用切頁（建立新組件）重用快取，不新增請求
      const beforeStats = store.getStats();
      const c2 = createSandboxContainer();
      const s2 = new AddressSelector({
        container: c2,
        store,
        value: { zipCode: "244", city: "新北市", district: "林口區" },
      });
      await tick(15);
      assertEqual(store.getStats().totalRequests, beforeStats.totalRequests, "同應用切頁共用快取不新增請求");

      // 模擬重新整理建立新 Store -> 重新載入
      const freshStore = new AddressStore({ fetcher: mock.fetcher });
      await freshStore.loadCities();
      assertEqual(freshStore.getStats().citiesRequests, 1, "重新整理後重新載入縣市");

      selector.destroy();
      s2.destroy();
      return "連線失敗保留輸入並支援重試；同應用共用快取，新開應用重新載入";
    },
  },
  {
    name: "整合測試：串接真實 Python 後端三隻 API（SQLite 臺灣真實郵遞區號）",
    run: async () => {
      const store = new AddressStore();
      const cities = await store.loadCities();
      assertEqual(cities, ["新北市", "臺北市"], "真實後端 /api/cities");

      const ntpcDistricts = await store.getDistricts("新北市");
      assertEqual(
        ntpcDistricts,
        [
          { name: "林口區", zipcode: "244" },
          { name: "板橋區", zipcode: "220" },
          { name: "三重區", zipcode: "241" },
        ],
        "真實後端 /api/districts?city=新北市"
      );

      const addr = await store.lookupZipCode("106");
      assertEqual(addr, { found: true, address: { zipCode: "106", city: "臺北市", district: "大安區" } }, "真實後端 /api/addresses?zipCode=106");

      const notFound = await store.lookupZipCode("999");
      assertEqual(notFound, { found: false, address: null }, "真實後端 /api/addresses?zipCode=999");

      return "成功串接真實後端三隻 API，資料與更新後 API 2 陣列格式完全相符";
    },
  },
];

async function runAllTests() {
  const summaryEl = document.getElementById("test-summary");
  const tbody = document.getElementById("test-results-body");
  const sandbox = document.getElementById("test-sandbox");
  const runBtn = document.getElementById("btn-run-tests");

  runBtn.disabled = true;
  sandbox.innerHTML = "";
  tbody.innerHTML = "";

  let passed = 0;
  let failed = 0;

  for (let i = 0; i < TEST_CASES.length; i += 1) {
    const tc = TEST_CASES[i];
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${i + 1}</td>
      <td>${tc.name}</td>
      <td><span class="badge badge-pending">執行中</span></td>
      <td></td>
    `;
    tbody.appendChild(tr);

    try {
      const evidence = await tc.run();
      passed += 1;
      tr.children[2].innerHTML = '<span class="badge badge-pass">通過</span>';
      tr.children[3].textContent = evidence;
    } catch (err) {
      failed += 1;
      tr.children[2].innerHTML = '<span class="badge badge-fail">失敗</span>';
      tr.children[3].textContent = err?.message || String(err);
    }
  }

  summaryEl.innerHTML = `
    <span class="stat-pill">總計：${TEST_CASES.length}</span>
    <span class="stat-pill" style="color: #15803d; background: #f0fdf4">通過：${passed}</span>
    <span class="stat-pill" style="color: #dc2626; background: #fef2f2">失敗：${failed}</span>
  `;
  runBtn.disabled = false;
}

document.getElementById("btn-run-tests").addEventListener("click", () => {
  void runAllTests();
});

void runAllTests();
