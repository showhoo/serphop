# Chrome Web Store Listing — SerpHop: Technical SEO & Redirect Tracer

> Last Updated: 2027-01-02

## Store Listing

**Extension Name** [REQUIRED]
SerpHop: Technical SEO & Redirect Tracer

**Short Description** [REQUIRED]
1-click technical SEO audit, lossless HTTP/JS redirect path tracer, SSR vs CSR semantic differ, live CWV & 2026 AI/GEO inspector.

**Detailed Description** [REQUIRED]
Inspect technical SEO, trace full HTTP and client-side redirect chains, compare raw server HTML against rendered page content, and verify 2026 AI search crawler readiness in one click.

KEY FEATURES
• Complete Redirect & Header Waterfall — Trace 301, 302, 307, 308, HSTS browser upgrades, Meta Refresh, JavaScript redirects, and single-page app route transitions with exact millisecond timings, server IP, and toolbar status badges that stay intact even after long reading sessions, plus instant zero-reload header inspection on tabs that were already open before launching the inspector.
• HTTP Header vs. HTML Conflict Alerts — Instantly spot hidden indexing blockers such as X-Robots-Tag noindex headers overriding page meta tags, conflicting HTTP Link and HTML canonical URLs, missing HSTS headers, and uncached responses.
• Server HTML vs. Rendered Page Comparison — Compare 9 critical SEO signals between initial server HTML and the final rendered page, measure client-side rendering reliance percentage, and catch fatal indexing deadlocks before non-JavaScript crawlers miss your content.
• 2026 AI Search & GEO Readiness — Verify path-specific access rules in robots.txt across 8 live AI search citation bots (including ChatGPT Search, Perplexity, Claude Search, Googlebot, and Bingbot) and 6 model training crawlers, validate /llms.txt and XML Sitemaps against soft-404 errors, and audit Schema.org JSON-LD entity trees.
• On-Page SEO, Live SERP Preview, Core Web Vitals & Media Audit — Preview Google Desktop (600px) and Mobile (540px) search snippets live, measure title and description pixel widths with duplicate-tag warnings and one-click copy buttons, audit multilingual HTML and HTTP Link hreflang clusters for missing self-references or conflicting codes, view live TTFB, LCP, CLS, and INP metrics with one-click in-page element highlighting, inspect H1–H6 heading hierarchy, filter headers and links instantly, run cancellable rate-limited broken link checks, and preview Open Graph and X social cards in Auto, Light, or Dark theme.
• One-Click Bilingual Diagnostic Reports — Copy or save clean English or Simplified Chinese Markdown tickets, structured JSON snapshots, CSV tables, and curl reproduction commands for engineering teams and clients.

HOW TO USE
1. Open any webpage and glance at the SerpHop toolbar badge to see its live HTTP status or redirect hop count.
2. Click the SerpHop icon (or press Alt+Shift+S) to open the 6-tab diagnostic inspector, or click Sidebar to keep it docked alongside your browsing session.
3. Click Locate on any Core Web Vitals metric, heading, link, or image warning to scroll directly to that element on the page, or click Export to download a ready-to-share report.

PRIVACY FIRST
SerpHop runs 100% locally in your browser with zero telemetry, zero analytics, and zero external accounts. Your browsing activity and audited page data never leave your device.

SUPPORT & LINKS
Homepage: https://isot.si/serphop/
Privacy Policy: https://isot.si/serphop/privacy/
Contact: hello@isot.si

**Category** [REQUIRED]
Developer Tools

**Single Purpose** [REQUIRED]
Audits technical SEO signals, HTTP/client redirect chains, server-versus-client rendered content differences, and AI crawler readiness for the currently inspected webpage.

**Primary Language** [REQUIRED]
English (with built-in Simplified Chinese `zh_CN` localization)

