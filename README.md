<p align="center"><img src="public/icons/icon-128.png" width="96" alt="SerpHop"></p>

<h1 align="center">SerpHop (搜跃)</h1>

<p align="center"><b><a href="README.md">English</a></b> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a></p>

> **1-click technical SEO audit, lossless HTTP/JS/SPA redirect tracer, SSR vs. CSR semantic differ, live CWV, and 2026 AI/GEO readiness inspector.**

**SerpHop** (`serphop@isot.si`) is a 100% local, zero-telemetry Manifest V3 browser extension for **Firefox 140+** (Desktop & Android `142+`) and **Chromium 116+** (Chrome, Edge, Brave). It unifies on-page technical auditing, lossless multi-hop redirect tracing, raw SSR HTML vs. hydrated CSR DOM semantic diffing, live Core Web Vitals, and 2026 AI Search / Generative Engine Optimization (GEO) verification inside a single `< 180 KiB` unminified inspector.

<p align="center"><b><a href="https://microsoftedge.microsoft.com/addons/detail/haadcofkfcekadfdhobabbfpmpnffkdb">Install on Microsoft Edge</a></b> · <a href="https://isot.si/serphop/">Homepage</a> · <a href="AMO-REVIEWER-NOTES.md">AMO Reviewer Notes</a> · <a href="CHROMEWEBSTORE.md">Chrome Web Store Spec</a> · <a href="LICENSE">License</a></p>

---

## Key Capabilities

### 1. 3-Layer Lossless HTTP, Client & SPA Redirect Path Tracer
- **Survives MV3 background suspension**: Persists per-tab hop waterfalls atomically in `storage.session` through a serialized write queue (`enqueueTabMutation`) with **60-tab LRU eviction** and a **20-hop loop cap** (with sliding-window eviction for SPA routes so long single-page sessions never freeze).
- **Full hop taxonomy**:
  - Server HTTP `301`, `302`, `303`, `307`, `308` redirects with per-hop latency (`ms`), server IP, and cache status headers.
  - Synthetic **`307 (HSTS Browser Upgrade)`** classification so internal `http://` → `https://` browser upgrades are never misreported as temporary server redirects.
  - **`<meta http-equiv="refresh">`** (including delayed `> 15s` refresh warnings) and unactivated **`< 5000ms` JavaScript redirects**, solving Firefox Bugzilla #1595621's missing `client_redirect` qualifiers while respecting mobile touch events and trusted user clicks.
  - **`SPA Route (pushState)`** soft navigations powered by `getAuthoritativeHttpHop()` so underlying document headers stay intact while stale `NOIX` badges clear cleanly.
- **Zero-reload live HTTP header fallback**: When inspecting pre-opened or restored tabs with no recorded navigation waterfall, `probeLiveUrlHeaders` fetches live headers on demand alongside a 1-click **Reload** button.
- **HTTP Header vs. HTML Cross-Audit**: Detects multi-header `X-Robots-Tag` directives with strict bot-scope isolation (preventing e.g. `ia_archiver: noindex`, `adsbot-google: noindex`, or `googlebot-news: noindex` from bleeding across crawlers), RFC 8288 HTTP `Link` canonical vs. HTML `<link rel="canonical">` conflicts, missing `Strict-Transport-Security` (HSTS) on HTTPS, and `Cache-Control: no-store` bfcache penalties.

#### 4-Character Dynamic Toolbar Badge

| Badge | Color | Meaning |
|---|---|---|
| `200` | `#16A34A` Emerald | Direct `200 OK` with no redirect hops |
| `301` / `302` / `307` / `308` / `META` / `JS` | `#D97706` Amber | Single server, Meta Refresh, or JS client redirect |
| `301²` / `301³` / `301+` | `#EA580C` Deep Orange | Multi-hop redirect chain (2, 3, or 4+ hops) |
| `404` / `410` / `500` / `NOIX` / `ERR` | `#DC2626` Alert Red | HTTP 4xx/5xx error, active `noindex` block, or network failure |

---

