# Marketplace AI Scraper (Edge / Chromium Extension)

Extensión Manifest V3 para extraer publicaciones y descripciones de Facebook Marketplace en un JSON configurable y persistente, listo para análisis con LLMs.

## Instalación en Edge (carpeta fija)
La extensión vive en una ruta fija que **solo se carga una vez**:
`C:\Users\cesar\EdgeExtensions\marketplace-ai-scraper`

1. Abre `edge://extensions/` y activa **Modo de desarrollador**.
2. **Cargar descomprimida** → elige `C:\Users\cesar\EdgeExtensions\marketplace-ai-scraper`.
3. Entra a [facebook.com/marketplace](https://www.facebook.com/marketplace), filtra por ubicación/precio y abre la extensión.
4. Pulsa **Extraer Marketplace**. Puedes cerrar el popup: el proceso sigue en segundo plano y el JSON se construye en vivo.

### Actualizar a una nueva versión
En cada versión basta con sincronizar los archivos a esa carpeta fija y reiniciar Edge (o pulsar ↻ en la tarjeta de la extensión). No hay que volver a cargar ni descargar ZIP.
- Sync automático desde WSL: `~/sync-edge-extension.sh`
- Acceso directo en el Escritorio: **Edge - Extension Marketplace.bat** (abre `edge://extensions/`).

## Cómo funciona (v4.0)
- **Orquestación en `background.js`:** todo el scraping corre en el Service Worker; cerrar el popup no interrumpe nada.
- **Persistencia en `chrome.storage.local`:** los ítems se guardan apenas se lee la cuadrícula y se actualizan tras cada descripción. Al reabrir el popup se restaura el JSON y el progreso.
- **Sin límite artificial:** si el switch de descripciones está activo se procesan TODAS las publicaciones. El botón principal cambia a **Detener extracción** para cortar cuando quieras conservando lo extraído.
- **Vista reactiva:** `popup.js` escucha `chrome.storage.onChanged` y repinta el JSON en tiempo real.

## Archivos
- `manifest.json` — Manifest V3 (permisos `tabs`, `scripting`, `clipboardWrite`, `storage`).
- `content.js` — Scraper de la cuadrícula basado en rutas estructurales (`/marketplace/item/`), con soporte de precios rebajados.
- `background.js` — Pipeline completo en segundo plano, persistencia incremental y control de detención.
- `popup.html` — UI oscura con panel de configuración de switches (estilo iOS/Android).
- `popup.js` — Vista pasiva que lee de storage, filtra campos y exporta el resultado.

## Detalles
- **Ahorro de tokens:** la URL de imagen viene apagada por defecto (las URLs de `scontent.fbcdn.net` consumen muchos tokens).
- **Filtrado en vivo:** si cambias cualquier switch, el JSON se reconstruye al instante sin volver a scrapear.
- **Nota técnica:** evita más de 5–8 ciclos seguidos de auto-scroll para no disparar los rate limits de GraphQL de Meta.