---

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `public/icons/icon-128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 PNG | ✅ Ready | `assets/cws-screenshots/01-seo-overview-cwv-and-serp-preview.png` |
| Screenshot 2 [RECOMMENDED] | 1280×800 PNG | ✅ Ready | `assets/cws-screenshots/02-lossless-redirect-waterfall-and-headers.png` |
| Screenshot 3 [RECOMMENDED] | 1280×800 PNG | ✅ Ready | `assets/cws-screenshots/03-ssr-csr-diff-and-2026-geo-readiness.png` |
| Small Promo Tile [RECOMMENDED] | 440×280 PNG | ✅ Ready | `assets/cws-screenshots/promo-small-440x280.png` |

### Screenshot Notes
1. **Screenshot 1 (`01-seo-overview-cwv-and-serp-preview.png`)**: Overview tab showing live Google Desktop/Mobile SERP snippet preview, pixel-width meters for title and meta description, live TTFB/LCP/CLS/INP Core Web Vitals with in-page LCP element highlighting, hreflang & media audit badges, and 1-click Markdown/JSON/CSV/curl report export.
2. **Screenshot 2 (`02-lossless-redirect-waterfall-and-headers.png`)**: 4-hop `301 → 307 HSTS → 302 → 200` redirect waterfall with millisecond timings, server IP, HTTP Header vs. HTML cross-audit conflict alerts (`X-Robots-Tag` and `Link` canonical mismatches), dynamic 4-char toolbar badges, and bot-scope isolation with POSIX `curl -IL` reproduction.
3. **Screenshot 3 (`03-ssr-csr-diff-and-2026-geo-readiness.png`)**: 9-signal SSR vs. CSR semantic differ catching hydration traps and fatal `noindex` deadlocks alongside the 2026 GEO & Schema panel auditing 8 live AI citation bots, 6 model training crawlers, `/llms.txt`, `sitemap.xml`, and JSON-LD `@graph` entities.

---

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `storage` | permissions | Stores temporary per-tab HTTP redirect chains in local session storage (`storage.session`, never `storage.sync`) so hop data is preserved when the MV3 service worker idles, and saves the user's UI language (`EN` / `zh-CN`) and theme (`Auto` / `Light` / `Dark`) preferences locally. |
| `tabs` | permissions | Reads the active tab's URL, ID, and window ID to display its captured redirect chain, synchronize the docked Side Panel when switching tabs, clean up closed tab sessions (`tabs.onRemoved`), and update the per-tab HTTP status toolbar badge. |
| `scripting` | permissions | Injects `content-probe.js` on demand into tabs that were already open prior to installing or reloading the extension when the user opens the inspector. |
| `webRequest` | permissions | Strictly read-only, non-blocking observation (`webRequestBlocking` is NOT requested) of main-frame HTTP status codes (`301`, `302`, `307`, `308`, `200`, `404`, `500`), redirect `Location` targets, server IP addresses, and SEO response headers (`X-Robots-Tag`, `Link`, `Cache-Control`, `Strict-Transport-Security`) to render the redirect waterfall. |
| `webNavigation` | permissions | Detects client-side redirects (`client_redirect` qualifier) and Single-Page Application (`onHistoryStateUpdated`) route transitions so redirect chains remain accurate and on-page SEO metrics refresh automatically on soft navigations. |
| `sidePanel` | permissions | Lets users dock the SerpHop inspector in Chrome's persistent Side Panel (`panel.html`) alongside the webpage they are auditing. |
| `http://*/*`, `https://*/*` | host_permissions | Required because technical SEO and redirect tracing cannot be accomplished with single-click `activeTab` alone: SerpHop must passively observe main-frame HTTP redirect waterfalls and update toolbar status badges across arbitrary public, staging, and localhost sites as pages load, and fetch the inspected origin's `/robots.txt`, `/llms.txt`, `/llms-full.txt`, primary XML Sitemap, clean unauthenticated server HTML (for SSR vs. CSR diff), and user-initiated broken-link header probes locally without sending any data to third-party servers. |

---

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No

SerpHop operates 100% locally in the user's browser and does not use `chrome.storage.sync`, remote analytics, or third-party servers. All network fetches target only the website the user is actively inspecting (for `/robots.txt`, `/llms.txt`, sitemaps, clean HTML comparison, live header fallback, or user-triggered broken-link checks).

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | N/A | No |
| Health info | No | No | N/A | No |
| Financial info | No | No | N/A | No |
| Authentication info | No | No | N/A | No |
| Personal communications | No | No | N/A | No |
| Location | No | No | N/A | No |
| Web history | No | No | Redirect chain kept ephemerally in local session memory per tab and cleared when the tab closes | No |
| User activity | No | No | N/A | No |
| Website content | No | No | Analyzed strictly locally in memory only | No |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

---

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
https://isot.si/serphop/privacy/

## Distribution

**Visibility**: Public
**Regions**: All regions

## Developer Info

**Publisher Name** [REQUIRED]
ISOT Labs (showhoo)

**Contact Email** [REQUIRED]
hello@isot.si

**Support URL / Email** [RECOMMENDED]
https://isot.si/serphop/

**Homepage URL** [RECOMMENDED]
https://isot.si/serphop/

---

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 0.1.0 | 2027-01-02 | Initial Chrome Web Store MV3 release: 3-layer observational HTTP/JS/SPA redirect tracer, HTTP header vs. HTML conflict detector, 9-signal SSR vs. CSR semantic differ, 2026 GEO crawler & `/llms.txt` validator, JSON-LD `@graph` auditor, live CWV element locator, Side Panel docking, and zero-`downloads`-permission Markdown/JSON/CSV report export. | Ready for Submission |

## Review Notes

### Known Issues / Limitations
- Browser-internal pages (`chrome://*`, `edge://*`, `about:*`, and Chrome Web Store pages) restrict extension content scripts by browser security policy; SerpHop displays a clear local-page notice and clears the toolbar badge on those tabs.
- Report exports (`.md`, `.json`, `.csv`) trigger directly via standard Blob `<a download>` from the extension UI page and therefore do not request the `downloads` permission.
