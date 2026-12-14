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
  updateStatus(`Extraídas ${response.count} publicaciones únicas.`);
}

document.getElementById("btnScrape").addEventListener("click", async () => {
  updateStatus("Extrayendo elementos visibles...");
  const result = await sendToActiveTab({ action: "SCRAPE" });
  renderResult(result);
});

document.getElementById("btnScroll").addEventListener("click", async () => {
  updateStatus("Haciendo scroll (4 pasos) para cargar más...");
  const result = await sendToActiveTab({ action: "AUTO_SCROLL", steps: 4, delay: 1600 });
  renderResult(result);
});

document.getElementById("btnCopy").addEventListener("click", async () => {
  const text = document.getElementById("output").value;
  if (!text) return;
  await navigator.clipboard.writeText(text);
  updateStatus("JSON copiado al portapapeles. Listo para pegar en la IA.");
});

document.getElementById("btnDownload").addEventListener("click", () => {
  if (!lastPayload) return;
  const blob = new Blob([JSON.stringify(lastPayload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `marketplace_${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
});
