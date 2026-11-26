const TOKEN_KEY = "uterm_token";
const USER_KEY = "uterm_user";

const state = {
  view: "boot",
  user: null,
  assembly: null,
  registry: [],
  detail: null,
  error: "",
  notice: "",
  scanner: null,
  scanning: false,
};

function token() {
  return localStorage.getItem(TOKEN_KEY);
}

function saveSession(data) {
  localStorage.setItem(TOKEN_KEY, data.access_token);
  localStorage.setItem(USER_KEY, JSON.stringify({ username: data.username, full_name: data.full_name }));
}

function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData) && options.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  if (token()) headers.Authorization = `Bearer ${token()}`;
  const res = await fetch(path, { ...options, headers });
  if (res.status === 401) {
    clearSession();
    state.user = null;
    state.view = "login";
    render();
    throw new Error("Требуется авторизация");
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { detail: text };
  }
  if (!res.ok) {
    const detail = data && data.detail ? data.detail : "Ошибка запроса";
    throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
  }
  return data;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function shortCode(code) {
  const value = String(code || "");
  if (value.length <= 42) return value;
  return `${value.slice(0, 22)}…${value.slice(-14)}`;
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return date.toLocaleString("ru-RU");
}

function toast(message) {
  state.notice = message;
  document.querySelector(".toast")?.remove();
  const root = document.getElementById("app");
  if (!root) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.remove();
    if (state.notice === message) state.notice = "";
  }, 2600);
}

async function stopScanner() {
  if (state.scanner) {
    try {
      await state.scanner.stop();
      await state.scanner.clear();
    } catch {
      /* camera already stopped */
    }
    state.scanner = null;
    state.scanning = false;
  }
}

async function startScanner(onCode) {
  await stopScanner();
  const formats = [];
  if (window.Html5QrcodeSupportedFormats) {
    formats.push(Html5QrcodeSupportedFormats.QR_CODE, Html5QrcodeSupportedFormats.DATA_MATRIX);
  }
  const scanner = new Html5Qrcode("reader");
  state.scanner = scanner;
  state.scanning = true;
  const config = {
    fps: 12,
    qrbox: { width: 250, height: 250 },
    aspectRatio: 1,
    experimentalFeatures: { useBarCodeDetectorIfSupported: true },
  };
  if (formats.length) config.formatsToSupport = formats;

  let last = "";
  let lastAt = 0;
  await scanner.start(
    { facingMode: "environment" },
    config,
    (decoded) => {
      const now = Date.now();
      if (decoded === last && now - lastAt < 1500) return;
      last = decoded;
      lastAt = now;
      if (navigator.vibrate) navigator.vibrate(40);
      onCode(decoded);
    }
  );
}

function logo() {
  return `<img src="/static/img/logo.jpg" alt="Ю-Терм" />`;
}

function renderLogin() {
  return `
    <section class="screen">
      <div class="brand">${logo()}
        <div>
          <h1>Ю-Терм. Маркировка</h1>
          <p>Сборка коробок по кодам Честный ЗНАК</p>
        </div>
      </div>
      <div class="card">
        <form id="login-form">
          <label>Логин</label>
          <input name="username" autocomplete="username" required />
          <label>Пароль</label>
          <input name="password" type="password" autocomplete="current-password" required />
          <button class="btn btn-primary" type="submit">Войти</button>
          <div class="error">${escapeHtml(state.error)}</div>
        </form>
      </div>
    </section>
  `;
}

function renderHome() {
  const name = state.user?.full_name || state.user?.username || "";
  return `
    <section class="screen">
      <div class="topbar">
        ${logo()}
        <div class="user-chip">${escapeHtml(name)}<br /><button class="btn btn-ghost" id="logout" style="margin-top:6px;padding:8px 10px;font-size:13px">Выйти</button></div>
      </div>
      <div class="hero">
        <h2>Сборка маркировки</h2>
        <p>Считайте QR коробки, затем Data Matrix каждого товара.</p>
      </div>
      <div class="actions">
        <button class="menu-btn" id="go-scan">
          <strong>Начать сборку коробки</strong>
          <span>Камера смартфона, коды Честный ЗНАК</span>
        </button>
        <button class="menu-btn" id="go-registry">
          <strong>Реестр собранных коробок</strong>
          <span>Номер коробки и перечень кодов</span>
        </button>
      </div>
    </section>
  `;
}

