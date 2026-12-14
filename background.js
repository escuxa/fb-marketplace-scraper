let abortRequested = false;
const activeTabIds = new Set();
let writeQueue = Promise.resolve();

// Garantiza escrituras serializadas en chrome.storage.local (cero race conditions)
function updateStateAtomic(updater) {
  writeQueue = writeQueue.then(async () => {
    const { scrapeState = {} } = await chrome.storage.local.get("scrapeState");
    const nextState = typeof updater === "function" ? updater(scrapeState) : { ...scrapeState, ...updater };
    await chrome.storage.local.set({ scrapeState: nextState });
    return nextState;
  }).catch(() => {});
  return writeQueue;
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "START_SCRAPE") {
    abortRequested = false;
    runTwoPhaseScraper(request.tabId, request.tabUrl, request.config);
    sendResponse({ started: true });
  } else if (request.action === "STOP_SCRAPE") {
    abortRequested = true;
    // Cierra inmediatamente las pestañas que estén abiertas en segundo plano
    activeTabIds.forEach((id) => chrome.tabs.remove(id).catch(() => {}));
    activeTabIds.clear();
    sendResponse({ stopping: true });
  }
  return true;
});

async function runTwoPhaseScraper(tabId, tabUrl, config) {
  const scrapedAt = new Date().toISOString();
  const maxItems = Math.max(0, parseInt(config.cfgMaxItems, 10) || 0);
  const workerCount = Math.min(5, Math.max(1, parseInt(config.cfgWorkers, 10) || 3));

  // Reinicia el estado automáticamente al iniciar (JSON vacío durante Fase 1)
  await updateStateAtomic({
    status: "running",
    phase: 1,
    statusText: config.cfgAutoScroll
      ? `Fase 1/2: Haciendo scroll (${config.cfgScrollSteps} pasos) y recolectando enlaces...`
      : "Fase 1/2: Recolectando enlaces visibles...",
    searchUrl: tabUrl,
    scrapedAt,
    items: [],
    completedCount: 0,
    totalCount: 0
  });

  try {
    // FASE 1: Obtener únicamente los enlaces
    const linkRes = await sendMessageToTab(tabId, {
      action: "COLLECT_LINKS",
      autoScroll: config.cfgAutoScroll,
      scrollSteps: config.cfgScrollSteps || 3,
      maxItems
    });

    if (!linkRes || linkRes.status !== "ok") {
      await updateStateAtomic({
        status: "error",
        statusText: "Error: Recarga la pestaña de Facebook Marketplace e intenta de nuevo."
      });
      return;
    }

    const urls = linkRes.urls || [];
    const total = urls.length;

    if (total === 0) {
      await updateStateAtomic({
        status: "done",
        statusText: "No se encontraron publicaciones en esta página.",
        items: [],
        completedCount: 0,
        totalCount: 0
      });
      return;
    }

    if (abortRequested) {
      await updateStateAtomic({
        status: "done",
        statusText: "Extracción detenida antes de abrir publicaciones."
      });
      return;
    }

    // FASE 2: Abrir cada publicación y construir el JSON ítem por ítem
    const orderedSlots = new Array(total).fill(null);
    let nextIndex = 0;
    let completedCount = 0;

    await updateStateAtomic({
      status: "running",
      phase: 2,
      statusText: `Fase 2/2: Extrayendo fichas 0 / ${total} (${workerCount} workers)...`,
      items: [],
      completedCount: 0,
      totalCount: total
    });

    async function worker() {
      while (nextIndex < total && !abortRequested) {
        const idx = nextIndex++;
        const url = urls[idx];

        // Mantiene despierto el Service Worker
        chrome.runtime.getPlatformInfo(() => {});

        const itemData = await scrapeFullItemTab(url);

        if (abortRequested) break;

        if (itemData) {
          orderedSlots[idx] = itemData;
        }

        // Actualización atómica del contador y del JSON
        await updateStateAtomic((prev) => {
          completedCount++;
          const builtItems = orderedSlots.filter(Boolean);
          return {
            ...prev,
            status: "running",
            statusText: `Fase 2/2: Extrayendo fichas ${completedCount} / ${total}...`,
            items: builtItems,
            completedCount,
            totalCount: total
          };
        });

        // Pausa aleatoria entre 650ms y 1300ms por worker
        const jitter = 650 + Math.floor(Math.random() * 650);
        await new Promise((r) => setTimeout(r, jitter));
      }
    }

    const pool = Array.from({ length: Math.min(workerCount, total) }, () => worker());
    await Promise.all(pool);

    await updateStateAtomic((prev) => {
      const finalItems = orderedSlots.filter(Boolean);
      return {
        ...prev,
        status: "done",
        statusText: abortRequested
          ? `Detenido. ${finalItems.length} de ${total} publicaciones guardadas.`
          : `¡Listo! ${finalItems.length} publicaciones completas extraídas.`,
        items: finalItems,
        completedCount: finalItems.length,
        totalCount: total
      };
    });
  } catch (err) {
    await updateStateAtomic({
      status: "error",
      statusText: `Error inesperado: ${err.message || "Fallo en extracción"}`
    });
  }
}

