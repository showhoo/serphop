<p align="center"><img src="public/icons/icon-128.png" width="96" alt="SerpHop"></p>

<h1 align="center">SerpHop (搜跃)</h1>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <b><a href="README.de.md">Deutsch</a></b> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a></p>

> **Technisches SEO-Audit per Klick, verlustfreier HTTP/JS/SPA-Weiterleitungs-Tracer, semantischer SSR-vs.-CSR-Differ, Live-CWV und 2026-AI/GEO-Prüfer.**

**SerpHop** (`serphop@isot.si`) ist eine vollständig lokal arbeitende Manifest-V3-Browsererweiterung ohne jegliche Telemetrie für **Firefox 140+** (Desktop & Android `142+`) sowie **Chromium 116+** (Chrome, Edge, Brave). Sie vereint On-Page-Audits, lückenloses Multi-Hop-Redirect-Tracing, den semantischen Abgleich von rohem SSR-HTML gegen das hydrierte CSR-DOM, Live-Core-Web-Vitals und die 2026-AI-Search-/GEO-Bereitschaftsprüfung in einem nicht minifizierten Inspektor unter `< 180 KiB`.

<p align="center"><b><a href="https://microsoftedge.microsoft.com/addons/detail/haadcofkfcekadfdhobabbfpmpnffkdb">Für Microsoft Edge installieren</a></b> · <a href="https://isot.si/serphop/">Homepage</a> · <a href="AMO-REVIEWER-NOTES.md">AMO-Prüfhinweise</a> · <a href="CHROMEWEBSTORE.md">Chrome-Web-Store-Spezifikation</a> · <a href="LICENSE">Lizenz</a></p>

---

## Kernfunktionen

### 1. Verlustfreier 3-Schichten-HTTP-, Client- & SPA-Weiterleitungs-Tracer
- **Übersteht MV3-Background-Ruhephasen**: Speichert Hop-Wasserfälle pro Tab atomar über eine serialisierte Schreibwarteschlange (`enqueueTabMutation`) in `storage.session` — inklusive **60-Tab-LRU-Verdrängung** und **20-Hop-Schleifenbegrenzung** (mit Sliding-Window-Verdrängung für SPA-Routen).
- **Vollständige Hop-Taxonomie**:
  - Serverseitige HTTP-Weiterleitungen `301`, `302`, `303`, `307`, `308` mit Latenz pro Hop (`ms`), Server-IP und Cache-Headern.
  - Synthetische Kennzeichnung **`307 (HSTS Browser Upgrade)`**, damit interne Browser-Upgrades von `http://` auf `https://` niemals fälschlich als temporäre Server-Weiterleitung gewertet werden.
  - **`<meta http-equiv="refresh">`** (inkl. Warnung bei Verzögerung `> 15s`) sowie unaktivierte **`< 5000ms`-JavaScript-Weiterleitungen** — umgeht die fehlenden `client_redirect`-Qualifier aus Firefox Bugzilla #1595621 und respektiert zugleich mobile Touch-Ereignisse sowie echte Klicks.
  - **`SPA Route (pushState)`**-Soft-Navigationen mit `getAuthoritativeHttpHop()`, wodurch die ursprünglichen Dokument-Header erhalten bleiben und veraltete `NOIX`-Badges sauber zurückgesetzt werden.
- **Live-HTTP-Header-Fallback ohne Neuladen**: Für bereits vorab geöffnete oder wiederhergestellte Tabs ruft `probeLiveUrlHeaders` aktuelle Antwort-Header ohne Reload ab; zusätzlich steht ein 1-Klick-**Reload**-Button bereit.
- **HTTP-Header-vs.-HTML-Kreuzprüfung**: Trennt mehrzeilige `X-Robots-Tag`-Header strikt nach Bot-Geltungsbereich (sodass z. B. `ia_archiver: noindex`, `adsbot-google: noindex` oder `googlebot-news: noindex` nicht auf andere Crawler übergreifen) und erkennt Konflikte zwischen `Link`-Canonicals nach RFC 8288 und `<link rel="canonical">`, fehlendes HSTS unter HTTPS sowie `Cache-Control: no-store`-bfcache-Verluste.

#### Dynamisches 4-Zeichen-Toolbar-Badge

| Badge | Farbe | Bedeutung |
|---|---|---|
| `200` | `#16A34A` Smaragdgrün | Direktes `200 OK` ohne Weiterleitung |
| `301` / `302` / `307` / `308` / `META` / `JS` | `#D97706` Bernstein | Einzelne Server-, Meta-Refresh- oder JS-Weiterleitung |
| `301²` / `301³` / `301+` | `#EA580C` Tieforange | Mehrstufige Weiterleitungskette (2, 3 oder 4+ Hops) |
| `404` / `410` / `500` / `NOIX` / `ERR` | `#DC2626` Alarmrot | HTTP-4xx/5xx-Fehler, aktives `noindex` oder Netzwerkfehler |

