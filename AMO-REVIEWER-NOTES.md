# Mozilla AMO Reviewer Notes — SerpHop v0.1.0 (`serphop@isot.si`)

Thank you for reviewing **SerpHop: Technical SEO & Redirect Tracer**! This document explains how to reproduce the exact `.xpi` build from the `-source.zip` archive on any Linux, macOS, or Windows environment, and summarizes our security and privacy architecture.

---

## 1. Reproducible Build Instructions

### Environment Requirements
- **Operating System**: Any Linux VM (Ubuntu/Debian/Fedora), macOS, or Windows
- **Node.js**: `>= 22.0.0` (LTS)
- **npm**: `>= 10.0.0`
- **Zero native C++ / Go / Python dependencies**: Both the PNG icon generator (`scripts/generate-icons.mjs`) and the ZIP/XPI archiver (`scripts/zip-util.mjs`) are written in pure JavaScript using Node's built-in `node:zlib` module. Only `typescript` and `@types/node` are listed in `devDependencies`.

### Exact Build Steps
```bash
# 1. Install TypeScript compiler from package-lock.json
npm ci

# 2. Run typecheck, unit & local HTTP integration tests, static AMO gate, and package .xpi
npm run check
```

Or run the extension packager directly:
```bash
npm run ext:build
```

### Build Output Mapping
- Unpacked Firefox MV3 directory: `dist-firefox/`
- Packaged Firefox MV3 archive: `dist-extension/serphop-firefox-0.1.0.xpi`
- **Zero Minification / Obfuscation**: All JavaScript in `dist-firefox/` is compiled directly by `tsc` as unminified, human-readable ES2022 code with original identifiers and comments preserved:
  - `src/background/*.ts`, `src/shared/*.ts`, `src/analyzers/*.ts`, `src/ui/**/*.ts` → 1:1 unminified ES modules in `dist-firefox/`
  - `src/content/*.ts` → concatenated into an unminified self-contained classic script `dist-firefox/content-probe.js` (so `content_scripts` at `document_start` runs cleanly without dynamic chunk imports).

---

## 2. Security & Zero-XSS Architecture

Because SerpHop inspects untrusted third-party webpages (whose `<title>`, `<meta>`, JSON-LD, or HTTP headers may contain malicious XSS strings), strict defensive rules are enforced by `scripts/build-extension.mjs` and `test/amo-compliance.test.ts`:

1. **Zero Dynamic Code Execution**: Zero `eval()`, `new Function()`, string `setTimeout("...")`/`setInterval("...")`, or external remote scripts/stylesheets/fonts anywhere in the codebase.
2. **Zero `innerHTML` / `outerHTML` / `insertAdjacentHTML` / `document.write`**: Every UI element across all 6 tabs is built exclusively via `src/shared/dom-safe.ts` (`document.createElement` + `document.createTextNode` / `textContent`), rendering untrusted webpage strings 100% inert.
3. **Inert SSR HTML Parsing**: Raw HTML fetched for SSR vs. CSR comparison is parsed solely in an offline `new DOMParser().parseFromString(rawHtml, "text/html")` document inside the content script, reading only string `.textContent` and `.getAttribute()` values without executing scripts or importing nodes into extension UI pages.
4. **Synchronous User Gesture Preservation**: Clicking the "Sidebar" button in `popup.html` invokes `browser.sidebarAction.open()` synchronously on the first tick of the click handler with zero preceding `await`.

---

## 3. Privacy & `data_collection_permissions: { required: ["none"] }`

- SerpHop operates **100% locally** inside the user's browser.
- No analytics, crash reporting, telemetry, user accounts, or remote API calls exist anywhere in the extension.
- Network requests initiated by the extension are strictly limited to the **currently inspected website's own origin** when the user opens the inspector:
  - `${origin}/robots.txt`, `${origin}/llms.txt`, `${origin}/llms-full.txt`, and the site's primary XML Sitemap (first `Sitemap:` URL in `/robots.txt` or `${origin}/sitemap.xml`, capped via a 2 MB streaming reader to bound memory)
  - The current page URL itself (to compare raw SSR HTML against the live hydrated DOM)
  - Outbound links on the current page **only** when the user explicitly clicks **"Check Broken Links (5 req/s)"** (with an instant **Stop** cancellation button).
- Redirect chains are stored ephemerally in `browser.storage.session` (cleared automatically on tab close via `tabs.onRemoved` and upon browser exit). Only the UI language (`en` / `zh-CN`) and theme (`auto` / `light` / `dark`) preferences are stored in `browser.storage.local`.

---

## 4. 30-Second Functional Testing & Permission Justifications

### Quick Reviewer Test Checklist
1. Install `serphop-firefox-0.1.0.xpi` in Firefox 140+ (or Firefox for Android 142+).
2. Visit any webpage (e.g., `https://isot.si/serphop/` or a URL that redirects `http://` → `https://`) and observe the live 4-character toolbar badge (`200`, `301`, `301²`, `NOIX`, etc.).
3. Click the **SerpHop** toolbar icon (or press `Alt+Shift+S`) to inspect all 6 tabs: **Overview** (live Google Desktop/Mobile SERP preview, pixel meters, Core Web Vitals with **Locate** highlighting), **Hops & Headers** (redirect waterfall & HTTP vs. HTML conflict alerts), **SSR vs CSR** (9-signal inert `DOMParser` diff), **GEO & Schema** (RFC 9309 rules for 14 AI bots, `/llms.txt`, `sitemap.xml`, JSON-LD `@graph`), **Outline & Links** (H1–H6 tree + cancellable 5 req/s broken link checker), and **Media & Social**.
4. Click **Sidebar** to dock the inspector in Firefox's persistent sidebar, or click **Export** to copy/save Markdown, JSON, CSV, or `curl -IL` diagnostics without requesting the `downloads` permission.

### Permission Justifications
- `storage`: Persists per-tab redirect waterfalls ephemerally in `browser.storage.session` across MV3 background suspension (60-tab LRU, cleared on tab close) and saves UI language (`en`/`zh-CN`) and theme (`auto`/`light`/`dark`) locally.
- `tabs`: Reads the active tab's URL/ID to display captured redirect chains, synchronize the sidebar when switching tabs, and update the per-tab HTTP status badge.
- `scripting`: Injects `content-probe.js` into tabs that were already open prior to installing or reloading the extension when the user opens the inspector.
- `webRequest` & `webNavigation`: Passively observes main-frame HTTP redirect status codes (`301`/`302`/`303`/`307`/`308`), server IPs, SEO response headers (`X-Robots-Tag`, `Link`, `Strict-Transport-Security`, `Cache-Control`), client Meta/JS redirects, and SPA `history.pushState` transitions.
- `host_permissions` (`http://*/*`, `https://*/*`): Required because SerpHop audits technical SEO headers, raw server HTML vs. live DOM, `/robots.txt`, `/llms.txt`, and XML sitemaps across arbitrary public, staging, or localhost websites chosen by the user.