### 2. Raw SSR HTML vs. Hydrated CSR DOM Semantic Differ (9 Signals)
Because live AI retrieval crawlers rarely execute client-side JavaScript, SerpHop parses raw server HTML offline via an inert `DOMParser` and compares **9 semantic signals** against the live hydrated DOM. Switch effortlessly between **Same-Origin Session** (for authenticated staging apps) and **Clean Crawler (No Cookies)** perspectives.

| # | Signal | Key Audits & Edge Cases |
|---|---|---|
| 1 | `<title>` | Strictly excludes inline `<svg><title>` icons; reports duplicate tag counts |
| 2 | Meta Description | Compares SSR vs. CSR text and reports duplicate tag counts |
| 3 | Canonical URL | Flags JS-injected or mutated canonical URLs as `CRITICAL` |
| 4 | Multi-Tag Meta Robots | Merges multiple `<meta name="robots">` / `googlebot` tags; catches the fatal **`SSR noindex` + `CSR index` deadlock** |
| 5 | `hreflang` Set | Compares alternate language declarations present before vs. after hydration |
| 6 | `H1` & `H1–H6` Tree | Spots empty SSR shells and heading hierarchy changes introduced by JS |
| 7 | Visible Word Count & CSR Reliance `%` | Computes client-side rendering dependency ratio (`> 40%` Warning, `> 75%` Critical) |
| 8 | Crawlable `<a href>` Links | Separates crawlable anchors from JS pseudo-links (`javascript:`, missing `href`) |
| 9 | JSON-LD `@type` Entities | Detects `CSR-Injected Schema` invisible to non-JS crawlers |

---

### 3. 2026 AI Search / GEO Readiness & JSON-LD `@graph` Inspector
- **RFC 9309 `/robots.txt` Path Matcher**: Implements §2.2.2 non-ASCII UTF-8 percent-encoding normalization, a linear-time `*` glob matcher, `$` end anchors, longest-path precedence, `Allow` tie-breaking, and agent-specific group overrides evaluated against the exact current URL:
  - **8 Live AI Retrieval & Citation Bots**: `OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Perplexity-User`, `Claude-SearchBot`, `Claude-User`, `Googlebot`, `Bingbot`
  - **6 Model Training Crawlers**: `GPTBot`, `ClaudeBot`, `Google-Extended`, `CCBot`, `Applebot-Extended`, `Bytespider`
  - **Page-level AI directives**: `noai`, `noimageai`, `nosnippet`, `max-snippet:0`
- **`/llms.txt`, `/llms-full.txt` & XML `sitemap.xml` Validator**: Rejects SPA HTML soft-404 shells (`200 OK` returning `text/html` or `<!DOCTYPE html>`), verifies XML `<urlset>` / `<sitemapindex>` Sitemaps (following the first `Sitemap:` directive in `/robots.txt` or falling back to `/sitemap.xml`) under a strict **2 MB streaming memory cap**, and summarizes `/llms.txt` Markdown structure.
- **JSON-LD `@graph` Inspector**: Flattens nested `@graph` arrays, pinpoints JSON syntax errors by line, column, and character offset, and audits recommended schema fields plus `sameAs` authority entity links.

---

### 4. On-Page SEO, Live CWV, 6-Tab UI & 1-Click Exports
- **SERP Pixel Meters & Live Preview**: Canvas 2D pixel measurement driving interactive Google SERP **Desktop (`600px`)** and **Mobile (`540px`)** visual previews with 1-click Copy buttons.
- **Unified Multilingual `hreflang` Cluster Audit**: Merges HTML `<link rel="alternate" hreflang>` and RFC 8288 HTTP `Link` headers, catching missing self-references and duplicate language conflicts.
- **Modern Image & Media Audit**: Detects modern formats delivered via `<picture>`, Next.js `/_next/image`, Cloudflare `/cdn-cgi/image/`, and Cloudinary transforms, and flags above-the-fold LCP images mistakenly using `loading="lazy"`.
- **Live Core Web Vitals & Deep DOM Highlighting**: Collects `TTFB`, `LCP`, `CLS`, and `INP` via buffered `PerformanceObserver` with 1-click **Locate in Page** scrolling and deep DOM (`depth <= 64`) highlighting (`data-serphop-highlight`).
- **6-Tab Ergonomic Workspace** (`Alt+Shift+S` default shortcut):
  - **Tabs**: `Overview`, `Hops & Headers`, `SSR vs CSR`, `GEO & Schema`, `Outline & Links`, `Media & Social`
  - **Controls**: `Auto / Light / Dark` 3-state theme, `EN / zh-CN` instant UI switch, persistent **Sidebar / Side Panel**, instant keyword filters for HTTP headers and links, cancellable **`5 req/s` Broken Link Checker**, and `referrerPolicy="no-referrer"` OG / X Card previews.
