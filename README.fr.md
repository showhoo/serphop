<p align="center"><img src="public/icons/icon-128.png" width="96" alt="SerpHop"></p>

<h1 align="center">SerpHop (搜跃)</h1>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <a href="README.de.md">Deutsch</a> · <b><a href="README.fr.md">Français</a></b> · <a href="README.es.md">Español</a></p>

> **Audit SEO technique en 1 clic, traceur sans perte des redirections HTTP/JS/SPA, comparateur sémantique SSR vs CSR, CWV en direct et inspecteur IA/GEO 2026.**

**SerpHop** (`serphop@isot.si`) est une extension navigateur Manifest V3 100 % locale et sans télémétrie pour **Firefox 140+** (Desktop et Android `142+`) et **Chromium 116+** (Chrome, Edge, Brave). Elle réunit l’audit technique on-page, le traçage sans perte des chaînes de redirection, la comparaison sémantique entre HTML SSR brut et DOM CSR hydraté, les Core Web Vitals en direct et la vérification GEO / recherche IA 2026 dans un inspecteur non minifié de `< 180 KiB`.

<p align="center"><b><a href="https://microsoftedge.microsoft.com/addons/detail/haadcofkfcekadfdhobabbfpmpnffkdb">Installer sur Microsoft Edge</a></b> · <a href="https://isot.si/serphop/">Page d’accueil</a> · <a href="AMO-REVIEWER-NOTES.md">Notes d’audit AMO</a> · <a href="CHROMEWEBSTORE.md">Spécification Chrome Web Store</a> · <a href="LICENSE">Licence</a></p>

---

## Fonctionnalités clés

### 1. Traceur sans perte à 3 couches (HTTP, client et SPA)
- **Résiste à la mise en veille MV3** : enregistre de manière atomique les cascades de redirection par onglet dans `storage.session` via une file d’écriture sérialisée (`enqueueTabMutation`), avec **éviction LRU à 60 onglets** et **plafond anti-boucle de 20 sauts** (éviction à fenêtre glissante pour les routes SPA).
- **Taxonomie complète des redirections** :
  - Redirections serveur HTTP `301`, `302`, `303`, `307`, `308` avec latence par saut (`ms`), IP serveur et en-têtes de cache.
  - Distinction synthétique **`307 (HSTS Browser Upgrade)`** afin de ne jamais confondre une mise à niveau locale `http://` → `https://` avec une redirection temporaire du serveur.
  - Détection de **`<meta http-equiv="refresh">`** (incluant l’alerte de délai `> 15s`) et des redirections **JavaScript `< 5000ms`** sans interaction utilisateur, contournant l’absence de qualificateurs `client_redirect` de Firefox Bugzilla #1595621 tout en respectant le tactile mobile et les clics de confiance.
  - Suivi des navigations douces **`SPA Route (pushState)`** avec `getAuthoritativeHttpHop()` pour préserver les en-têtes du document et effacer proprement les badges `NOIX` obsolètes.
- **Repli HTTP en direct sans rechargement** : pour les onglets déjà ouverts ou restaurés sans historique de navigation capturé, `probeLiveUrlHeaders` récupère les en-têtes à la demande, accompagné d’un bouton **Reload** en 1 clic.
- **Audit croisé en-têtes HTTP vs HTML** : isole strictement chaque directive d’en-tête `X-Robots-Tag` par robot (évitant la contamination croisée de `ia_archiver: noindex`, `adsbot-google: noindex` ou `googlebot-news: noindex`), signale les écarts entre canonical HTTP `Link` (RFC 8288) et `<link rel="canonical">`, l’absence de HSTS en HTTPS et les pénalités bfcache dues à `Cache-Control: no-store`.

#### Badge dynamique sur 4 caractères

| Badge | Couleur | Signification |
|---|---|---|
| `200` | `#16A34A` Émeraude | Réponse directe `200 OK` sans redirection |
| `301` / `302` / `307` / `308` / `META` / `JS` | `#D97706` Ambre | Redirection unique (serveur, Meta Refresh ou JS) |
| `301²` / `301³` / `301+` | `#EA580C` Orange profond | Chaîne de redirections multiples (2, 3 ou 4+ sauts) |
| `404` / `410` / `500` / `NOIX` / `ERR` | `#DC2626` Rouge alerte | Erreur HTTP 4xx/5xx, blocage `noindex` actif ou erreur réseau |

---

