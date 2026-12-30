# SerpHop (搜跃) — Technical SEO, Lossless HTTP Redirect Tracer, SSR/CSR Differ & 2026 GEO Inspector

**SerpHop** (`serphop@isot.si`) is a 100% local, zero-telemetry Manifest V3 browser extension for **Firefox 140+** (Desktop & Android 142+) and **Chromium 116+** (Chrome, Edge, Brave). It unifies four previously fragmented SEO workflows—on-page technical auditing, multi-hop HTTP/JS redirect tracing, raw SSR vs. hydrated CSR semantic diffing, and 2026 AI Search / Generative Engine Optimization (GEO) readiness—into a single `< 180 KiB` unminified inspector.

- **Homepage**: [https://isot.si/serphop/](https://isot.si/serphop/)
- **中文文档**: [README.zh-CN.md](./README.zh-CN.md)
- **License**: [MIT](./LICENSE)

---

## Key Capabilities

### 1. 3-Layer Lossless HTTP, Client & SPA Redirect Path Tracer
- **Never loses redirect chains after background worker sleep**: Persists per-tab hop waterfalls atomically in `storage.session` via a serialized per-tab write queue (`enqueueTabMutation`) with 60-tab LRU eviction and a 20-hop loop guard.
- **Full hop taxonomy**:
  - Server HTTP `301`, `302`, `303`, `307`, `308` redirects with per-hop latency (`ms`), server IP, and cache status
  - Synthetic **`307 (HSTS Browser Upgrade)`** distinction so internal `http://` → `https://` upgrades are never misreported as temporary server redirects
  - **`<meta http-equiv="refresh">`** & unactivated **`< 5000ms` JavaScript redirects** (solving Firefox Bugzilla #1595621 missing `client_redirect` qualifiers)
  - **`SPA Route (pushState)`** soft navigations with automatic live DOM re-scanning
- **4-character crisp toolbar badge**: `200` (`#16A34A`), `301`/`META`/`JS` (`#D97706`), `301²`/`301³`/`301+` (`#EA580C`), `404`/`500`/`NOIX` (`#DC2626`).
- **HTTP Header vs. HTML Cross-Audit**: Flags `X-Robots-Tag: noindex` vs. HTML `index` blocks, RFC 8288 HTTP `Link` canonical vs. `<link rel="canonical">` mismatches, missing HSTS on HTTPS, and `Cache-Control: no-store` bfcache penalties.

### 2. Raw SSR HTML vs. Hydrated CSR DOM Semantic Differ (9 Signals)
Modern AI search retrieval crawlers (`OAI-SearchBot`, `PerplexityBot`, `Claude-SearchBot`) rarely execute client-side JavaScript. SerpHop parses raw SSR HTML safely via inert `DOMParser` and compares 9 core signals against the live hydrated DOM:
1. `<title>`
2. Meta Description
3. Canonical URL (flags JS-injected/mutated canonicals as `CRITICAL`)
4. Meta Robots (catches the fatal **`SSR noindex` + `CSR index` deadlock**)
5. Hreflang alternate set
6. Primary `H1` & `H1–H6` heading tree
7. Visible word count & **CSR Reliance Ratio `%`** (`> 40%` Warning, `> 75%` Critical)
8. Crawlable `<a href>` links vs. JS pseudo-links
9. Schema.org JSON-LD `@type` entities (`CSR-Injected Schema` warning)

Supports switching between **Same-Origin Session** (for authenticated staging environments) and **Clean Crawler (No Cookies)** perspectives.

### 3. 2026 AI Search / GEO Readiness & JSON-LD `@graph` Inspector
- **RFC 9309 `/robots.txt` Path-Matched Matrix**: Evaluates wildcards (`*`), `$` end anchors, and longest-path precedence against the exact current URL for:
  - **8 Live AI Retrieval & Citation Bots**: `OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Perplexity-User`, `Claude-SearchBot`, `Claude-User`, `Googlebot`, `Bingbot`
  - **6 Foundation Model Training Crawlers**: `GPTBot`, `ClaudeBot`, `Google-Extended`, `CCBot`, `Applebot-Extended`, `Bytespider`
  - **Page-level AI directives**: `noai`, `noimageai`, `nosnippet`, `max-snippet:0`
- **`/llms.txt`, `/llms-full.txt` & Primary `sitemap.xml` Soft-404 Validator**: Rejects SPA HTML shells returning `200 OK` with `text/html` or `<!DOCTYPE html>`, validates XML `<urlset>` / `<sitemapindex>` Sitemaps (probing the first `Sitemap:` URL in `/robots.txt` or `/sitemap.xml` under a memory-safe 2 MB streaming cap), and extracts `/llms.txt` Markdown `# H1`, summary quote, section count, and curated link count.
- **Schema.org JSON-LD `@graph` Auditor**: Flattens nested `@graph` arrays, pinpoints JSON syntax errors by line/column/offset, and audits recommended fields plus `sameAs` authority links (Wikipedia, Wikidata, GitHub, LinkedIn, etc.).

### 4. On-Page SEO, Live Core Web Vitals & 1-Click Diagnostic Exports
- **Title & Description SERP Pixel Meters & Multilingual Hreflang Audit**: Canvas 2D pixel measurement (`600px` desktop / `540px` mobile truncation thresholds) with 1-click Copy buttons, plus unified HTML `<link>` + RFC 8288 HTTP `Link` `hreflang` cluster auditing (catching missing self-references and conflicting duplicate language codes).
- **Live Core Web Vitals (`TTFB`, `LCP`, `CLS`, `INP`)**: Collected via buffered `PerformanceObserver` with 1-click **Locate in Page** scrolling and element highlighting (`data-serphop-highlight`).
- **Headings, Links & Media**: Indented `H1–H6` tree with skipped-level badges (`H1 → H3`), instant keyword filters for HTTP headers and links, cancellable rate-limited Broken Link Checker (`5 req/s`), Open Graph & X Card visual previews (`referrerPolicy="no-referrer"`), and LCP `loading="lazy"` above-the-fold warnings.
- **1-Click Bilingual Export**: Copy or download localized (`EN` / `zh-CN`) **Markdown diagnostic tickets**, **JSON snapshots**, **CSV tables** (hops, headings, links), and `curl -IL` reproduction commands without requiring the `downloads` browser permission.

---

## Build, Test & Package From Source

### Requirements
- **Node.js `>= 22.0.0`** and `npm` (zero native C++ addons or Python dependencies required)

### Commands
```bash
npm ci
npm run check
```

Individual scripts:
- `npm run typecheck` — Strict TypeScript verification across `src/` and `test/`
- `npm run build` — Generates crisp RGBA PNG icons (`16`, `32`, `48`, `128`) via pure `node:zlib` and compiles unminified ES2022 modules
- `npm test` — Runs unit tests, local HTTP fixture integration tests, XSS/CSV/shell hardening assertions, and AMO 2026 static compliance checks
- `npm run ext:build` — Produces unpacked builds (`dist-firefox/`, `dist-chromium/`) and store-ready archives in `dist-extension/`:
  - `dist-extension/serphop-firefox-0.1.0.xpi`
  - `dist-extension/serphop-firefox-0.1.0-source.zip`
  - `dist-extension/serphop-chromium-0.1.0.zip`

---

## Loading Unpacked in Browsers

- **Firefox 140+**: Open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → select `dist-firefox/manifest.json` (or `dist-extension/serphop-firefox-0.1.0.xpi`).
- **Chrome / Edge / Brave 116+**: Open `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `dist-chromium/`.

---

## Privacy & Security Architecture
- **100% Local & Zero Telemetry**: Declares `data_collection_permissions: { required: ["none"] }`. SerpHop never collects analytics, browsing history, or telemetry, and never transmits data to `isot.si` or third-party servers.
- **Zero-XSS Safe DOM Rendering**: All UI nodes are constructed exclusively through `document.createElement` and `textContent` (`src/shared/dom-safe.ts`) with zero `eval()`, `new Function()`, or `innerHTML`.
