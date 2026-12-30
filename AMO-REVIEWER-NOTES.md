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
