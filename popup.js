let lastPayload = null;

async function sendToActiveTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url.includes("facebook.com/marketplace")) {
    updateStatus("Error: Debes estar en facebook.com/marketplace");
    return null;
  }
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tab.id, message, (response) => {
      if (chrome.runtime.lastError) {
        updateStatus("Recarga la pestaña de Facebook e intenta de nuevo.");
        resolve(null);
      } else {
        resolve({ response, tabUrl: tab.url });
      }
    });
  });
}

function updateStatus(text) {
  document.getElementById("status").textContent = text;
}

function renderResult(result) {
  if (!result || !result.response) return;
  const { response, tabUrl } = result;

  lastPayload = {
    source: "Facebook Marketplace",
    search_url: tabUrl,
    scraped_at: new Date().toISOString(),
    total_items: response.count,
    items: response.data
  };

  document.getElementById("output").value = JSON.stringify(lastPayload, null, 2);
  document.getElementById("btnDesc").disabled = response.count === 0;
  updateStatus(`Extraídas ${response.count} publicaciones. Pulsa "+ Extraer descripciones" si las necesitas.`);
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === "PROGRESS") {
    updateStatus(`Leyendo descripción ${msg.current}/${msg.total}: ${msg.title.slice(0, 22)}...`);
  }
});

document.getElementById("btnScrape").addEventListener("click", async () => {
  updateStatus("Extrayendo elementos visibles...");
  const result = await sendToActiveTab({ action: "SCRAPE" });
  renderResult(result);
});

document.getElementById("btnScroll").addEventListener("click", async () => {
  updateStatus("Haciendo scroll para cargar más...");
  const result = await sendToActiveTab({ action: "AUTO_SCROLL", steps: 3, delay: 1600 });
  renderResult(result);
});

document.getElementById("btnDesc").addEventListener("click", () => {
  if (!lastPayload || !lastPayload.items.length) return;

  const maxItems = parseInt(document.getElementById("maxDesc").value, 10) || 15;
  const subset = lastPayload.items.slice(0, maxItems);
  const rest = lastPayload.items.slice(maxItems);

  const btnDesc = document.getElementById("btnDesc");
  btnDesc.disabled = true;
  updateStatus(`Abriendo fichas en segundo plano (0/${subset.length})...`);

  chrome.runtime.sendMessage(
    { action: "FETCH_DESCRIPTIONS", items: subset, concurrency: 2 },
    (res) => {
      btnDesc.disabled = false;
      if (res && res.status === "ok") {
        lastPayload.items = [...res.data, ...rest];
        document.getElementById("output").value = JSON.stringify(lastPayload, null, 2);
        updateStatus(`¡Listo! Descripciones añadidas a ${res.data.length} publicaciones.`);
      } else {
        updateStatus("Error al leer descripciones.");
      }
    }
  );
});

document.getElementById("btnCopy").addEventListener("click", async () => {
  const text = document.getElementById("output").value;
  if (!text) return;
  await navigator.clipboard.writeText(text);
  updateStatus("JSON con descripciones copiado al portapapeles.");
});

document.getElementById("btnDownload").addEventListener("click", () => {
  if (!lastPayload) return;
  const blob = new Blob([JSON.stringify(lastPayload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `marketplace_full_${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
});
