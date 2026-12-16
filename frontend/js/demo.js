import { AddressStore } from "./address-store.js";
import { AddressSelector } from "./address-selector.js";

const requestLogs = [];
let simulateNetworkError = false;

const nativeFetch = (url, init) => {
  if (simulateNetworkError) {
    return Promise.reject(new TypeError("模擬網路連線中斷"));
  }
  return window.fetch(url, init);
};

// 同一應用內所有頁面與表單共用一份 AddressStore
const store = new AddressStore({
  fetcher: nativeFetch,
  onRequestLog: (entry) => {
    requestLogs.unshift(entry);
    if (requestLogs.length > 50) {
      requestLogs.pop();
    }
    renderApiDiagnostics();
  },
});

function renderApiDiagnostics() {
  const stats = store.getStats();
  const statsEl = document.getElementById("api-stats");
  statsEl.innerHTML = `
    <span class="stat-pill">總請求：${stats.totalRequests}</span>
    <span class="stat-pill">/api/cities：${stats.citiesRequests}</span>
    <span class="stat-pill">/api/districts：${stats.districtsRequests}</span>
    <span class="stat-pill">/api/addresses：${stats.addressesRequests}</span>
  `;

  const logEl = document.getElementById("api-log");
  if (requestLogs.length === 0) {
    logEl.innerHTML = '<div class="log-item">尚無 API 請求</div>';
    return;
  }

  logEl.innerHTML = requestLogs
    .map((item) => {
      const statusClass = item.ok ? "log-ok" : "log-err";
      const detail = item.detail ? ` (${item.detail})` : "";
      return `<div class="log-item"><span class="${statusClass}">[${item.time}] GET ${item.url} → ${item.httpStatus || "ERR"} (${item.durationMs}ms)${detail}</span></div>`;
    })
    .join("");
}

function createStateTracker(previewId, initialValue) {
  const previewEl = document.getElementById(previewId);
  const state = {
    value: { ...initialValue },
    changeCount: 0,
    retryCount: 0,
    lastNote: "尚未觸發 change 事件",
  };

  const render = () => {
    previewEl.textContent = JSON.stringify(
      {
        parentValue: state.value,
        changeEventCount: state.changeCount,
        retryEventCount: state.retryCount,
        note: state.lastNote,
      },
      null,
      2
    );
  };

  render();
  return { state, render };
}

// 1. 註冊資料表單
const registerInit = { zipCode: "", city: "", district: "" };
const registerTracker = createStateTracker("register-state", registerInit);
const registerSelector = new AddressSelector({
  container: document.getElementById("register-selector"),
  store,
  value: registerInit,
  required: true,
  idPrefix: "register-addr",
  onChange: (val) => {
    registerTracker.state.value = val;
    registerTracker.state.changeCount += 1;
    registerTracker.state.lastNote = "收到 change 事件";
    registerTracker.render();
  },
  onRetry: () => {
    registerTracker.state.retryCount += 1;
    registerTracker.state.lastNote = "收到 retry 事件";
    registerTracker.render();
  },
});

document.getElementById("btn-register-reset").addEventListener("click", () => {
  const empty = { zipCode: "", city: "", district: "" };
  registerTracker.state.value = empty;
  registerTracker.state.lastNote = "父頁面已重設為空值（不觸發 change）";
  registerSelector.setValue(empty);
  registerTracker.render();
});

document.getElementById("btn-register-validate").addEventListener("click", () => {
  const val = registerTracker.state.value;
  const complete = Boolean(val.zipCode && val.city && val.district);
  registerTracker.state.lastNote = complete
    ? `表單驗證通過：${val.zipCode} ${val.city}${val.district}`
    : "表單驗證失敗：請完整填寫郵遞區號、縣市與行政區";
  registerTracker.render();
});

// 2. 修改會員資料表單（帶入原會員有效地址）
const memberAddress = { zipCode: "244", city: "新北市", district: "林口區" };
const profileTracker = createStateTracker("profile-state", memberAddress);
const profileSelector = new AddressSelector({
  container: document.getElementById("profile-selector"),
  store,
  value: memberAddress,
  idPrefix: "profile-addr",
  onChange: (val) => {
    profileTracker.state.value = val;
    profileTracker.state.changeCount += 1;
    profileTracker.state.lastNote = "收到 change 事件";
    profileTracker.render();
  },
  onRetry: () => {
    profileTracker.state.retryCount += 1;
    profileTracker.render();
  },
});

