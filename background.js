chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "FETCH_DESCRIPTIONS") {
    fetchAllDescriptions(request.items, request.concurrency || 2)
      .then((enrichedItems) => sendResponse({ status: "ok", data: enrichedItems }))
      .catch((err) => sendResponse({ status: "error", message: err.message }));
    return true;
  }
});

async function fetchAllDescriptions(items, concurrency) {
  const results = [...items];
  let index = 0;

  async function worker() {
    while (index < results.length) {
      const currentIndex = index++;
      const item = results[currentIndex];

      // Notifica el progreso al popup si sigue abierto
      chrome.runtime.sendMessage({
        action: "PROGRESS",
        current: currentIndex + 1,
        total: results.length,
        title: item.title
      }).catch(() => {});

      const details = await scrapeSingleItemTab(item.url);
      results[currentIndex] = {
        ...item,
        description: details.description,
        condition: details.condition
      };

      // Pausa aleatoria (900ms - 1700ms) para evitar rate-limits de Meta
      const jitter = 900 + Math.floor(Math.random() * 800);
      await new Promise((r) => setTimeout(r, jitter));
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, results.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

function scrapeSingleItemTab(url) {
  return new Promise((resolve) => {
    chrome.tabs.create({ url, active: false }, (tab) => {
      if (!tab || !tab.id) {
        return resolve({ description: "", condition: "" });
      }

      const tabId = tab.id;
      let settled = false;

      const finish = (data) => {
        if (settled) return;
        settled = true;
        chrome.tabs.onUpdated.removeListener(onUpdated);
        chrome.tabs.remove(tabId).catch(() => {});
        resolve(data);
      };

      // Timeout de seguridad de 12 segundos por ficha
      const timeout = setTimeout(() => finish({ description: "Timeout al cargar", condition: "" }), 12000);

      const onUpdated = async (updatedTabId, changeInfo) => {
        if (updatedTabId === tabId && changeInfo.status === "complete") {
          // Espera 1.3s a que React hidrate la descripción
          await new Promise((r) => setTimeout(r, 1300));
          try {
            const [{ result }] = await chrome.scripting.executeScript({
              target: { tabId },
              func: extractDetailsFromItemDOM
            });
            clearTimeout(timeout);
            finish(result || { description: "", condition: "" });
          } catch (e) {
            clearTimeout(timeout);
            finish({ description: "", condition: "" });
          }
        }
      };

      chrome.tabs.onUpdated.addListener(onUpdated);
    });
  });
}

// Esta función se inyecta dentro de la página individual del artículo
function extractDetailsFromItemDOM() {
  // 1. Hace clic en "Ver más" / "See more" si la descripción está truncada
  const clickableElements = document.querySelectorAll('div[role="button"], span[role="button"]');
  clickableElements.forEach((el) => {
    const txt = (el.innerText || "").trim().toLowerCase();
    if (txt === "ver más" || txt === "see more") {
      el.click();
    }
  });

  // 2. Busca el encabezado "Descripción" / "Description" en el DOM
  let description = "";
  let condition = "";
  const headers = Array.from(document.querySelectorAll("span, h2, h3"));

  for (const el of headers) {
    const label = (el.innerText || "").trim().toLowerCase();

    if ((label === "descripción" || label === "description") && !description) {
      let container = el.parentElement;
      for (let i = 0; i < 4 && container; i++) {
        const rawText = (container.innerText || "").trim();
        // El contenedor padre suele traer "Descripción\n<texto real>"
        const cleaned = rawText.replace(/^(descripción|description)\s*/i, "").trim();
        if (cleaned.length > 5 && cleaned.length < 3500) {
          description = cleaned.replace(/\n?(ver menos|see less)$/i, "").trim();
          break;
        }
        container = container.parentElement;
      }
    }

    if ((label === "estado" || label === "condition") && !condition) {
      const parentText = (el.parentElement?.innerText || "").trim();
      const cleanedCond = parentText.replace(/^(estado|condition)\s*/i, "").trim();
      if (cleanedCond && cleanedCond.length < 60) {
        condition = cleanedCond;
      }
    }
  }

  // 3. Fallback a la etiqueta meta og:description si Facebook cambió la estructura
  if (!description) {
    const metaDesc = document.querySelector('meta[property="og:description"], meta[name="description"]');
    if (metaDesc && metaDesc.content) {
      description = metaDesc.content.trim();
    }
  }

  return { description, condition };
}
