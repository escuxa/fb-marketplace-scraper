const DEFAULT_CONFIG = {
  cfgMaxItems: 0,
  cfgWorkers: 3,
  cfgAutoScroll: true,
  cfgScrollSteps: 3,
  f_meta: true,
  f_id: true,
  f_title: true,
  f_price: true,
  f_condition: true,
  f_location: true,
  f_description: true,
  f_seller: true,
  f_url: true,
  f_image: false
};

let currentConfig = { ...DEFAULT_CONFIG };
let currentScrapeState = null;
let isConfigOpen = false;

function readConfigFromDOM() {
  const cfg = {};
  Object.keys(DEFAULT_CONFIG).forEach((key) => {
    const el = document.getElementById(key);
    if (!el) return;
    if (el.type === "checkbox") {
      cfg[key] = el.checked;
    } else {
      const parsed = parseInt(el.value, 10);
      cfg[key] = Number.isNaN(parsed) ? DEFAULT_CONFIG[key] : parsed;
    }
  });
  // Acota workers entre 1 y 5
  cfg.cfgWorkers = Math.min(5, Math.max(1, cfg.cfgWorkers));
  cfg.cfgMaxItems = Math.max(0, cfg.cfgMaxItems);
  return cfg;
}

function applyConfigToDOM(cfg) {
  Object.keys(DEFAULT_CONFIG).forEach((key) => {
    const el = document.getElementById(key);
    if (!el) return;
    if (el.type === "checkbox") el.checked = cfg[key];
    else el.value = cfg[key];
  });
}

function formatPayload(state, cfg) {
  if (!state || !Array.isArray(state.items) || state.items.length === 0) {
    return null;
  }

  const filteredItems = state.items.map((item) => {
    const obj = {};
    if (cfg.f_id) obj.id = item.id;
    if (cfg.f_title) obj.title = item.title;
    if (cfg.f_price) {
      obj.price = item.price;
      if (item.original_price) obj.original_price = item.original_price;
    }
    if (cfg.f_condition) obj.condition = item.condition;
    if (cfg.f_location) obj.location = item.location;
    if (cfg.f_description) obj.description = item.description;
    if (cfg.f_seller) obj.seller = item.seller;
    if (cfg.f_url) obj.url = item.url;
    if (cfg.f_image) obj.image = item.image;
    return obj;
  });

  if (cfg.f_meta) {
    return {
      source: "Facebook Marketplace",
      search_url: state.searchUrl || "",
      scraped_at: state.scrapedAt || new Date().toISOString(),
      total_items: filteredItems.length,
      items: filteredItems
    };
  }

  return filteredItems;
}

function renderMainUI(state, cfg) {
  const statusEl = document.getElementById("status");
  const btnRun = document.getElementById("btnRun");
  const outputEl = document.getElementById("output");
  const progressWrap = document.getElementById("progressWrap");
  const progressFill = document.getElementById("progressFill");

  if (!state) return;

  statusEl.textContent = state.statusText || "Listo.";

  if (state.status === "running") {
    btnRun.textContent = "Detener extracción";
    btnRun.classList.add("danger");
    progressWrap.classList.remove("hidden");

    if (state.phase === 2 && state.totalCount > 0) {
      const pct = Math.round((state.completedCount / state.totalCount) * 100);
      progressFill.style.width = `${pct}%`;
    } else {
      progressFill.style.width = "15%";
    }
  } else {
    btnRun.textContent = "Extraer Marketplace";
    btnRun.classList.remove("danger");
    progressWrap.classList.add("hidden");
    progressFill.style.width = "0%";
  }

  const payload = formatPayload(state, cfg);
  if (payload) {
    const prevScroll = outputEl.scrollTop;
    outputEl.value = JSON.stringify(payload, null, 2);
    outputEl.scrollTop = prevScroll;
  } else {
    outputEl.value = "";
  }
}

// Alterna entre Vista Principal y Vista de Configuración de forma excluyente
document.getElementById("btnToggleView").addEventListener("click", () => {
  isConfigOpen = !isConfigOpen;
  const mainView = document.getElementById("mainView");
  const configView = document.getElementById("configView");
  const btnToggle = document.getElementById("btnToggleView");
  const headerTitle = document.getElementById("headerTitle");

  if (isConfigOpen) {
    mainView.classList.add("hidden");
    configView.classList.remove("hidden");
    btnToggle.textContent = "← Volver";
    headerTitle.textContent = "Configuración";
  } else {
    configView.classList.add("hidden");
    mainView.classList.remove("hidden");
    btnToggle.textContent = "⚙ Config";
    headerTitle.textContent = "Marketplace AI Scraper";
  }
});

// Restaura estado y configuración apenas se abre el popup
chrome.storage.local.get({ config: DEFAULT_CONFIG, scrapeState: null }, (res) => {
  currentConfig = { ...DEFAULT_CONFIG, ...res.config };
  currentScrapeState = res.scrapeState;
  applyConfigToDOM(currentConfig);
  renderMainUI(currentScrapeState, currentConfig);
});

// Escucha cambios en vivo mientras background.js construye el JSON
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.scrapeState) {
    currentScrapeState = changes.scrapeState.newValue;
    renderMainUI(currentScrapeState, currentConfig);
  }
  if (changes.config) {
    currentConfig = { ...DEFAULT_CONFIG, ...changes.config.newValue };
    renderMainUI(currentScrapeState, currentConfig);
  }
});

// Guarda configuración al cambiar cualquier switch o input numérico
document.querySelectorAll("#configView input").forEach((input) => {
  input.addEventListener("change", () => {
    currentConfig = readConfigFromDOM();
    applyConfigToDOM(currentConfig);
    chrome.storage.local.set({ config: currentConfig });
    renderMainUI(currentScrapeState, currentConfig);
  });
});

// Botón principal: inicia (reiniciando el JSON anterior) o detiene la extracción
document.getElementById("btnRun").addEventListener("click", async () => {
  if (currentScrapeState && currentScrapeState.status === "running") {
    chrome.runtime.sendMessage({ action: "STOP_SCRAPE" });
    return;
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url || !tab.url.includes("facebook.com/marketplace")) {
    document.getElementById("status").textContent = "Error: Debes estar en facebook.com/marketplace";
    return;
  }

  currentConfig = readConfigFromDOM();
  await chrome.storage.local.set({ config: currentConfig });

  chrome.runtime.sendMessage({
    action: "START_SCRAPE",
    tabId: tab.id,
    tabUrl: tab.url,
    config: currentConfig
  });
});

document.getElementById("btnCopy").addEventListener("click", async () => {
  const text = document.getElementById("output").value;
  if (!text) return;
  await navigator.clipboard.writeText(text);
  document.getElementById("status").textContent = "JSON copiado al portapapeles.";
});

document.getElementById("btnDownload").addEventListener("click", () => {
  const text = document.getElementById("output").value;
  if (!text) return;
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `marketplace_${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
});