### 2. Comparateur sémantique HTML SSR brut vs DOM CSR hydraté (9 signaux)
Les robots IA de récupération en temps réel exécutent rarement le JavaScript côté client. SerpHop analyse le HTML serveur brut via un `DOMParser` inerte et compare **9 signaux** au DOM hydraté. Basculez instantanément entre **Same-Origin Session** (préproduction authentifiée) et **Clean Crawler (No Cookies)**.

| # | Signal | Vérifications clés et cas limites |
|---|---|---|
| 1 | `<title>` | Exclut strictement les `<svg><title>` intégrés et compte les doublons |
| 2 | Meta Description | Compare SSR et CSR et signale les balises en double |
| 3 | URL canonique | Signale comme `CRITICAL` toute canonical injectée ou modifiée par JS |
| 4 | Meta Robots multi-balises | Agrège plusieurs balises `<meta name="robots">` / `googlebot` et détecte le blocage fatal **`SSR noindex` + `CSR index`** |
| 5 | Ensemble `hreflang` | Compare les balises de langues alternatives avant et après hydratation |
| 6 | `H1` et arbre `H1–H6` | Repère les squelettes SSR vides et les changements de hiérarchie dus à JS |
| 7 | Mots visibles & ratio CSR `%` | Mesure la dépendance au rendu client (`> 40%` alerte, `> 75%` critique) |
| 8 | Liens `<a href>` explorables | Distingue les vrais liens des pseudo-liens JS (`javascript:`, `href` manquant) |
| 9 | Entités JSON-LD `@type` | Signale les `CSR-Injected Schema` invisibles sans exécution JS |

---

### 3. Préparation recherche IA / GEO 2026 & inspecteur JSON-LD `@graph`
- **Moteur `/robots.txt` conforme RFC 9309** : normalisation UTF-8 en pourcentage pour les chemins non-ASCII (§2.2.2), correspondance `*` en temps linéaire, ancres `$`, priorité au chemin le plus long et arbitrage en faveur de `Allow` sur l’URL exacte :
  - **8 robots IA de recherche et citation en direct** : `OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Perplexity-User`, `Claude-SearchBot`, `Claude-User`, `Googlebot`, `Bingbot`
  - **6 robots d’entraînement de modèles** : `GPTBot`, `ClaudeBot`, `Google-Extended`, `CCBot`, `Applebot-Extended`, `Bytespider`
  - **Directives IA de page** : `noai`, `noimageai`, `nosnippet`, `max-snippet:0`
- **Validateur `/llms.txt`, `/llms-full.txt` et XML `sitemap.xml`** : rejette les faux positifs soft-404 de SPA (`200 OK` renvoyant `text/html` ou `<!DOCTYPE html>`) et valide les sitemaps `<urlset>` / `<sitemapindex>` (première directive `Sitemap:` de `/robots.txt` ou `/sitemap.xml`) sous un **plafond mémoire en streaming de 2 Mo**.
- **Inspecteur JSON-LD `@graph`** : aplatit les tableaux `@graph` imbriqués, localise les erreurs de syntaxe JSON (ligne, colonne et offset) et vérifie les champs recommandés ainsi que les liens d’autorité `sameAs`.

---

### 4. SEO on-page, CWV en direct, interface à 6 onglets et exports en 1 clic
- **Mesure en pixels & aperçu SERP** : calcul Canvas 2D et aperçus Google SERP interactifs **Desktop (`600px`)** et **Mobile (`540px`)** avec copie rapide.
- **Audit unifié des clusters `hreflang`** : fusionne HTML `<link rel="alternate" hreflang>` et en-têtes HTTP `Link` (RFC 8288), détectant les auto-références manquantes et les doublons conflictuels.
- **Détection des formats d’image modernes** : reconnaît `<picture>`, `/_next/image`, Cloudflare `/cdn-cgi/image/` et Cloudinary, et alerte sur les images LCP au-dessus de la ligne de flottaison utilisant `loading="lazy"`.
- **Core Web Vitals en direct & surlignage DOM profond** : collecte `TTFB`, `LCP`, `CLS` et `INP` via `PerformanceObserver` avec défilement **Locate in Page** et surlignage jusqu’à `depth <= 64` (`data-serphop-highlight`).
- **Interface à 6 onglets** (raccourci par défaut `Alt+Shift+S`) :
  - **Onglets** : `Overview`, `Hops & Headers`, `SSR vs CSR`, `GEO & Schema`, `Outline & Links`, `Media & Social`
  - **Contrôles** : thème à 3 états `Auto / Light / Dark`, bascule `EN / zh-CN`, panneau latéral persistant (**Sidebar / Side Panel**), filtres instantanés sur en-têtes et liens, **vérificateur de liens cassés à `5 req/s`** annulable, et aperçus OG / X Card protégés par `referrerPolicy="no-referrer"`.