function renderScanBox() {
  return `
    <section class="screen">
      <div class="topbar">
        ${logo()}
        <div>
          <h1 style="font-size:18px">Скан коробки</h1>
          <p class="user-chip">Наведите камеру на QR коробки</p>
        </div>
      </div>
      <div class="scanner"><div id="reader"></div></div>
      <p class="hint">Если камера не открылась, разрешите доступ в браузере. На iPhone нужен HTTPS.</p>
      <form class="manual" id="manual-box">
        <label>Или введите код коробки вручную</label>
        <input name="code" placeholder="Код коробки" />
        <button class="btn btn-primary" type="submit">Начать сборку</button>
      </form>
      <button class="btn btn-ghost" id="back-home">Назад</button>
      <div class="error">${escapeHtml(state.error)}</div>
    </section>
  `;
}

function renderScanItems() {
  const assembly = state.assembly;
  const items = [...(assembly?.items || [])].reverse();
  return `
    <section class="screen">
      <div class="topbar">
        ${logo()}
        <div>
          <h1 style="font-size:18px">Сборка коробки</h1>
          <p class="user-chip">${escapeHtml(shortCode(assembly?.box_code))}</p>
        </div>
      </div>
      <div class="stat">
        <span>Товаров в коробке</span>
        <b>${assembly?.items_count || 0}</b>
      </div>
      <div class="scanner"><div id="reader"></div></div>
      <p class="hint">Считывайте Data Matrix с каждой единицы товара.</p>
      <form class="manual" id="manual-item">
        <label>Или введите код товара</label>
        <input name="code" placeholder="Код Data Matrix" />
        <button class="btn btn-primary" type="submit">Добавить</button>
      </form>
      <ul class="code-list">
        ${items.map((item) => `<li>${escapeHtml(item.product_code)}<div class="meta">${escapeHtml(formatDate(item.scanned_at))}</div></li>`).join("") || `<li class="empty">Пока нет товаров</li>`}
      </ul>
      <button class="btn btn-primary" id="complete">Завершить сборку</button>
      <button class="btn btn-ghost" id="back-home">На главную</button>
      <div class="error">${escapeHtml(state.error)}</div>
    </section>
  `;
}

function renderRegistry() {
  const rows = state.registry || [];
  return `
    <section class="screen">
      <div class="topbar">
        ${logo()}
        <div>
          <h1 style="font-size:18px">Реестр</h1>
          <p class="user-chip">Завершённые коробки</p>
        </div>
      </div>
      ${rows.length ? rows.map((row) => `
        <button class="registry-item" data-id="${row.id}">
          <span class="badge">${row.items_count} шт.</span>
          <div class="title">${escapeHtml(row.box_code)}</div>
          <div class="meta">${escapeHtml(formatDate(row.completed_at))} · ${escapeHtml(row.assembler)}</div>
        </button>
      `).join("") : `<div class="card empty">Пока нет завершённых сборок</div>`}
      <button class="btn btn-ghost" id="back-home">Назад</button>
    </section>
  `;
}

function renderDetail() {
  const detail = state.detail;
  const items = detail?.items || [];
  return `
    <section class="screen">
      <div class="topbar">
        ${logo()}
        <div>
          <h1 style="font-size:18px">Коробка</h1>
          <p class="user-chip">${escapeHtml(shortCode(detail?.box_code))}</p>
        </div>
      </div>
      <div class="card">
        <div class="stat">
          <span>Кодов в реестре</span>
          <b>${detail?.items_count || 0}</b>
        </div>
        <p class="meta">Сборщик: ${escapeHtml(detail?.assembler || "")}</p>
        <p class="meta">Завершено: ${escapeHtml(formatDate(detail?.completed_at))}</p>
        <p class="hint">Полный код коробки:</p>
        <p style="word-break:break-all;font-size:13px">${escapeHtml(detail?.box_code)}</p>
      </div>
      <ul class="code-list">
        ${items.map((item, index) => `<li>${index + 1}. ${escapeHtml(item.product_code)}</li>`).join("")}
      </ul>
      <a class="btn btn-primary" style="text-align:center;text-decoration:none" href="/api/registry/${detail.id}/export.csv" id="export-csv">Скачать CSV</a>
      <button class="btn btn-ghost" id="back-registry">К реестру</button>
    </section>
  `;
}

function render() {
  const root = document.getElementById("app");
  const views = {
    login: renderLogin,
    home: renderHome,
    scanBox: renderScanBox,
    scanItems: renderScanItems,
    registry: renderRegistry,
    detail: renderDetail,
  };
  root.innerHTML = (views[state.view] || renderHome)();
  if (state.notice) {
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = state.notice;
    root.appendChild(el);
  }
  bind();
}

