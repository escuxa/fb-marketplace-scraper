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
  let nextIndex = 0;
  let completedCount = 0; // Contador monotónico: solo sube al terminar

  async function worker() {
    while (nextIndex < results.length) {
      const currentIndex = nextIndex++;
      const item = results[currentIndex];

      const details = await scrapeSingleItemTab(item.url);
      results[currentIndex] = {
        ...item,
        description: details.description,
        condition: details.condition
      };

      completedCount++;
      chrome.runtime.sendMessage({
        action: "PROGRESS",
        completed: completedCount,
        total: results.length,
        title: item.title
      }).catch(() => {});

      const jitter = 800 + Math.floor(Math.random() * 700);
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

      const timeout = setTimeout(() => finish({ description: "Timeout al cargar", condition: "" }), 12000);

      const onUpdated = async (updatedTabId, changeInfo) => {
        if (updatedTabId === tabId && changeInfo.status === "complete") {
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

function extractDetailsFromItemDOM() {
  const clickableElements = document.querySelectorAll('div[role="button"], span[role="button"]');
  clickableElements.forEach((el) => {
    const txt = (el.innerText || "").trim().toLowerCase();
    if (txt === "ver más" || txt === "see more") {
      el.click();
    }
  });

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

  if (!description) {
    const metaDesc = document.querySelector('meta[property="og:description"], meta[name="description"]');
    if (metaDesc && metaDesc.content) {
      description = metaDesc.content.trim();
    }
  }

  return { description, condition };
}
