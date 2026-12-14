let rawScrapedItems = [];
let lastSearchUrl = "";
let formattedPayload = null;

const DEFAULT_CONFIG = {
  cfgAutoScroll: true,
  cfgScrollSteps: 3,
  cfgFetchDesc: true,
  cfgMaxDesc: 15,
  f_meta: true,
  f_id: true,
  f_title: true,
  f_price: true,
  f_location: true,
  f_description: true,
  f_url: true,
  f_image: false // Apagado por defecto para ahorrar tokens en LLMs
};

// Cargar y guardar configuración en chrome.storage
function loadConfig() {
  chrome.storage.local.get(DEFAULT_CONFIG, (cfg) => {
    Object.keys(DEFAULT_CONFIG).forEach((key) => {
      const el = document.getElementById(key);
      if (!el) return;
      if (el.type === "checkbox") el.checked = cfg[key];
      else el.value = cfg[key];
    });
  });
}

function saveConfig() {
  const cfg = {};
  Object.keys(DEFAULT_CONFIG).forEach((key) => {
    const el = document.getElementById(key);
    if (!el) return;
    cfg[key] = el.type === "checkbox" ? el.checked : parseInt(el.value, 10) || DEFAULT_CONFIG[key];
  });
  chrome.storage.local.set(cfg);
  // Si ya hay datos extraídos, reconstruye el JSON al vuelo al mover cualquier switch
  if (rawScrapedItems.length > 0) {
    buildAndRenderJSON(cfg);
  }
  return cfg;
}

function getCurrentConfig() {
  const cfg = {};
  Object.keys(DEFAULT_CONFIG).forEach((key) => {
    const el = document.getElementById(key);
    cfg[key] = el.type === "checkbox" ? el.checked : parseInt(el.value, 10) || DEFAULT_CONFIG[key];
  });
  return cfg;
}

// Listeners para abrir/cerrar configuración y auto-guardar switches
document.getElementById("btnToggleConfig").addEventListener("click", () => {
  document.getElementById("configPanel").classList.toggle("open");
});

document.querySelectorAll("#configPanel input").forEach((input) => {
  input.addEventListener("change", saveConfig);
});

loadConfig();

function updateStatus(text) {
  document.getElementById("status").textContent = text;
}

async function sendToActiveTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url.includes("facebook.com/marketplace")) {
    updateStatus("Error: Debes estar en facebook.com/marketplace");
    return null;
  }
  lastSearchUrl = tab.url;
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tab.id, message, (response) => {
      if (chrome.runtime.lastError) {
        updateStatus("Recarga la pestaña de Facebook e intenta de nuevo.");
        resolve(null);
      } else {
        resolve(response);
      }
    });
  });
}

// Escucha el progreso monotónico desde background.js
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === "PROGRESS") {
    updateStatus(`Leyendo descripciones: ${msg.completed} / ${msg.total} completadas...`);
  }
});

function buildAndRenderJSON(cfg) {
  const filteredItems = rawScrapedItems.map((item) => {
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
    formattedPayload = {
      source: "Facebook Marketplace",
      search_url: lastSearchUrl,
      scraped_at: new Date().toISOString(),
      total_items: filteredItems.length,
      items: filteredItems
    };
  } else {
    formattedPayload = filteredItems;
  }

  document.getElementById("output").value = JSON.stringify(formattedPayload, null, 2);
}

// Único botón principal de extracción
document.getElementById("btnRun").addEventListener("click", async () => {
  const cfg = getCurrentConfig();
  const btnRun = document.getElementById("btnRun");
  btnRun.disabled = true;

  try {
    let response;
    if (cfg.cfgAutoScroll) {
      updateStatus(`Haciendo scroll (${cfg.cfgScrollSteps} pasos) y extrayendo...`);
      response = await sendToActiveTab({
        action: "AUTO_SCROLL",
        steps: cfg.cfgScrollSteps,
        delay: 1500
      });
    } else {
      updateStatus("Extrayendo publicaciones visibles...");
      response = await sendToActiveTab({ action: "SCRAPE" });
    }

    if (!response || !response.data) {
      btnRun.disabled = false;
      return;
    }

    rawScrapedItems = response.data;
    buildAndRenderJSON(cfg);

    if (cfg.cfgFetchDesc && rawScrapedItems.length > 0) {
      const subset = rawScrapedItems.slice(0, cfg.cfgMaxDesc);
      const rest = rawScrapedItems.slice(cfg.cfgMaxDesc);

      updateStatus(`Leyendo descripciones: 0 / ${subset.length} completadas...`);

      chrome.runtime.sendMessage(
        { action: "FETCH_DESCRIPTIONS", items: subset, concurrency: 2 },
        (res) => {
          btnRun.disabled = false;
          if (res && res.status === "ok") {
            rawScrapedItems = [...res.data, ...rest];
            buildAndRenderJSON(getCurrentConfig());
            updateStatus(`¡Listo! ${rawScrapedItems.length} ítems (${res.data.length} con descripción).`);
          } else {
            updateStatus("Publicaciones extraídas, pero falló la lectura de descripciones.");
          }
        }
      );
    } else {
      btnRun.disabled = false;
      updateStatus(`¡Listo! ${rawScrapedItems.length} publicaciones extraídas.`);
    }
  } catch (err) {
    btnRun.disabled = false;
    updateStatus("Error inesperado durante la extracción.");
  }
});

document.getElementById("btnCopy").addEventListener("click", async () => {
  const text = document.getElementById("output").value;
  if (!text) return;
  await navigator.clipboard.writeText(text);
  updateStatus("JSON copiado al portapapeles.");
});

document.getElementById("btnDownload").addEventListener("click", () => {
  if (!formattedPayload) return;
  const blob = new Blob([JSON.stringify(formattedPayload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `marketplace_${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
});