function bind() {
  const loginForm = document.getElementById("login-form");
  if (loginForm) {
    loginForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      state.error = "";
      const form = new FormData(loginForm);
      try {
        const data = await api("/api/login", {
          method: "POST",
          body: JSON.stringify({ username: form.get("username"), password: form.get("password") }),
        });
        saveSession(data);
        state.user = { username: data.username, full_name: data.full_name };
        state.view = "home";
        render();
      } catch (err) {
        state.error = err.message;
        render();
      }
    });
  }

  const logout = document.getElementById("logout");
  if (logout) logout.addEventListener("click", async () => {
    await stopScanner();
    clearSession();
    state.user = null;
    state.view = "login";
    render();
  });

  const goScan = document.getElementById("go-scan");
  if (goScan) goScan.addEventListener("click", () => {
    state.error = "";
    state.view = "scanBox";
    render();
  });

  const goRegistry = document.getElementById("go-registry");
  if (goRegistry) goRegistry.addEventListener("click", loadRegistry);

  const backHome = document.getElementById("back-home");
  if (backHome) backHome.addEventListener("click", async () => {
    await stopScanner();
    state.error = "";
    state.view = "home";
    render();
  });

  const backRegistry = document.getElementById("back-registry");
  if (backRegistry) backRegistry.addEventListener("click", loadRegistry);

  const manualBox = document.getElementById("manual-box");
  if (manualBox) {
    manualBox.addEventListener("submit", (event) => {
      event.preventDefault();
      const code = new FormData(manualBox).get("code");
      startBox(code);
    });
  }

  const manualItem = document.getElementById("manual-item");
  if (manualItem) {
    manualItem.addEventListener("submit", (event) => {
      event.preventDefault();
      const code = new FormData(manualItem).get("code");
      addItem(code);
      manualItem.reset();
    });
  }

  const complete = document.getElementById("complete");
  if (complete) complete.addEventListener("click", finishAssembly);

  document.querySelectorAll(".registry-item").forEach((btn) => {
    btn.addEventListener("click", () => openDetail(Number(btn.dataset.id)));
  });

  const exportCsv = document.getElementById("export-csv");
  if (exportCsv) {
    exportCsv.addEventListener("click", async (event) => {
      event.preventDefault();
      const res = await fetch(exportCsv.getAttribute("href"), {
        headers: { Authorization: `Bearer ${token()}` },
      });
      if (!res.ok) {
        toast("Не удалось скачать файл");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `box_${state.detail.id}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  if (state.view === "scanBox" || state.view === "scanItems") {
    const handler = state.view === "scanBox" ? startBox : addItem;
    queueMicrotask(() => ensureScanner(handler));
  }
}

async function ensureScanner(onCode) {
  if (!document.getElementById("reader")) return;
  try {
    await startScanner(onCode);
  } catch {
    state.error = "Не удалось открыть камеру. Разрешите доступ или введите код вручную. На телефоне нужен HTTPS.";
    const err = document.querySelector(".error");
    if (err) err.textContent = state.error;
  }
}

async function startBox(code) {
  if (!code) return;
  state.error = "";
  try {
    const assembly = await api("/api/assemblies/start", {
      method: "POST",
      body: JSON.stringify({ box_code: String(code).trim() }),
    });
    state.assembly = assembly;
    await stopScanner();
    state.view = "scanItems";
    render();
    toast("Коробка принята, сканируйте товары");
  } catch (err) {
    state.error = err.message;
    render();
  }
}

async function addItem(code) {
  if (!code || !state.assembly) return;
  state.error = "";
  try {
    state.assembly = await api(`/api/assemblies/${state.assembly.id}/items`, {
      method: "POST",
      body: JSON.stringify({ product_code: String(code).trim() }),
    });
    await stopScanner();
    render();
    toast("Товар добавлен");
  } catch (err) {
    state.error = err.message;
    await stopScanner();
    render();
  }
}

async function finishAssembly() {
  if (!state.assembly) return;
  if (!confirm("Завершить сборку этой коробки?")) return;
  try {
    const done = await api(`/api/assemblies/${state.assembly.id}/complete`, { method: "POST" });
    await stopScanner();
    state.detail = done;
    state.view = "detail";
    render();
    toast("Реестр сформирован");
  } catch (err) {
    state.error = err.message;
    render();
  }
}

async function loadRegistry() {
  await stopScanner();
  try {
    state.registry = await api("/api/registry");
    state.view = "registry";
    state.error = "";
    render();
  } catch (err) {
    state.error = err.message;
    state.view = "home";
    render();
  }
}

async function openDetail(id) {
  try {
    state.detail = await api(`/api/assemblies/${id}`);
    state.view = "detail";
    render();
  } catch (err) {
    toast(err.message);
  }
}

async function boot() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/static/sw.js").catch(() => {});
  }
  if (!token()) {
    state.view = "login";
    render();
    return;
  }
  try {
    state.user = await api("/api/me");
    const active = await api("/api/assemblies/active");
    if (active) {
      state.assembly = active;
      state.view = "scanItems";
      render();
      return;
    }
    state.view = "home";
    render();
  } catch {
    clearSession();
    state.view = "login";
    render();
  }
}

boot();