---

### 2. Semantischer 9-Signal-Abgleich: Rohes SSR-HTML vs. hydriertes CSR-DOM
Da Live-KI-Abrufcrawler clientseitiges JavaScript kaum ausführen, parst SerpHop das rohe Server-HTML sicher über einen inerten `DOMParser` und vergleicht **9 Signale** mit dem hydrierten DOM. Zwischen **Same-Origin Session** (für authentifizierte Staging-Systeme) und **Clean Crawler (No Cookies)** lässt sich direkt umschalten.

| # | Signal | Kernprüfungen & Sonderfälle |
|---|---|---|
| 1 | `<title>` | Schließt Inline-`<svg><title>`-Icons strikt aus und zählt doppelte Tags |
| 2 | Meta Description | Vergleicht SSR- und CSR-Text inkl. Zählung doppelter Tags |
| 3 | Canonical URL | Meldet per JS injizierte oder veränderte Canonicals als `CRITICAL` |
| 4 | Mehrere Meta-Robots-Tags | Führt mehrere `<meta name="robots">`-/`googlebot`-Tags zusammen und fängt den fatalen **`SSR noindex` + `CSR index`-Deadlock** ab |
| 5 | `hreflang`-Menge | Vergleicht alternative Sprachdeklarationen vor und nach der Hydrierung |
| 6 | `H1` & `H1–H6`-Struktur | Erkennt leere SSR-Gerüste sowie JS-bedingte Überschriftenänderungen |
| 7 | Sichtbare Wortzahl & CSR-Abhängigkeit `%` | Berechnet den CSR-Anteil (`> 40%` Warnung, `> 75%` kritisch) |
| 8 | Crawlbare `<a href>`-Links | Trennt echte Links von JS-Pseudolinks (`javascript:`, fehlendes `href`) |
| 9 | JSON-LD-`@type`-Entitäten | Kennzeichnet `CSR-Injected Schema` als unsichtbar für Nicht-JS-Crawler |

---

### 3. 2026-AI-Search-/GEO-Bereitschaft & JSON-LD-`@graph`-Inspektor
- **`/robots.txt`-Pfadmatcher nach RFC 9309**: Unterstützt UTF-8-Prozentkodierung nach §2.2.2 für Nicht-ASCII-Zeichen, einen linearen `*`-Glob-Matcher, `$`-Endanker, Longest-Path-Vorrang und `Allow`-Tie-Breaking gegen die exakte aktuelle URL:
  - **8 Live-KI-Abruf- & Zitierbots**: `OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Perplexity-User`, `Claude-SearchBot`, `Claude-User`, `Googlebot`, `Bingbot`
  - **6 Modell-Training-Crawler**: `GPTBot`, `ClaudeBot`, `Google-Extended`, `CCBot`, `Applebot-Extended`, `Bytespider`
  - **Seitenbezogene KI-Direktiven**: `noai`, `noimageai`, `nosnippet`, `max-snippet:0`
- **`/llms.txt`-, `/llms-full.txt`- & XML-`sitemap.xml`-Validator**: Verwirft SPA-Soft-404-HTML-Antworten (`200 OK` mit `text/html` oder `<!DOCTYPE html>`) und prüft XML-`<urlset>`/`<sitemapindex>`-Sitemaps (erste `Sitemap:`-Direktive aus `/robots.txt` oder `/sitemap.xml`) innerhalb eines **2-MB-Streaming-Speicherlimits**.
- **JSON-LD-`@graph`-Inspektor**: Flacht verschachtelte `@graph`-Arrays ab, lokalisiert JSON-Syntaxfehler samt Zeile, Spalte und Offset und prüft empfohlene Felder sowie `sameAs`-Autoritätslinks.

---

### 4. On-Page-SEO, Live-CWV, 6-Tab-UI & 1-Klick-Exporte
- **SERP-Pixelmessung & Live-Vorschau**: Canvas-2D-Pixelmessung mit interaktiver Google-SERP-Vorschau für **Desktop (`600px`)** und **Mobil (`540px`)** inkl. Kopierbuttons.
- **Vereinheitlichtes `hreflang`-Cluster-Audit**: Führt HTML-`<link rel="alternate" hreflang>` und HTTP-`Link`-Header nach RFC 8288 zusammen und meldet fehlende Selbstreferenzen sowie doppelte Sprachkonflikte.
- **Moderne Bildformat-Erkennung**: Erkennt Optimierungen über `<picture>`, `/_next/image`, Cloudflare `/cdn-cgi/image/` und Cloudinary und warnt bei `loading="lazy"` auf Above-the-Fold-LCP-Bildern.
- **Live-Core-Web-Vitals & Deep-DOM-Hervorhebung**: Erfasst `TTFB`, `LCP`, `CLS` und `INP` per gepuffertem `PerformanceObserver` mit 1-Klick-**Locate in Page** und Hervorhebung tiefer DOM-Knoten (`depth <= 64`, `data-serphop-highlight`).
- **6-Tab-Oberfläche** (Standardkürzel `Alt+Shift+S`):
  - **Tabs**: `Overview`, `Hops & Headers`, `SSR vs CSR`, `GEO & Schema`, `Outline & Links`, `Media & Social`
  - **Bedienung**: 3-stufiges Theme (`Auto / Light / Dark`), sofortiger `EN / zh-CN`-Wechsel, dauerhafte Sidebar / Side Panel, Sofortfilter für Header und Links, abbrechbarer **`5 req/s`-Broken-Link-Checker** sowie OG-/X-Card-Vorschauen mit `referrerPolicy="no-referrer"`.
