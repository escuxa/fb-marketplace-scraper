chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "SCRAPE") {
    const data = extractListings();
    sendResponse({ status: "ok", count: data.length, data });
  } else if (request.action === "AUTO_SCROLL") {
    autoScroll(request.steps || 3, request.delay || 1500).then(() => {
      const data = extractListings();
      sendResponse({ status: "ok", count: data.length, data });
    });
    return true;
  }
});

function isPriceLine(text) {
  return /^[$€£¥]|MX\$|US\$|Gratis|Free/i.test(text) || /^\d[\d,.]*\s?(MXN|USD)/i.test(text);
}

function extractListings() {
  const links = document.querySelectorAll('a[href*="/marketplace/item/"]');
  const listingsMap = new Map();

  links.forEach((link) => {
    const rawHref = link.getAttribute("href");
    const match = rawHref.match(/\/marketplace\/item\/(\d+)/);
    if (!match) return;

    const itemId = match[1];
    const cleanUrl = `https://www.facebook.com/marketplace/item/${itemId}/`;

    const lines = link.innerText
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (lines.length === 0) return;

    let price = "N/A";
    let originalPrice = null;
    let title = "";
    let location = "";
    const otherMeta = [];

    lines.forEach((line) => {
      if (isPriceLine(line)) {
        if (price === "N/A") {
          price = line;
        } else if (!originalPrice) {
          originalPrice = line; // Captura el precio tachado sin ensuciar el título
        }
      } else if (!title) {
        title = line;
      } else if (!location) {
        location = line;
      } else {
        otherMeta.push(line);
      }
    });

    const imgEl = link.querySelector("img");
    const imageUrl = imgEl ? imgEl.src : null;

    if (!listingsMap.has(itemId) || (!listingsMap.get(itemId).image && imageUrl)) {
      listingsMap.set(itemId, {
        id: itemId,
        title: title || "Sin título",
        price,
        original_price: originalPrice,
        location: location || "No especificada",
        extra: otherMeta.join(" | "),
        url: cleanUrl,
        image: imageUrl
      });
    }
  });

  return Array.from(listingsMap.values());
}

async function autoScroll(steps, delay) {
  for (let i = 0; i < steps; i++) {
    window.scrollTo({
      top: document.body.scrollHeight,
      behavior: "smooth"
    });
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}
