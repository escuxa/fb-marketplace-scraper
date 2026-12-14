# Marketplace AI Scraper (Edge / Chromium Extension)

Extensión Manifest V3 para extraer publicaciones y descripciones de Facebook Marketplace en formato JSON estructurado listo para análisis con LLMs.

## Instalación
1. Abre `edge://extensions/`
2. Activa **Modo de desarrollador**
3. Selecciona **Cargar descomprimida** y elige esta carpeta.
4. Entra a [facebook.com/marketplace](https://www.facebook.com/marketplace), filtra por ubicación/precio, abre la extensión y pulsa **Extraer vista** (o **Scroll + Extraer**).
5. Ajusta **Profundizar máx** y pulsa **+ Extraer descripciones** para leer la ficha completa de cada artículo en pestañas en segundo plano.

## Archivos
- `manifest.json` — Configuración Manifest V3 (permisos `tabs`, `scripting`, `clipboardWrite`).
- `content.js` — Scraper de la cuadrícula basado en rutas estructurales (`/marketplace/item/`), con soporte de precios rebajados.
- `background.js` — Service Worker que abre fichas ocultas (2 en 2, con pausa aleatoria) para extraer `description` y `condition`.
- `popup.html` — Interfaz oscura minimalista con límite configurable de profundización.
- `popup.js` — Control de eventos, progreso en tiempo real y exportación JSON.

## Nota técnica
Evita hacer más de 5–8 ciclos seguidos de auto-scroll en pocos segundos para no disparar los límites de tasa (rate limits) de GraphQL de Meta en tu sesión. No cierres el popup mientras la extracción de descripciones está en curso.