- **1-Klick-Export ohne `downloads`-Berechtigung**: Kopiert oder speichert lokalisierte (`EN` / `zh-CN`) **Markdown**-Tickets, **JSON**-Snapshots, **CSV**-Tabellen und POSIX-sichere `curl -IL`-Befehle ohne die Berechtigung `downloads`.

---

## Build, Tests & Paketierung aus dem Quellcode

### Voraussetzungen
- **Node.js `>= 22.0.0`** und `npm` (keine nativen C++-Addons oder Python-Abhängigkeiten)

### Schnellprüfung
```bash
npm ci
npm run check
```

| Skript | Beschreibung |
|---|---|
| `npm run icons` | Erstellt RGBA-PNG-Icons (`16`, `32`, `48`, `128`) über reines `node:zlib` |
| `npm run typecheck` | Strikte TypeScript-Prüfung über `src/` und `test/` |
| `npm run build` | Generiert Icons und kompiliert unminifizierte ES2022-Module (`tsc -p tsconfig.json`) |
| `npm test` | Führt **`36/36` Tests in 10 Suites** aus — inkl. Live-Headless-Chrome-CDP-E2E (`browser-e2e.test.ts`), lokalen HTTP-Fixtures, XSS/CSV/Shell-Härtung und AMO-Compliance |
| `npm run ext:build` | Erstellt entpackte Builds (`dist-firefox/`, `dist-chromium/`) und Store-Archive |
| `npm run check` | Führt `typecheck`, `build`, `test` und `ext:build` nacheinander aus |

### Ausgabedateien (`dist-extension/`)
- `dist-extension/serphop-firefox-0.1.0.xpi` — Mozilla-AMO-MV3-Paket (`web-ext lint --warnings-as-errors`: **`0 errors / 0 warnings / 0 notices`**)
- `dist-extension/serphop-firefox-0.1.0-source.zip` — Reproduzierbares AMO-Quellarchiv
- `dist-extension/serphop-chromium-0.1.0.zip` — Chrome-Web-Store- / Edge-MV3-Paket

---

## Entpackt im Browser laden

- **Firefox 140+**: `about:debugging#/runtime/this-firefox` öffnen → **Temporäres Add-on laden…** → `dist-firefox/manifest.json` wählen (oder `dist-extension/serphop-firefox-0.1.0.xpi` verwenden).
- **Chrome / Edge / Brave 116+**: `chrome://extensions` öffnen → **Entwicklermodus** aktivieren → **Entpackte Erweiterung laden** → `dist-chromium/` wählen.

---

## Datenschutz- & Sicherheitsarchitektur

- **100 % lokal & null Telemetrie**: Deklariert `data_collection_permissions: { required: ["none"] }` für Firefox `140+`. Es gibt keinerlei Analyse-Dienste, Konten, Absturzberichte oder Verbindungen zu `isot.si` bzw. Drittanbietern.
- **Minimale Berechtigungen**: Fordert niemals `downloads`, `cookies`, `history` oder `webRequestBlocking` an. Temporäre Weiterleitungsketten verbleiben ausschließlich in `storage.session` und werden beim Schließen des Tabs oder Browsers gelöscht.
- **Kein XSS & strikte CSP**: Kein `eval()`, `new Function()`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, keine Inline-Skripte/-Handler und keine externen CDNs. Die gesamte UI entsteht sicher über `document.createElement` und `textContent` (`src/shared/dom-safe.ts`).
- **Gehärtete Exporte**: Neutralisiert HTML/Markdown-Tags, CSV-Formelpräfixe (`=`, `+`, `@`) und Shell-Metazeichen in `curl -IL`-Snippets.

---

## Homepage & Lizenz

- **Homepage**: [https://isot.si/serphop/](https://isot.si/serphop/)
- **AMO-Prüfhinweise**: [AMO-REVIEWER-NOTES.md](AMO-REVIEWER-NOTES.md)
- **Chrome-Web-Store-Spezifikation**: [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md)
- **Lizenz**: [MIT License](LICENSE) © 2026 [showhoo](https://github.com/showhoo)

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
