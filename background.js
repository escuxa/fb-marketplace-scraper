let abortRequested = false;

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "START_SCRAPE") {
    abortRequested = false;
    runFullPipeline(request.tabId, request.tabUrl, request.config);
    sendResponse({ started: true });
  } else if (request.action === "STOP_SCRAPE") {
    abortRequested = true;
    sendResponse({ stopping: true });
  } else if (request.action === "CLEAR_STATE") {
    abortRequested = true;
    chrome.storage.local.set({
      scrapeState: {
        status: "idle",
        statusText: "Listo. Abre Marketplace y pulsa Extraer.",
        searchUrl: "",
        scrapedAt: "",
        items: [],
        completedDesc: 0,
        totalDesc: 0
      }
    });
    sendResponse({ cleared: true });
  }
  return true;
});

async function updateState(patch) {
  const { scrapeState = {} } = await chrome.storage.local.get("scrapeState");
  const nextState = { ...scrapeState, ...patch };
  await chrome.storage.local.set({ scrapeState: nextState });
  return nextState;
}

async function runFullPipeline(tabId, tabUrl, config) {
  const scrapedAt = new Date().toISOString();

  await updateState({
    status: "running",
    statusText: config.cfgAutoScroll
      ? `Haciendo auto-scroll (${config.cfgScrollSteps} pasos)...`
      : "Extrayendo publicaciones visibles...",
    searchUrl: tabUrl,
    scrapedAt,
    items: [],
    completedDesc: 0,
    totalDesc: 0
  });

  try {
    // Paso 1: Auto-scroll (si está activo) y extracción de la cuadrícula
    const gridResponse = await sendMessageToTab(tabId, {
      action: config.cfgAutoScroll ? "AUTO_SCROLL" : "SCRAPE",
      steps: config.cfgScrollSteps || 3,
      delay: 1500
    });

    if (!gridResponse || !gridResponse.data) {
      await updateState({
        status: "error",
        statusText: "Error: Recarga la pestaña de Facebook Marketplace e intenta de nuevo."
      });
      return;
    }

    const items = gridResponse.data;

    if (items.length === 0) {
      await updateState({
        status: "done",
        statusText: "No se encontraron publicaciones en esta vista.",
        items: []
      });
      return;
    }

    // Guarda inmediatamente todos los ítems de la cuadrícula en storage
    if (!config.cfgFetchDesc || abortRequested) {
      await updateState({
        status: "done",
        statusText: `¡Listo! ${items.length} publicaciones extraídas.`,
        items
      });
      return;
    }

    // Paso 2: Extraer descripciones de TODOS los ítems sin límite
    const total = items.length;
    let completed = 0;
    let nextIndex = 0;
    const concurrency = 2;

    await updateState({
      status: "running",
      statusText: `Leyendo descripciones: 0 / ${total} completadas...`,
      items,
      completedDesc: 0,
      totalDesc: total
    });

    async function worker() {
      while (nextIndex < total && !abortRequested) {
        const idx = nextIndex++;
        const currentItem = items[idx];

        // Mantiene activo el Service Worker en extracciones largas
        chrome.runtime.getPlatformInfo(() => {});

        const details = await scrapeSingleItemTab(currentItem.url);

        if (abortRequested) break;

        items[idx] = {
          ...currentItem,
          condition: details.condition,
          description: details.description
        };

        completed++;

        // Actualiza el JSON en storage de forma incremental tras cada ficha leída
        await updateState({
          status: "running",
          statusText: `Leyendo descripciones: ${completed} / ${total} completadas...`,
          items: [...items],
          completedDesc: completed,
          totalDesc: total
        });

        const jitter = 750 + Math.floor(Math.random() * 650);
        await new Promise((r) => setTimeout(r, jitter));
      }
    }

    const workers = Array.from({ length: Math.min(concurrency, total) }, () => worker());
    await Promise.all(workers);

    await updateState({
      status: "done",
      statusText: abortRequested
        ? `Detenido. Se guardaron ${items.length} ítems (${completed} con descripción).`
        : `¡Completado! ${total} publicaciones con descripción extraídas.`,
      items: [...items],
      completedDesc: completed,
      totalDesc: total
    });
  } catch (err) {
    await updateState({
      status: "error",
      statusText: `Error: ${err.message || "Fallo inesperado"}`
    });
  }
}

function sendMessageToTab(tabId, message) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        resolve(null);
      } else {
        resolve(response);
      }
    });
  });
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

      const timeout = setTimeout(() => {
        finish({ description: "", condition: "" });
      }, 13000);

      const onUpdated = async (updatedTabId, changeInfo) => {
        if (updatedTabId === tabId && changeInfo.status === "complete") {
          // Espera a que React hidrate el contenido de la ficha
          await new Promise((r) => setTimeout(r, 1400));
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

// Función inyectada en cada ficha individual; espera 250ms tras pulsar "Ver más"
async function extractDetailsFromItemDOM() {
  const clickables = document.querySelectorAll('div[role="button"], span[role="button"]');
  let clickedMore = false;

  clickables.forEach((el) => {
    const txt = (el.innerText || "").trim().toLowerCase();
    if (txt === "ver más" || txt === "see more") {
      el.click();
      clickedMore = true;
    }
  });

  if (clickedMore) {
    await new Promise((r) => setTimeout(r, 250));
  }

  let description = "";
  let condition = "";
  const headers = Array.from(document.querySelectorAll("span, h2, h3"));

  for (const el of headers) {
    const label = (el.innerText || "").trim().toLowerCase();

    if ((label === "descripción" || label === "description") && !description) {
      let container = el.parentElement;
      for (let i = 0; i < 4 && container; i++) {
        const rawText = (container.innerText || "").trim();
        const cleaned = rawText.replace(/^(descripción|description)\s*/i, "").trim();
        if (cleaned.length > 3 && cleaned.length < 4000) {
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

  if (!description) {
    const metaDesc = document.querySelector('meta[property="og:description"], meta[name="description"]');
    if (metaDesc && metaDesc.content) {
      description = metaDesc.content.trim();
    }
  }

  return { description, condition };
}