- **Zero-`downloads`-Permission 1-Click Export**: Copy or save localized (`EN` / `zh-CN`) **Markdown** diagnostic tickets, **JSON** snapshots, **CSV** tables (redirects, headings, links), and POSIX-safe `curl -IL` reproduction commands without requesting the `downloads` permission.

---

## Build, Test & Package From Source

### Requirements
- **Node.js `>= 22.0.0`** and `npm` (zero native C++ addons or Python dependencies)

### Quick Verification
```bash
npm ci
npm run check
```

| Script | Description |
|---|---|
| `npm run icons` | Generates crisp RGBA PNG icons (`16`, `32`, `48`, `128`) via pure `node:zlib` |
| `npm run typecheck` | Strict TypeScript check across `src/` and `test/` |
| `npm run build` | Generates icons and compiles unminified ES2022 modules (`tsc -p tsconfig.json`) |
| `npm test` | Runs **`36/36` tests across 10 suites**, including live Headless Chrome CDP E2E (`browser-e2e.test.ts`), local HTTP fixture tests, XSS/CSV/shell hardening, and AMO compliance |
| `npm run ext:build` | Builds unpacked targets (`dist-firefox/`, `dist-chromium/`) and store-ready archives |
| `npm run check` | Runs `typecheck`, `build`, `test`, and `ext:build` sequentially |

### Build Artifacts (`dist-extension/`)
- `dist-extension/serphop-firefox-0.1.0.xpi` — Signed-ready Mozilla AMO MV3 package (`web-ext lint --warnings-as-errors`: **`0 errors / 0 warnings / 0 notices`**)
- `dist-extension/serphop-firefox-0.1.0-source.zip` — Reproducible AMO reviewer source archive
- `dist-extension/serphop-chromium-0.1.0.zip` — Chrome Web Store / Edge MV3 package

---

## Load Unpacked in Browsers

- **Firefox 140+**: Open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → select `dist-firefox/manifest.json` (or install `dist-extension/serphop-firefox-0.1.0.xpi`).
- **Chrome / Edge / Brave 116+**: Open `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `dist-chromium/`.

---

## Privacy & Security Architecture

- **100% Local & Zero Telemetry**: Declares `data_collection_permissions: { required: ["none"] }` for Firefox `140+`. SerpHop contains zero analytics, accounts, crash reporters, or calls to `isot.si` or third-party servers.
- **Minimal Permissions**: Never requests `downloads`, `cookies`, `history`, or `webRequestBlocking`. Temporary redirect chains stay strictly in `storage.session` and are cleared automatically on tab close or browser exit.
- **Zero-XSS & Strict CSP**: Zero `eval()`, `new Function()`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, inline scripts/event handlers, or remote CDNs. Every UI node is constructed safely via `document.createElement` and `textContent` (`src/shared/dom-safe.ts`).
- **Safe Exporters**: Neutralizes HTML/Markdown tags, CSV formula prefixes (`=`, `+`, `@`), and shell metacharacters inside `curl -IL` snippets.

---

## Homepage & License

- **Homepage**: [https://isot.si/serphop/](https://isot.si/serphop/)
- **AMO Reviewer Notes**: [AMO-REVIEWER-NOTES.md](AMO-REVIEWER-NOTES.md)
- **Chrome Web Store Spec**: [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md)
- **License**: [MIT License](LICENSE) © 2026 [showhoo](https://github.com/showhoo)

## Maintainer

<p>
  <a href="https://isot.si/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://isot.si/assets/brand/badge-maintained-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="https://isot.si/assets/brand/badge-maintained-light.svg">
      <img alt="Powered by isot.si" src="https://isot.si/assets/brand/badge-maintained-dark.svg" height="28">
    </picture>
  </a>
</p>
