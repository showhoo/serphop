# Chrome Web Store Listing — SerpHop: Technical SEO & Redirect Tracer

> Last Updated: 2026-12-30

## Store Listing

**Extension Name** [REQUIRED]
SerpHop: Technical SEO & Redirect Tracer

**Short Description** [REQUIRED]
1-click technical SEO audit, lossless HTTP/JS redirect path tracer, SSR vs CSR semantic differ, live CWV & 2026 AI/GEO inspector.

**Detailed Description** [REQUIRED]
Inspect technical SEO, trace full HTTP and client-side redirect chains, compare raw server HTML against rendered page content, and verify 2026 AI search crawler readiness in one click.

Key Features:
Complete Redirect & Header Waterfall — Trace 301, 302, 307, 308, HSTS browser upgrades, Meta Refresh, JavaScript redirects, and single-page app route transitions with exact millisecond timings, server IP, and toolbar status badges that stay intact even after long reading sessions, plus instant zero-reload header inspection on tabs that were already open before launching the inspector.
HTTP Header vs. HTML Conflict Alerts — Instantly spot hidden indexing blockers such as X-Robots-Tag noindex headers overriding page meta tags, conflicting HTTP Link and HTML canonical URLs, missing HSTS headers, and uncached responses.
Server HTML vs. Rendered Page Comparison — Compare 9 critical SEO signals between initial server HTML and the final rendered page, measure client-side rendering reliance percentage, and catch fatal indexing deadlocks before non-JavaScript crawlers miss your content.
2026 AI Search & GEO Readiness — Verify path-specific access rules in robots.txt across 8 live AI search citation bots (including ChatGPT Search, Perplexity, Claude Search, Googlebot, and Bingbot) and 6 model training crawlers, validate /llms.txt and XML Sitemaps against soft-404 errors, and audit Schema.org JSON-LD entity trees.
On-Page SEO, Live SERP Preview, Core Web Vitals & Media Audit — Preview Google Desktop (600px) and Mobile (540px) search snippets live, measure title and description pixel widths with duplicate-tag warnings and one-click copy buttons, audit multilingual HTML and HTTP Link hreflang clusters for missing self-references or conflicting codes, view live TTFB, LCP, CLS, and INP metrics with one-click in-page element highlighting, inspect H1–H6 heading hierarchy, filter headers and links instantly, run cancellable rate-limited broken link checks, and preview Open Graph and X social cards in Auto, Light, or Dark theme.
One-Click Bilingual Diagnostic Reports — Copy or save clean English or Simplified Chinese Markdown tickets, structured JSON snapshots, CSV tables, and curl reproduction commands for engineering teams and clients.

How to Use:
1. Open any webpage and glance at the SerpHop toolbar badge to see its live HTTP status or redirect hop count.
2. Click the SerpHop icon (or press Alt+Shift+S) to open the 6-tab diagnostic inspector, or click Sidebar to keep it docked alongside your browsing session.
3. Click Locate on any Core Web Vitals metric, heading, link, or image warning to scroll directly to that element on the page, or click Export to download a ready-to-share report.

Privacy First:
SerpHop runs 100% locally in your browser with zero telemetry, zero analytics, and zero external accounts. Your browsing activity and audited page data never leave your device.

Support & Documentation:
Visit https://isot.si/serphop/ for guides, documentation, and issue reporting.

**Category** [REQUIRED]
Developer Tools

**Single Purpose** [REQUIRED]
Audits technical SEO signals, HTTP/client redirect chains, server-versus-client rendered content differences, and AI crawler readiness for the currently inspected webpage.

**Primary Language** [REQUIRED]
English (with built-in Simplified Chinese localization)

---

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `public/icons/icon-128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 | ⬜ Capture before submission | `overview-cwv.png` |
| Screenshot 2 [RECOMMENDED] | 1280×800 | ⬜ Capture before submission | `hops-headers-waterfall.png` |
| Screenshot 3 [RECOMMENDED] | 1280×800 | ⬜ Capture before submission | `ssr-vs-csr-diff.png` |
| Screenshot 4 | 1280×800 | ⬜ Capture before submission | `geo-ai-crawlers-schema.png` |
| Small Promo Tile [RECOMMENDED] | 440×280 | ⬜ Capture before submission | `promo-small.png` |

### Screenshot Notes
- Screenshot 1: Show the Overview tab alongside an audited article displaying the 0–100 SEO Health score, title pixel meter, and live LCP element highlighted on the page.
- Screenshot 2: Show a multi-hop `301 → 302 → 200` waterfall in Hops & Headers with the `301²` toolbar badge and `X-Robots-Tag` conflict alert.
- Screenshot 3: Show the SSR vs CSR tab highlighting a client-only canonical tag and CSR Reliance percentage gauge.
- Screenshot 4: Show the 2026 GEO & Schema tab with Live AI Retrieval Bots (`ALLOW`), `/llms.txt` (`VALID`), and an expanded JSON-LD `@graph` entity tree.

---

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `storage` | permissions | Stores temporary per-tab HTTP redirect chains in session storage so hop data is preserved when the background worker idles, and saves the user's UI language (`EN` / `zh-CN`) and theme (`Auto` / `Light` / `Dark`) preferences locally. |
| `tabs` | permissions | Reads the active tab's URL and window ID to display its captured redirect chain, synchronize the persistent Side Panel when switching tabs, and update the per-tab HTTP status toolbar badge. |
| `scripting` | permissions | Injects the on-page SEO extractor (`content-probe.js`) into tabs that were already open prior to installing or reloading the extension when the user opens the inspector. |
| `webRequest` | permissions | Passively observes main-frame HTTP status codes (`301`, `302`, `307`, `308`, `200`, `404`, `500`), redirect `Location` targets, server IP addresses, and SEO response headers (`X-Robots-Tag`, `Link`, `Cache-Control`, `Strict-Transport-Security`) to render the redirect waterfall. |
| `webNavigation` | permissions | Detects client-side redirects and Single-Page Application (`history.pushState`) route changes so redirect chains stay accurate and on-page SEO metrics refresh automatically on soft navigations. |
| `sidePanel` | permissions | Allows users to dock the SerpHop inspector in Chrome's persistent Side Panel alongside the webpage they are auditing. |
| `http://*/*`, `https://*/*` | host_permissions | Enables technical SEO inspection, redirect header observation, raw server HTML comparison, and `/robots.txt` + `/llms.txt` checks on any public, staging, or localhost website the developer visits. |

---

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | N/A | No |
| Health info | No | No | N/A | No |
| Financial info | No | No | N/A | No |
| Authentication info | No | No | N/A | No |
| Personal communications | No | No | N/A | No |
| Location | No | No | N/A | No |
| Web history | No | No | N/A | No |
| User activity | No | No | N/A | No |
| Website content | No | No | Analyzed locally in memory only | No |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

---

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
https://isot.si/serphop/privacy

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
| 0.1.0 | 2026-12-30 | Initial dual-engine MV3 release: 3-layer HTTP/JS/SPA redirect tracer, HTTP header vs HTML conflict detector, 9-signal SSR vs CSR semantic differ, 2026 GEO crawler & `/llms.txt` validator, JSON-LD `@graph` auditor, live CWV element locator, and 1-click Markdown/JSON/CSV report export. | Ready for Submission |

## Review Notes

### Known Issues / Limitations
- Browser-internal pages (`chrome://*`, `edge://*`, `about:*`, and Chrome Web Store pages) restrict extension content scripts by browser security policy; SerpHop displays a clear local-page notice and clears the toolbar badge on those tabs.
