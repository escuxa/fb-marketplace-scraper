let abortRequested = false;
const activeTabIds = new Set();
let writeQueue = Promise.resolve();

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

        chrome.runtime.getPlatformInfo(() => {});

        const itemData = await scrapeFullItemTab(url);

        if (abortRequested) break;

        if (itemData) {
          orderedSlots[idx] = itemData;
        }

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

// Parser actualizado a la estructura real de Facebook Marketplace ("Detalles" -> "Estado" -> Descripción)
async function extractFullItemFromDOM(canonicalUrl) {
  const idMatch = canonicalUrl.match(/\/marketplace\/item\/(\d+)/);
  const itemId = idMatch ? idMatch[1] : "";

  // 1. Espera activa hasta que React hidrate el contenedor principal
  const maxWaitMs = 9000;
  const pollInterval = 300;
  let waited = 0;

  while (waited < maxWaitMs) {
    const scope = document.querySelector('[role="main"]') || document.body;
    const text = (scope.innerText || "").trim();
    const hasPrice = /([$€£¥]|MX\$|US\$|Gratis|Free)/i.test(text);
    const hasDetails = /\b(detalles|details|estado|condition)\b/i.test(text);
    if (text.length > 200 && hasPrice && hasDetails) {
      break;
    }
    await new Promise((r) => setTimeout(r, pollInterval));
    waited += pollInterval;
  }

  await new Promise((r) => setTimeout(r, 350));

  const scope = document.querySelector('[role="main"]') || document.body;

  // 2. Expande cualquier botón "Ver más" / "Más" / "See more" en elementos hoja o botones
  const candidates = scope.querySelectorAll('div[role="button"], span[role="button"], a[role="button"], [tabindex="0"], span, div');
  let expandedAny = false;

  candidates.forEach((el) => {
    if (el.children.length > 1) return;
    const raw = (el.innerText || "").replace(/\s+/g, " ").trim().toLowerCase();
    if (/^(\.\.\.\s*)?(ver más|más|see more|more)$/i.test(raw)) {
      el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
      el.click();
      expandedAny = true;
    }
  });

  if (expandedAny) {
    await new Promise((r) => setTimeout(r, 450));
  }

  // 3. Línea por línea limpia del contenedor principal
  const lines = (scope.innerText || "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  // 4. Título
  let title = "";
  const h1 = scope.querySelector("h1");
  if (h1 && h1.innerText.trim()) {
    title = h1.innerText.trim();
  } else {
    const ogTitle = document.querySelector('meta[property="og:title"]')?.content || "";
    title = ogTitle.replace(/\s*\|\s*Facebook.*$/i, "").trim();
  }

  // 5. Precio y precio anterior
  const isPrice = (t) =>
    /^([$€£¥]|MX\$|US\$)\s?\d[\d,.]*$/i.test(t) ||
    /^(Gratis|Free)$/i.test(t) ||
    /^\d[\d,.]*\s?(MXN|USD)$/i.test(t);

  let price = "N/A";
  let originalPrice = null;

  for (const line of lines.slice(0, 20)) {
    if (isPrice(line)) {
      if (price === "N/A") {
        price = line;
      } else if (!originalPrice && line !== price) {
        originalPrice = line;
        break;
      }
    }
  }

  // 6. Ubicación limpia (ej. "Publicado hace 15 semanas en Tijuana, BC" o "Tijuana, BC · La ubicación es aproximada")
  let location = "No especificada";
  for (const line of lines) {
    const approxMatch = line.match(/^(.+?)\s*·\s*(la ubicación es aproximada|location is approximate)/i);
    if (approxMatch) {
      location = approxMatch[1].trim();
      break;
    }
    const postedMatch = line.match(/^(?:publicado|listed)\s+.+?\s+(?:en|in)\s+(.+)$/i);
    if (postedMatch) {
      location = postedMatch[1].trim();
    }
  }

  // 7. Bloque "Detalles" -> "Estado" + Descripción completa
  let condition = "";
  let description = "";

  const stopMarkers = [
    /·\s*(la ubicación es aproximada|location is approximate)/i,
    /^(información del vendedor|seller information)$/i,
    /^(detalles del vendedor|seller details)$/i,
    /^(envía un mensaje al vendedor|enviar mensaje|send message|send seller a message)$/i,
    /^(búsquedas relacionadas|related searches)$/i
  ];

  const detailsIdx = lines.findIndex((l) => /^(detalles|details)$/i.test(l));

  if (detailsIdx !== -1) {
    const descLines = [];
    for (let i = detailsIdx + 1; i < lines.length; i++) {
      const line = lines[i];

      if (stopMarkers.some((rx) => rx.test(line))) {
        break;
      }

      // Captura "Estado" -> siguiente línea ("Usado - Como nuevo") y lo excluye de la descripción
      if (/^(estado|condition)$/i.test(line) && i + 1 < lines.length) {
        condition = lines[i + 1];
        i++;
        continue;
      }

      // Ignora etiquetas redundantes si llegaran a aparecer
      if (/^(descripción|description|ver menos|see less|ver más|más|see more)$/i.test(line)) {
        continue;
      }

      descLines.push(line);
    }
    description = descLines.join("\n").trim();
  }

  // Fallback si la publicación no tiene encabezado "Detalles" (ej. autos/inmuebles)
  if (!description) {
    const descIdx = lines.findIndex((l) => /^(descripción|description)$/i.test(l));
    if (descIdx !== -1) {
      const descLines = [];
      for (let i = descIdx + 1; i < lines.length; i++) {
        if (stopMarkers.some((rx) => rx.test(lines[i]))) break;
        if (!/^(ver menos|see less)$/i.test(lines[i])) {
          descLines.push(lines[i]);
        }
      }
      description = descLines.join("\n").trim();
    }
  }

  if (!description) {
    const metaDesc = document.querySelector('meta[property="og:description"], meta[name="description"]');
    if (metaDesc && metaDesc.content) {
      description = metaDesc.content.trim();
    }
  }

  // 8. Nombre del vendedor real (justo debajo de "Información del vendedor")
  let seller = "No especificado";
  const sellerIdx = lines.findIndex((l) => /^(información del vendedor|seller information)$/i.test(l));
  if (sellerIdx !== -1) {
    for (let i = sellerIdx + 1; i < Math.min(sellerIdx + 5, lines.length); i++) {
      const candidate = lines[i];
      if (
        !/^(detalles del vendedor|seller details|nivel de respuesta|se unió|joined|\(\d+\))/i.test(candidate)
      ) {
        seller = candidate;
        break;
      }
    }
  }

  // 9. Imagen principal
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
    seller,
    url: canonicalUrl,
    image
  };
}
