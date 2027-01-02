<p align="center"><img src="public/icons/icon-128.png" width="96" alt="SerpHop"></p>

<h1 align="center">SerpHop (搜跃)</h1>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <b><a href="README.es.md">Español</a></b></p>

> **Auditoría SEO técnica en 1 clic, trazador sin pérdidas de redirecciones HTTP/JS/SPA, comparador semántico SSR vs. CSR, CWV en vivo e inspector IA/GEO 2026.**

**SerpHop** (`serphop@isot.si`) es una extensión Manifest V3 100 % local y sin telemetría para **Firefox 140+** (escritorio y Android `142+`) y **Chromium 116+** (Chrome, Edge, Brave). Reúne en un único inspector sin minificar de `< 180 KiB` la auditoría técnica on-page, el rastreo multisalto sin pérdidas, la comparación semántica entre HTML SSR sin procesar y DOM CSR hidratado, los Core Web Vitals en tiempo real y la verificación de preparación para buscadores IA / GEO 2026.

<p align="center"><b><a href="https://microsoftedge.microsoft.com/addons/detail/haadcofkfcekadfdhobabbfpmpnffkdb">Instalar en Microsoft Edge</a></b> · <a href="https://isot.si/serphop/">Página principal</a> · <a href="AMO-REVIEWER-NOTES.md">Notas para revisores de AMO</a> · <a href="CHROMEWEBSTORE.md">Especificación Chrome Web Store</a> · <a href="LICENSE">Licencia</a></p>

---

## Capacidades principales

### 1. Trazador sin pérdidas de 3 capas (HTTP, cliente y SPA)
- **Resiste la suspensión en segundo plano de MV3**: guarda de forma atómica las cascadas por pestaña en `storage.session` mediante una cola serializada de escritura (`enqueueTabMutation`), con **desalojo LRU de 60 pestañas** y **límite antibucles de 20 saltos** (con ventana deslizante para rutas SPA).
- **Taxonomía completa de saltos**:
  - Redirecciones HTTP del servidor `301`, `302`, `303`, `307`, `308` con latencia por salto (`ms`), IP del servidor y cabeceras de caché.
  - Etiqueta sintética **`307 (HSTS Browser Upgrade)`** para que las actualizaciones locales `http://` → `https://` nunca se confundan con redirecciones temporales del servidor.
  - **`<meta http-equiv="refresh">`** (incluida la alerta de retraso `> 15s`) y redirecciones **JavaScript `< 5000ms`** sin interacción del usuario, resolviendo la ausencia de calificadores `client_redirect` de Firefox Bugzilla #1595621 y respetando gestos táctiles móviles y clics de confianza.
  - Navegaciones suaves **`SPA Route (pushState)`** apoyadas en `getAuthoritativeHttpHop()` para preservar las cabeceras del documento y limpiar correctamente insignias `NOIX` obsoletas.
- **Respaldo de cabeceras HTTP en vivo sin recargar**: en pestañas ya abiertas o restauradas sin cascada capturada, `probeLiveUrlHeaders` consulta las cabeceras bajo demanda, además de incluir un botón **Reload** de 1 clic.
- **Auditoría cruzada cabeceras HTTP vs. HTML**: aísla estrictamente las múltiples cabeceras `X-Robots-Tag` por bot (evitando filtraciones entre rastreadores como `ia_archiver: noindex`, `adsbot-google: noindex` o `googlebot-news: noindex`), detecta conflictos entre canonical HTTP `Link` (RFC 8288) y `<link rel="canonical">`, ausencia de HSTS en HTTPS y penalizaciones de bfcache por `Cache-Control: no-store`.

#### Insignia dinámica de 4 caracteres

| Insignia | Color | Significado |
|---|---|---|
| `200` | `#16A34A` Esmeralda | `200 OK` directo sin redirecciones |
| `301` / `302` / `307` / `308` / `META` / `JS` | `#D97706` Ámbar | Redirección simple (servidor, Meta Refresh o JS) |
| `301²` / `301³` / `301+` | `#EA580C` Naranja oscuro | Cadena de múltiples redirecciones (2, 3 o 4+ saltos) |
| `404` / `410` / `500` / `NOIX` / `ERR` | `#DC2626` Rojo alerta | Error HTTP 4xx/5xx, bloqueo `noindex` activo o fallo de red |

---

