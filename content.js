chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "COLLECT_LINKS") {
    collectListingUrls(
      request.autoScroll,
      request.scrollSteps || 3,
      request.maxItems || 0
    )
      .then((urls) => sendResponse({ status: "ok", urls }))
      .catch((err) => sendResponse({ status: "error", message: err.message }));
    return true;
  }
});

function extractCurrentUniqueUrls() {
  const links = document.querySelectorAll('a[href*="/marketplace/item/"]');
  const urlMap = new Map();

  links.forEach((link) => {
    const href = link.getAttribute("href") || "";
    const match = href.match(/\/marketplace\/item\/(\d+)/);
    if (match) {
      const id = match[1];
      if (!urlMap.has(id)) {
        urlMap.set(id, `https://www.facebook.com/marketplace/item/${id}/`);
      }
    }
  });

  return Array.from(urlMap.values());
}

async function collectListingUrls(shouldScroll, steps, maxItems) {
  let urls = extractCurrentUniqueUrls();

  if (shouldScroll) {
    for (let i = 0; i < steps; i++) {
      if (maxItems > 0 && urls.length >= maxItems) break;

      window.scrollTo({
        top: document.body.scrollHeight,
        behavior: "smooth"
      });

      await new Promise((r) => setTimeout(r, 1500));
      urls = extractCurrentUniqueUrls();
    }
  }

  if (maxItems > 0) {
    return urls.slice(0, maxItems);
  }
  return urls;
}