function sendMessageToTab(tabId, message) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) resolve(null);
      else resolve(response);
    });
  });
}

function scrapeFullItemTab(url) {
  return new Promise((resolve) => {
    if (abortRequested) return resolve(null);

    chrome.tabs.create({ url, active: false }, (tab) => {
      if (!tab || !tab.id) return resolve(null);

      const tabId = tab.id;
      activeTabIds.add(tabId);
      let settled = false;

      const finish = (data) => {
        if (settled) return;
        settled = true;
        activeTabIds.delete(tabId);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        chrome.tabs.remove(tabId).catch(() => {});
        resolve(data);
      };

      const timeout = setTimeout(() => finish(null), 16000);

      const onUpdated = async (updatedTabId, changeInfo) => {
        if (updatedTabId === tabId && changeInfo.status === "complete") {
          try {
            const [{ result }] = await chrome.scripting.executeScript({
              target: { tabId },
              func: extractFullItemFromDOM,
              args: [url]
            });
            clearTimeout(timeout);
            finish(result || null);
          } catch (e) {
            clearTimeout(timeout);
            finish(null);
          }
        }
      };

      chrome.tabs.onUpdated.addListener(onUpdated);
    });
  });
}

// Script inyectado dentro de la página individual de cada publicación
async function extractFullItemFromDOM(canonicalUrl) {
  const idMatch = canonicalUrl.match(/\/marketplace\/item\/(\d+)/);
  const itemId = idMatch ? idMatch[1] : "";

  // 1. Espera activa hasta que React hidrate el contenedor principal
  const maxWaitMs = 9000;
  const pollInterval = 300;
  let waited = 0;
  let mainContainer = null;

  while (waited < maxWaitMs) {
    mainContainer = document.querySelector('[role="main"]') || document.body;
    const text = (mainContainer.innerText || "").trim();
    const hasPrice = /([$€£¥]|MX\$|US\$|Gratis|Free)/i.test(text);
    if (text.length > 250 && hasPrice) {
      break;
    }
    await new Promise((r) => setTimeout(r, pollInterval));
    waited += pollInterval;
  }

  // Margen breve para que terminen de montarse los botones secundarios
  await new Promise((r) => setTimeout(r, 400));

  // 2. Busca y expande cualquier botón "Ver más" / "Más" / "See more"
  const scope = document.querySelector('[role="main"]') || document.body;
  const buttons = scope.querySelectorAll('div[role="button"], span[role="button"], a[role="button"]');
  let expandedAny = false;

  buttons.forEach((btn) => {
    const raw = (btn.innerText || "").replace(/\s+/g, " ").trim().toLowerCase();
    if (/^(\.\.\.\s*)?(ver más|más|see more|more)$/i.test(raw)) {
      btn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      btn.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
      btn.click();
      expandedAny = true;
    }
  });

  if (expandedAny) {
    await new Promise((r) => setTimeout(r, 450));
  }

  // 3. Extracción de Título
  let title = "";
  const h1 = scope.querySelector("h1");
  if (h1 && h1.innerText.trim()) {
    title = h1.innerText.trim();
  } else {
    const ogTitle = document.querySelector('meta[property="og:title"]')?.content || "";
    title = ogTitle.replace(/\s*\|\s*Facebook.*$/i, "").trim();
  }

  // 4. Extracción de Precio y Precio Original
  const lines = (scope.innerText || "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const isPrice = (t) =>
    /^([$€£¥]|MX\$|US\$)\s?\d[\d,.]*$/i.test(t) ||
    /^(Gratis|Free)$/i.test(t) ||
    /^\d[\d,.]*\s?(MXN|USD)$/i.test(t);

  let price = "N/A";
  let originalPrice = null;

  for (const line of lines.slice(0, 25)) {
    if (isPrice(line)) {
      if (price === "N/A") {
        price = line;
      } else if (!originalPrice && line !== price) {
        originalPrice = line;
        break;
      }
    }
  }

  // 5. Extracción de Estado (Condition) y Descripción completa
  let condition = "";
  let description = "";

  const allNodes = Array.from(scope.querySelectorAll("span, h2, h3, div"));
  for (const node of allNodes) {
    // Evita contenedores gigantes que envuelven toda la página
    if (node.children.length > 3) continue;
    const label = (node.innerText || "").trim().toLowerCase();

    if ((label === "estado" || label === "condition") && !condition) {
      let parent = node.parentElement;
      for (let i = 0; i < 3 && parent; i++) {
        const txt = (parent.innerText || "").trim();
        const cleaned = txt.replace(/^(estado|condition)\s*/i, "").trim();
        if (cleaned && cleaned.length < 70 && cleaned.toLowerCase() !== label) {
          condition = cleaned.split("\n")[0].trim();
          break;
        }
        parent = parent.parentElement;
      }
    }

    if ((label === "descripción" || label === "description") && !description) {
      let parent = node.parentElement;
      for (let i = 0; i < 5 && parent; i++) {
        const txt = (parent.innerText || "").trim();
        const cleaned = txt
          .replace(/^(descripción|description)\s*/i, "")
          .replace(/\n?(ver menos|see less)$/i, "")
          .trim();

        // Verifica que el contenedor realmente tenga el cuerpo de la descripción
        if (cleaned.length > 4 && cleaned.length < 5000 && cleaned.toLowerCase() !== label) {
          description = cleaned;
          break;
        }
        parent = parent.parentElement;
      }
    }
  }

  // Fallback de descripción si Facebook no mostró encabezado explícito
  if (!description) {
    const descIdx = lines.findIndex((l) => /^(descripción|description)$/i.test(l));
    if (descIdx !== -1) {
      const stopWords = /^(ubicación|location|información del vendedor|seller information|enviar mensaje|send message|detalles similares)/i;
      const collected = [];
      for (let i = descIdx + 1; i < lines.length; i++) {
        if (stopWords.test(lines[i])) break;
        if (!/^(ver menos|see less)$/i.test(lines[i])) {
          collected.push(lines[i]);
        }
      }
      description = collected.join("\n").trim();
    }
  }

  if (!description) {
    const metaDesc = document.querySelector('meta[property="og:description"], meta[name="description"]');
    if (metaDesc && metaDesc.content) {
      description = metaDesc.content.trim();
    }
  }

  // 6. Ubicación
  let location = "No especificada";
  for (const line of lines) {
    if (
      /^[A-ZÁÉÍÓÚÑ][^,]{2,35},\s*[A-Z]{2,4}$/.test(line) ||
      /^(Tijuana|Mexicali|Ensenada|Tecate|Rosarito|San Luis Río Colorado)/i.test(line)
    ) {
      location = line;
      break;
    }
  }

  // 7. Vendedor
  let seller = "";
  const sellerLink = scope.querySelector('a[href*="/marketplace/profile/"]');
  if (sellerLink && sellerLink.innerText.trim()) {
    seller = sellerLink.innerText.trim().split("\n")[0].trim();
  }

  // 8. Imagen principal
  let image = document.querySelector('meta[property="og:image"]')?.content || null;
  if (!image) {
    const mainImg = scope.querySelector('img[src*="scontent"]');
    if (mainImg) image = mainImg.src;
  }

  return {
    id: itemId,
    title: title || "Sin título",
    price,
    original_price: originalPrice,
    condition: condition || "No especificado",
    location,
    description,
    seller: seller || "No especificado",
    url: canonicalUrl,
    image
  };
}
