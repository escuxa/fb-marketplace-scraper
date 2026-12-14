# Marketplace AI Scraper (Edge / Chromium Extension)

Extensión Manifest V3 para extraer publicaciones y descripciones de Facebook Marketplace en un JSON configurable, listo para análisis con LLMs.

## Instalación
1. Abre `edge://extensions/`
2. Activa **Modo de desarrollador**
3. Selecciona **Cargar descomprimida** y elige esta carpeta.
4. Entra a [facebook.com/marketplace](https://www.facebook.com/marketplace), filtra por ubicación/precio y abre la extensión.
5. Pulsa **Extraer Marketplace**. Opcionalmente abre **⚙ Config** para ajustar auto-scroll, descripciones y campos del JSON (se guardan automáticamente).

## Archivos
- `manifest.json` — Manifest V3 (permisos `tabs`, `scripting`, `clipboardWrite`, `storage`).
- `content.js` — Scraper de la cuadrícula basado en rutas estructurales (`/marketplace/item/`), con soporte de precios rebajados.
- `background.js` — Service Worker que abre fichas ocultas (2 en 2, con jitter) para extraer `description` y `condition`, con contador monotónico de progreso.
- `popup.html` — UI oscura con panel de configuración de switches (estilo iOS/Android).
- `popup.js` — Orquesta el pipeline completo, filtra campos del JSON en vivo y exporta el resultado.

## Detalles
- **Ahorro de tokens:** la URL de imagen viene apagada por defecto (las URLs de `scontent.fbcdn.net` consumen muchos tokens).
- **Filtrado en vivo:** si cambias cualquier switch después de extraer, el JSON se reconstruye al instante sin volver a scrapear.
- **Nota técnica:** evita más de 5–8 ciclos seguidos de auto-scroll para no disparar los rate limits de GraphQL de Meta. No cierres el popup mientras se leen las descripciones.
