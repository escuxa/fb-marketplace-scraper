const DEFAULT_CONFIG = {
  cfgAutoScroll: true,
  cfgScrollSteps: 3,
  cfgFetchDesc: true,
  f_meta: true,
  f_id: true,
  f_title: true,
  f_price: true,
  f_location: true,
  f_description: true,
  f_url: true,
  f_image: false
};

let currentConfig = { ...DEFAULT_CONFIG };
let currentScrapeState = null;

function readConfigFromDOM() {
  const cfg = {};
  Object.keys(DEFAULT_CONFIG).forEach((key) => {
    const el = document.getElementById(key);
    if (!el) return;
    cfg[key] = el.type === "checkbox" ? el.checked : parseInt(el.value, 10) || DEFAULT_CONFIG[key];
  });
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
    if (cfg.f_location) obj.location = item.location;
    if (cfg.f_description) {
      if (item.condition) obj.condition = item.condition;
      obj.description = item.description ?? "";
    }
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

function renderUI(state, cfg) {
  const statusEl = document.getElementById("status");
  const btnRun = document.getElementById("btnRun");
  const outputEl = document.getElementById("output");

  if (!state) return;

  statusEl.textContent = state.statusText || "Listo.";

  if (state.status === "running") {
    btnRun.textContent = "Detener extracción";
    btnRun.classList.add("danger");
  } else {
    btnRun.textContent = "Extraer Marketplace";
    btnRun.classList.remove("danger");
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

// Carga inicial al abrir el popup (restaura el JSON aunque lo hayas cerrado)
chrome.storage.local.get({ config: DEFAULT_CONFIG, scrapeState: null }, (res) => {
  currentConfig = { ...DEFAULT_CONFIG, ...res.config };
  currentScrapeState = res.scrapeState;
  applyConfigToDOM(currentConfig);
  renderUI(currentScrapeState, currentConfig);
});

// Actualización en tiempo real mientras background.js va llenando el JSON
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.scrapeState) {
    currentScrapeState = changes.scrapeState.newValue;
    renderUI(currentScrapeState, currentConfig);
  }
  if (changes.config) {
    currentConfig = { ...DEFAULT_CONFIG, ...changes.config.newValue };
    renderUI(currentScrapeState, currentConfig);
  }
});

// Guardar cambios de switches al instante y refrescar JSON
document.querySelectorAll("#configPanel input").forEach((input) => {
  input.addEventListener("change", () => {
    currentConfig = readConfigFromDOM();
    chrome.storage.local.set({ config: currentConfig });
    renderUI(currentScrapeState, currentConfig);
  });
});

document.getElementById("btnToggleConfig").addEventListener("click", () => {
  document.getElementById("configPanel").classList.toggle("open");
});

// Único botón principal: inicia o detiene el scraping en segundo plano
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

document.getElementById("btnClear").addEventListener("click", () => {
  chrome.runtime.sendMessage({ action: "CLEAR_STATE" });
});