### 2. Comparador semántico HTML SSR bruto vs. DOM CSR hidratado (9 señales)
Como los rastreadores de recuperación de IA rara vez ejecutan JavaScript en cliente, SerpHop procesa el HTML bruto con un `DOMParser` inerte y compara **9 señales** frente al DOM hidratado. Permite alternar entre **Same-Origin Session** (entornos de staging autenticados) y **Clean Crawler (No Cookies)**.

| # | Señal | Auditorías clave y casos límite |
|---|---|---|
| 1 | `<title>` | Excluye estrictamente los `<svg><title>` en línea y cuenta duplicados |
| 2 | Meta Description | Compara SSR frente a CSR e informa de etiquetas duplicadas |
| 3 | URL canónica | Marca como `CRITICAL` las canónicas inyectadas o alteradas mediante JS |
| 4 | Meta Robots multietiqueta | Combina varias etiquetas `<meta name="robots">` / `googlebot` y detecta el bloqueo fatal **`SSR noindex` + `CSR index`** |
| 5 | Conjunto `hreflang` | Compara alternativas idiomáticas antes y después de la hidratación |
| 6 | `H1` y árbol `H1–H6` | Detecta esqueletos SSR vacíos y cambios jerárquicos creados con JS |
| 7 | Palabras visibles y ratio CSR `%` | Calcula la dependencia del renderizado en cliente (`> 40%` aviso, `> 75%` crítico) |
| 8 | Enlaces `<a href>` rastreables | Separa enlaces válidos de pseudoenlaces JS (`javascript:`, sin `href`) |
| 9 | Entidades JSON-LD `@type` | Advierte sobre `CSR-Injected Schema` invisible sin ejecución de JS |

---

### 3. Preparación para búsqueda IA / GEO 2026 e inspector JSON-LD `@graph`
- **Evaluador de `/robots.txt` conforme a RFC 9309**: normalización UTF-8 porcentual para rutas no ASCII (§2.2.2), coincidencias `*` en tiempo lineal, anclas `$`, prioridad por ruta más larga y desempate a favor de `Allow` sobre la URL exacta:
  - **8 bots de recuperación y citación IA en vivo**: `OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Perplexity-User`, `Claude-SearchBot`, `Claude-User`, `Googlebot`, `Bingbot`
  - **6 rastreadores de entrenamiento de modelos**: `GPTBot`, `ClaudeBot`, `Google-Extended`, `CCBot`, `Applebot-Extended`, `Bytespider`
  - **Directivas IA por página**: `noai`, `noimageai`, `nosnippet`, `max-snippet:0`
- **Validador de `/llms.txt`, `/llms-full.txt` y XML `sitemap.xml`**: rechaza respuestas SPA soft-404 (`200 OK` con `text/html` o `<!DOCTYPE html>`) y valida sitemaps `<urlset>` / `<sitemapindex>` (primera directiva `Sitemap:` de `/robots.txt` o `/sitemap.xml`) bajo un **límite de memoria en streaming de 2 MB**.
- **Inspector JSON-LD `@graph`**: aplana arreglos `@graph` anidados, ubica errores de sintaxis JSON por línea, columna y desplazamiento, y revisa campos recomendados y enlaces de autoridad `sameAs`.

---

### 4. SEO on-page, CWV en vivo, interfaz de 6 pestañas y exportación en 1 clic
- **Medidores en píxeles y vista previa SERP**: medición Canvas 2D con vista previa interactiva de Google SERP para **escritorio (`600px`)** y **móvil (`540px`)** más botones de copia rápida.
- **Auditoría unificada de clústeres `hreflang`**: combina `<link rel="alternate" hreflang>` en HTML y cabeceras HTTP `Link` (RFC 8288), detectando autorreferencias ausentes y duplicados en conflicto.
- **Detección de formatos de imagen modernos**: reconoce `<picture>`, `/_next/image`, Cloudflare `/cdn-cgi/image/` y Cloudinary, y avisa cuando una imagen LCP visible al inicio usa `loading="lazy"`.
- **Core Web Vitals en vivo y resaltado DOM profundo**: registra `TTFB`, `LCP`, `CLS` e `INP` con `PerformanceObserver` en búfer, desplazamiento **Locate in Page** y resaltado hasta `depth <= 64` (`data-serphop-highlight`).
- **Espacio de trabajo de 6 pestañas** (atajo predeterminado `Alt+Shift+S`):
  - **Pestañas**: `Overview`, `Hops & Headers`, `SSR vs CSR`, `GEO & Schema`, `Outline & Links`, `Media & Social`
  - **Controles**: tema de 3 estados `Auto / Light / Dark`, cambio rápido `EN / zh-CN`, **Sidebar / Side Panel** persistente, filtros instantáneos de cabeceras y enlaces, **comprobador cancelable de enlaces rotos a `5 req/s`** y vistas previas OG / X Card con `referrerPolicy="no-referrer"`.
