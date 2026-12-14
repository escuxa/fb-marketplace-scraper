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

## Cómo funciona (v5.0)
- **Flujo en 2 fases:** la Fase 1 solo recolecta enlaces únicos desde la cuadrícula (con auto-scroll); la Fase 2 abre cada ficha en pestañas en segundo plano y extrae todos los campos.
- **Orquestación en `background.js`:** todo corre en el Service Worker; cerrar el popup no interrumpe nada.
- **Cola de escritura atómica (`writeQueue`) + slots indexados:** cero condiciones de carrera y se conserva el orden original de búsqueda.
- **Expansión forzada de "Ver más":** dispara eventos de puntero sobre el botón antes de leer la descripción completa.
- **Persistencia en `chrome.storage.local`:** el JSON se construye ficha por ficha y se restaura al reabrir el popup.
- **Workers configurables (1–5)** y **límite opcional** (0 = todas).
- **Vistas separadas:** Principal (extracción) y ⚙ Config (motor y campos del JSON), excluyentes.

## Archivos
- `manifest.json` — Manifest V3 (permisos `tabs`, `scripting`, `clipboardWrite`, `storage`).
- `content.js` — Fase 1: recolecta URLs únicas (`/marketplace/item/`) y hace auto-scroll.
- `background.js` — Fase 2: pool de workers, expansión de "Ver más", escritura atómica y extracción completa de cada ficha.
- `popup.html` — UI con vistas excluyentes Principal / Configuración.
- `popup.js` — Vista reactiva (storage.onChanged), barra de progreso, filtrado de campos y exportación.

## Detalles
- **Ahorro de tokens:** la URL de imagen viene apagada por defecto (las URLs de `scontent.fbcdn.net` consumen muchos tokens).
- **Filtrado en vivo:** si cambias cualquier switch, el JSON se reconstruye al instante sin volver a scrapear.
- **Nota técnica:** evita más de 5–8 ciclos seguidos de auto-scroll y mantén pocos workers para no disparar los rate limits de GraphQL de Meta.