- **Exports localisés sans permission `downloads`** : copiez ou enregistrez vos tickets **Markdown**, instantanés **JSON**, tableaux **CSV** et commandes `curl -IL` POSIX sûres (`EN` / `zh-CN`) sans demander la permission `downloads`.

---

## Compilation, tests et empaquetage depuis les sources

### Prérequis
- **Node.js `>= 22.0.0`** et `npm` (aucun addon C++ natif ni dépendance Python)

### Vérification rapide
```bash
npm ci
npm run check
```

| Script | Description |
|---|---|
| `npm run icons` | Génère les icônes PNG RGBA (`16`, `32`, `48`, `128`) via `node:zlib` pur |
| `npm run typecheck` | Vérification TypeScript stricte de `src/` et `test/` |
| `npm run build` | Génère les icônes et compile les modules ES2022 non minifiés (`tsc -p tsconfig.json`) |
| `npm test` | Exécute **`36/36` tests sur 10 suites**, incluant E2E Headless Chrome CDP (`browser-e2e.test.ts`), fixtures HTTP locales, durcissement XSS/CSV/shell et conformité AMO |
| `npm run ext:build` | Produit les builds décompressés (`dist-firefox/`, `dist-chromium/`) et les archives store |
| `npm run check` | Enchaîne `typecheck`, `build`, `test` et `ext:build` |

### Livrables générés (`dist-extension/`)
- `dist-extension/serphop-firefox-0.1.0.xpi` — Paquet MV3 Mozilla AMO (`web-ext lint --warnings-as-errors` : **`0 errors / 0 warnings / 0 notices`**)
- `dist-extension/serphop-firefox-0.1.0-source.zip` — Archive source reproductible pour la revue AMO
- `dist-extension/serphop-chromium-0.1.0.zip` — Paquet MV3 Chrome Web Store / Edge

---

## Charger l’extension non empaquetée

- **Firefox 140+** : ouvrez `about:debugging#/runtime/this-firefox` → **Charger un module complémentaire temporaire…** → sélectionnez `dist-firefox/manifest.json` (ou installez `dist-extension/serphop-firefox-0.1.0.xpi`).
- **Chrome / Edge / Brave 116+** : ouvrez `chrome://extensions` → activez le **Mode développeur** → **Charger l’extension non empaquetée** → sélectionnez `dist-chromium/`.

---

## Confidentialité et architecture de sécurité

- **100 % local et zéro télémétrie** : déclare `data_collection_permissions: { required: ["none"] }` pour Firefox `140+`. Aucune mesure d’audience, aucun compte, aucun rapport de plantage ni appel vers `isot.si` ou des serveurs tiers.
- **Permissions minimales** : ne demande jamais `downloads`, `cookies`, `history` ni `webRequestBlocking`. Les chaînes de redirection temporaires restent dans `storage.session` et sont purgées à la fermeture de l’onglet ou du navigateur.
- **Zéro XSS et CSP stricte** : aucun `eval()`, `new Function()`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, script/gestionnaire inline ni CDN distant. Toute l’interface est construite avec `document.createElement` et `textContent` (`src/shared/dom-safe.ts`).
- **Exports durcis** : neutralise les balises HTML/Markdown, les préfixes de formule CSV (`=`, `+`, `@`) et les métacaractères shell dans les commandes `curl -IL`.

---

## Page d’accueil et licence

- **Page d’accueil** : [https://isot.si/serphop/](https://isot.si/serphop/)
- **Notes d’audit AMO** : [AMO-REVIEWER-NOTES.md](AMO-REVIEWER-NOTES.md)
- **Spécification Chrome Web Store** : [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md)
- **Licence** : [MIT License](LICENSE) © 2026 [showhoo](https://github.com/showhoo)

## Mainteneur

<p>
  <a href="https://isot.si/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://isot.si/assets/brand/badge-maintained-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="https://isot.si/assets/brand/badge-maintained-light.svg">
      <img alt="Powered by isot.si" src="https://isot.si/assets/brand/badge-maintained-dark.svg" height="28">
    </picture>
  </a>
</p>