- **Exportación en 1 clic sin permiso `downloads`**: copia o descarga informes **Markdown**, instantáneas **JSON**, tablas **CSV** y comandos `curl -IL` seguros para POSIX (`EN` / `zh-CN`) sin solicitar el permiso `downloads`.

---

## Compilación, pruebas y empaquetado desde el código fuente

### Requisitos
- **Node.js `>= 22.0.0`** y `npm` (sin complementos nativos de C++ ni dependencias de Python)

### Verificación rápida
```bash
npm ci
npm run check
```

| Script | Descripción |
|---|---|
| `npm run icons` | Genera iconos PNG RGBA (`16`, `32`, `48`, `128`) con `node:zlib` puro |
| `npm run typecheck` | Verificación estricta de TypeScript en `src/` y `test/` |
| `npm run build` | Genera iconos y compila módulos ES2022 sin minificar (`tsc -p tsconfig.json`) |
| `npm test` | Ejecuta **`36/36` pruebas en 10 suites**, incluidas E2E reales en Headless Chrome CDP (`browser-e2e.test.ts`), pruebas HTTP locales, endurecimiento XSS/CSV/shell y cumplimiento AMO |
| `npm run ext:build` | Crea compilaciones descomprimidas (`dist-firefox/`, `dist-chromium/`) y paquetes para tiendas |
| `npm run check` | Ejecuta `typecheck`, `build`, `test` y `ext:build` en secuencia |

### Artefactos generados (`dist-extension/`)
- `dist-extension/serphop-firefox-0.1.0.xpi` — Paquete MV3 para Mozilla AMO (`web-ext lint --warnings-as-errors`: **`0 errors / 0 warnings / 0 notices`**)
- `dist-extension/serphop-firefox-0.1.0-source.zip` — Archivo fuente reproducible para revisión de AMO
- `dist-extension/serphop-chromium-0.1.0.zip` — Paquete MV3 para Chrome Web Store / Edge

---

## Cargar sin empaquetar en navegadores

- **Firefox 140+**: abre `about:debugging#/runtime/this-firefox` → **Cargar complemento temporal…** → selecciona `dist-firefox/manifest.json` (o instala `dist-extension/serphop-firefox-0.1.0.xpi`).
- **Chrome / Edge / Brave 116+**: abre `chrome://extensions` → activa el **Modo de desarrollador** → **Cargar descomprimida** → selecciona `dist-chromium/`.

---

## Privacidad y arquitectura de seguridad

- **100 % local y cero telemetría**: declara `data_collection_permissions: { required: ["none"] }` para Firefox `140+`. No incluye analítica, cuentas, reportes de fallos ni peticiones a `isot.si` o terceros.
- **Permisos mínimos**: nunca solicita `downloads`, `cookies`, `history` ni `webRequestBlocking`. Las cadenas temporales viven únicamente en `storage.session` y se eliminan al cerrar la pestaña o el navegador.
- **Cero XSS y CSP estricta**: cero `eval()`, `new Function()`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, scripts/manejadores en línea ni CDN remotos. Toda la interfaz se crea mediante `document.createElement` y `textContent` (`src/shared/dom-safe.ts`).
- **Exportadores seguros**: neutraliza etiquetas HTML/Markdown, prefijos de fórmulas CSV (`=`, `+`, `@`) y metacaracteres shell en `curl -IL`.

---

## Página principal y licencia

- **Página principal**: [https://isot.si/serphop/](https://isot.si/serphop/)
- **Notas para revisores de AMO**: [AMO-REVIEWER-NOTES.md](AMO-REVIEWER-NOTES.md)
- **Especificación Chrome Web Store**: [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md)
- **Licencia**: [MIT License](LICENSE) © 2026 [showhoo](https://github.com/showhoo)

## Mantenedor

<p>
  <a href="https://isot.si/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://isot.si/assets/brand/badge-maintained-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="https://isot.si/assets/brand/badge-maintained-light.svg">
      <img alt="Powered by isot.si" src="https://isot.si/assets/brand/badge-maintained-dark.svg" height="28">
    </picture>
  </a>
</p>