document.getElementById("btn-profile-restore").addEventListener("click", () => {
  profileTracker.state.value = { ...memberAddress };
  profileTracker.state.lastNote = "已還原原會員資料（不觸發 change）";
  profileSelector.setValue(memberAddress);
  profileTracker.render();
});

document.getElementById("btn-profile-reset").addEventListener("click", () => {
  const empty = { zipCode: "", city: "", district: "" };
  profileTracker.state.value = empty;
  profileTracker.state.lastNote = "父頁面已重設為空值（不觸發 change）";
  profileSelector.setValue(empty);
  profileTracker.render();
});

// 3. 無效初始值示範
const invalidInit = { zipCode: "244", city: "臺北市", district: "松山區" };
const invalidTracker = createStateTracker("invalid-initial-state", invalidInit);
const invalidSelector = new AddressSelector({
  container: document.getElementById("invalid-initial-selector"),
  store,
  value: invalidInit,
  idPrefix: "invalid-init-addr",
  onChange: (val) => {
    invalidTracker.state.value = val;
    invalidTracker.state.changeCount += 1;
    invalidTracker.state.lastNote = "初始地址無效，已自動清空並通知一次 change";
    invalidTracker.render();
  },
});

document.getElementById("btn-reapply-invalid").addEventListener("click", () => {
  invalidTracker.state.value = { ...invalidInit };
  invalidTracker.state.lastNote = "重新傳入無效初始值，等待驗證…";
  invalidTracker.render();
  invalidSelector.setValue(invalidInit);
});

// 4. 雙表單 A / B 與停用 / 唯讀
const formAInit = { zipCode: "", city: "", district: "" };
const formATracker = createStateTracker("form-a-state", formAInit);
new AddressSelector({
  container: document.getElementById("form-a-selector"),
  store,
  value: formAInit,
  idPrefix: "form-a-addr",
  onChange: (val) => {
    formATracker.state.value = val;
    formATracker.state.changeCount += 1;
    formATracker.state.lastNote = "表單 A 已更新";
    formATracker.render();
  },
});

const formBInit = { zipCode: "", city: "", district: "" };
const formBTracker = createStateTracker("form-b-state", formBInit);
new AddressSelector({
  container: document.getElementById("form-b-selector"),
  store,
  value: formBInit,
  idPrefix: "form-b-addr",
  onChange: (val) => {
    formBTracker.state.value = val;
    formBTracker.state.changeCount += 1;
    formBTracker.state.lastNote = "表單 B 已更新";
    formBTracker.render();
  },
});

new AddressSelector({
  container: document.getElementById("disabled-selector"),
  store,
  value: { zipCode: "220", city: "新北市", district: "板橋區" },
  disabled: true,
  idPrefix: "disabled-addr",
});

new AddressSelector({
  container: document.getElementById("readonly-selector"),
  store,
  value: { zipCode: "105", city: "臺北市", district: "松山區" },
  readonly: true,
  idPrefix: "readonly-addr",
});

// 應用內分頁切換（共用同一份 AddressStore）
const tabButtons = Array.from(document.querySelectorAll(".tab-btn"));
const viewPanels = {
  register: document.getElementById("view-register"),
  profile: document.getElementById("view-profile"),
  multi: document.getElementById("view-multi"),
};

for (const btn of tabButtons) {
  btn.addEventListener("click", () => {
    const target = btn.dataset.tab;
    for (const other of tabButtons) {
      const active = other === btn;
      other.classList.toggle("is-active", active);
      other.setAttribute("aria-selected", String(active));
    }
    for (const [key, panel] of Object.entries(viewPanels)) {
      panel.hidden = key !== target;
    }
  });
}

// 模擬連線失敗開關與頁面重整按鈕
document.getElementById("toggle-simulate-error").addEventListener("change", (event) => {
  simulateNetworkError = event.target.checked;
});

document.getElementById("btn-reload-page").addEventListener("click", () => {
  window.location.reload();
});

// 首次載入縣市選單（所有表單與分頁共用此一次請求）
renderApiDiagnostics();
store.loadCities().catch(() => {
  // 錯誤已由各組件顯示「連線錯誤，請重新載入」與重試按鈕
});
