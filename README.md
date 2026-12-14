# Marketplace AI Scraper (Edge / Chromium Extension)

Extensión Manifest V3 para extraer publicaciones visibles de Facebook Marketplace en formato JSON estructurado listo para análisis con LLMs.

## Instalación
1. Abre `edge://extensions/`
2. Activa **Modo de desarrollador**
3. Selecciona **Cargar descomprimida** y elige esta carpeta.
4. Entra a [facebook.com/marketplace](https://www.facebook.com/marketplace), abre la extensión y pulsa **Scroll + Extraer (x4)** seguido de **Copiar JSON**.

## Archivos
- `manifest.json` — Configuración Manifest V3.
- `content.js` — Scraper basado en rutas estructurales (`/marketplace/item/`).
- `popup.html` — Interfaz oscura minimalista.
- `popup.js` — Control de eventos y exportación JSON.

## Nota técnica
Evita hacer más de 5–8 ciclos seguidos de auto-scroll en pocos segundos para no disparar los límites de tasa (rate limits) de GraphQL de Meta en tu sesión.
