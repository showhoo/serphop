<p align="center"><img src="public/icons/icon-128.png" width="96" alt="SerpHop"></p>

<h1 align="center">SerpHop (搜跃)</h1>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <b><a href="README.ko.md">한국어</a></b> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a></p>

> **원클릭 테크니컬 SEO 진단, 무손실 HTTP/JS/SPA 리디렉션 추적, SSR/CSR 시맨틱 비교, 실시간 CWV 및 2026 AI/GEO 준비도 검사기.**

**SerpHop**(`serphop@isot.si`)은 **Firefox 140+**(데스크톱 및 Android `142+`)와 **Chromium 116+**(Chrome, Edge, Brave)를 지원하는 100% 로컬 실행, 텔레메트리 제로 Manifest V3 브라우저 확장 프로그램입니다. 페이지 내 기술 감사, 무손실 다중 홉 리디렉션 추적, SSR 원본 HTML과 하이드레이션된 CSR DOM 비교, 실시간 Core Web Vitals, 2026 AI 검색/생성형 엔진 최적화(GEO) 검증 기능을 `< 180 KiB`의 난독화되지 않은 단일 인스펙터에 통합했습니다.

<p align="center"><b><a href="https://microsoftedge.microsoft.com/addons/detail/haadcofkfcekadfdhobabbfpmpnffkdb">Microsoft Edge에 설치</a></b> · <a href="https://isot.si/serphop/">홈페이지</a> · <a href="AMO-REVIEWER-NOTES.md">AMO 심사 노트</a> · <a href="CHROMEWEBSTORE.md">Chrome 웹 스토어 명세</a> · <a href="LICENSE">라이선스</a></p>

---

## 핵심 기능

### 1. 3계층 무손실 HTTP / 클라이언트 / SPA 리디렉션 경로 추적기
- **MV3 백그라운드 절전 후에도 체인 유지**: 직렬화 쓰기 큐(`enqueueTabMutation`)를 통해 탭별 홉 워터폴을 `storage.session`에 원자적으로 저장합니다. **60개 탭 LRU 제거**와 **20홉 루프 상한**(SPA 라우트용 슬라이딩 윈도우 제거 포함)을 적용해 긴 세션에서도 안정적입니다.
- **전체 리디렉션 유형 정확히 분류**:
  - 서버 HTTP `301`, `302`, `303`, `307`, `308` 리디렉션의 홉별 지연 시간(`ms`), 서버 IP, 캐시 상태 헤더 기록.
  - 브라우저 내부의 **`307 (HSTS Browser Upgrade)`** 를 별도로 구분해 `http://` → `https://` 업그레이드를 임시 서버 리디렉션으로 오탐하지 않습니다.
  - **`<meta http-equiv="refresh">`**(`> 15s` 지연 경고 포함) 및 사용자 조작 없는 **`< 5000ms` JavaScript 리디렉션**을 포착하여 모바일 터치와 신뢰된 클릭을 존중하면서도 Firefox Bugzilla #1595621의 `client_redirect` 누락 한계를 해결합니다.
  - **`SPA Route (pushState)`** 소프트 내비게이션을 추적하고, `getAuthoritativeHttpHop()`으로 기존 문서 응답 헤더를 보존하면서 만료된 `NOIX` 배지를 정확히 해제합니다.
- **새로고침 없는 실시간 HTTP 헤더 폴백**: 인스펙터 실행 전 이미 열려 있거나 복원된 탭에서는 `probeLiveUrlHeaders`가 새로고침 없이 헤더를 조회하며, 원클릭 **Reload** 버튼도 제공합니다.
- **HTTP 헤더 vs. HTML 교차 감사**: 다중 `X-Robots-Tag` 헤더를 봇 스코프별로 엄격히 격리해(`ia_archiver: noindex`, `adsbot-google: noindex`, `googlebot-news: noindex` 등의 크롤러 간 간섭 차단) RFC 8288 HTTP `Link` canonical과 HTML `<link rel="canonical">` 불일치, HTTPS HSTS 누락, `Cache-Control: no-store` bfcache 패널티를 진단합니다.

#### 4문자 동적 툴바 배지

| 배지 | 색상 | 의미 |
|---|---|---|
| `200` | `#16A34A` 에메랄드 | 리디렉션 없는 직접 `200 OK` |
| `301` / `302` / `307` / `308` / `META` / `JS` | `#D97706` 앰버 | 단일 홉 서버, Meta Refresh 또는 JS 리디렉션 |
| `301²` / `301³` / `301+` | `#EA580C` 딥 오렌지 | 다중 홉 리디렉션 체인(2, 3, 4홉 이상) |
| `404` / `410` / `500` / `NOIX` / `ERR` | `#DC2626` 경고 레드 | HTTP 4xx/5xx 오류, 활성 `noindex` 차단 또는 네트워크 오류 |

---

### 2. SSR 원본 HTML vs. 하이드레이션된 CSR DOM 9대 시그널 비교
실시간 AI 검색 크롤러는 대부분 클라이언트 측 JavaScript를 실행하지 않습니다. SerpHop은 안전한 오프라인 `DOMParser`로 원본 HTML을 파싱해 라이브 DOM과 **9개 핵심 시그널**을 비교합니다. 로그인된 스테이징 환경용 **Same-Origin Session**과 **Clean Crawler (No Cookies)** 모드를 전환할 수 있습니다.

| # | 시그널 | 주요 점검 항목 및 엣지 케이스 |
|---|---|---|
| 1 | `<title>` | 인라인 `<svg><title>` 아이콘을 제외하고 중복 태그 수를 집계 |
| 2 | Meta Description | SSR/CSR 문구 차이와 중복 태그 수 검사 |
| 3 | Canonical URL | JS가 주입하거나 변조한 Canonical을 `CRITICAL`로 경고 |
| 4 | 다중 태그 Meta Robots | 여러 `<meta name="robots">` / `googlebot` 태그를 통합해 치명적인 **`SSR noindex` + `CSR index` 데드락** 탐지 |
| 5 | `hreflang` 집합 | 하이드레이션 전후의 다국어 대체 링크 구성 비교 |
| 6 | `H1` 및 `H1–H6` 트리 | 빈 SSR 셸과 JS로 변경된 제목 계층 구조 식별 |
| 7 | 가시 단어 수 및 CSR 의존도 `%` | 클라이언트 렌더링 비중 산출(`> 40%` 경고, `> 75%` 심각) |
| 8 | 크롤 가능한 `<a href>` | 일반 링크와 JS 의사 링크(`javascript:`, 빈 `href`) 구분 |
| 9 | JSON-LD `@type` 엔티티 | 비 JS 크롤러가 놓치는 `CSR-Injected Schema` 경고 |

---

### 3. 2026 AI 검색 / GEO 준비도 및 JSON-LD `@graph` 인스펙터
- **RFC 9309 `/robots.txt` 경로 매처**: §2.2.2 비 ASCII UTF-8 퍼센트 인코딩 정규화, 선형 시간 `*` 와일드카드, `$` 종료 앵커, 최장 경로 우선순위, `Allow` 동률 우선 규칙을 구현해 현재 URL 기준으로 정확히 평가합니다.
  - **실시간 AI 검색·인용 봇(8종)**: `OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Perplexity-User`, `Claude-SearchBot`, `Claude-User`, `Googlebot`, `Bingbot`
  - **모델 학습 크롤러(6종)**: `GPTBot`, `ClaudeBot`, `Google-Extended`, `CCBot`, `Applebot-Extended`, `Bytespider`
  - **페이지 수준 AI 지시어**: `noai`, `noimageai`, `nosnippet`, `max-snippet:0`
- **`/llms.txt`, `/llms-full.txt` 및 XML `sitemap.xml` 검증기**: `200 OK`로 `text/html`이나 `<!DOCTYPE html>`을 반환하는 SPA 소프트 404를 차단하고, **2 MB 스트리밍 메모리 상한** 내에서 `<urlset>` / `<sitemapindex>` 사이트맵(`/robots.txt`의 첫 `Sitemap:` 또는 `/sitemap.xml`)을 검증합니다.
- **JSON-LD `@graph` 인스펙터**: 중첩된 `@graph` 배열을 평탄화하고, JSON 구문 오류를 줄·열·문자 오프셋으로 정확히 표시하며 권장 필드와 `sameAs` 권위 엔티티 링크를 점검합니다.

---

### 4. 온페이지 SEO, 실시간 CWV, 6탭 UI 및 원클릭 내보내기
- **SERP 픽셀 측정기 및 실시간 미리보기**: Canvas 2D 픽셀 폭을 계산해 Google SERP **데스크톱(`600px`)** / **모바일(`540px`)** 미리보기와 원클릭 복사 버튼을 제공합니다.
- **통합 다국어 `hreflang` 클러스터 감사**: HTML `<link rel="alternate" hreflang>`과 RFC 8288 HTTP `Link` 헤더를 합산해 자기 참조 누락 및 중복 언어 충돌을 찾습니다.
- **최신 이미지 포맷 감지**: `<picture>`, `/_next/image`, Cloudflare `/cdn-cgi/image/`, Cloudinary 최적화를 인식하고, 첫 화면 LCP 이미지의 잘못된 `loading="lazy"` 속성을 경고합니다.
- **실시간 Core Web Vitals 및 깊은 DOM 강조 표시**: 버퍼링된 `PerformanceObserver`로 `TTFB`, `LCP`, `CLS`, `INP`를 수집하고 원클릭 **Locate in Page** 스크롤 및 깊은 DOM(`depth <= 64`) 하이라이트(`data-serphop-highlight`)를 지원합니다.
- **6탭 작업 공간**(기본 단축키 `Alt+Shift+S`):
  - **탭 구성**: `Overview`, `Hops & Headers`, `SSR vs CSR`, `GEO & Schema`, `Outline & Links`, `Media & Social`
  - **편의 기능**: `Auto / Light / Dark` 3단계 테마, `EN / zh-CN` 즉시 전환, 고정 사이드바 / 사이드 패널, 헤더·링크 실시간 키워드 필터, 중단 가능한 **`5 req/s` 깨진 링크 검사기**, `referrerPolicy="no-referrer"` 적용 OG / X 카드 미리보기.
- **`downloads` 권한 없는 원클릭 내보내기**: 별도 `downloads` 권한 없이 현재 언어(`EN` / `zh-CN`)에 맞춘 **Markdown** 진단 티켓, **JSON** 스냅샷, **CSV** 표 및 POSIX 안전한 `curl -IL` 재현 명령을 복사하거나 저장합니다.

---

## 소스에서 빌드, 테스트 및 패키징

### 요구 사항
- **Node.js `>= 22.0.0`** 및 `npm` (네이티브 C++ 애드온이나 Python 불필요)

### 빠른 검증
```bash
npm ci
npm run check
```

| 스크립트 | 설명 |
|---|---|
| `npm run icons` | 순수 `node:zlib`으로 RGBA PNG 아이콘(`16`, `32`, `48`, `128`) 생성 |
| `npm run typecheck` | `src/` 및 `test/` 전체 엄격 TypeScript 타입 검사 |
| `npm run build` | 아이콘 생성 및 난독화 없는 ES2022 모듈 컴파일(`tsc -p tsconfig.json`) |
| `npm test` | 라이브 Headless Chrome CDP E2E(`browser-e2e.test.ts`), 로컬 HTTP 픽스처, XSS/CSV/셸 보안 강화, AMO 준수를 포함한 **10개 스위트 `36/36` 테스트** 실행 |
| `npm run ext:build` | 언팩 빌드(`dist-firefox/`, `dist-chromium/`) 및 스토어 제출용 아카이브 생성 |
| `npm run check` | `typecheck`, `build`, `test`, `ext:build` 순차 실행 |

### 빌드 산출물 (`dist-extension/`)
- `dist-extension/serphop-firefox-0.1.0.xpi` — Mozilla AMO MV3 패키지(`web-ext lint --warnings-as-errors`: **`0 errors / 0 warnings / 0 notices`**)
- `dist-extension/serphop-firefox-0.1.0-source.zip` — AMO 심사용 재현 가능 소스 아카이브
- `dist-extension/serphop-chromium-0.1.0.zip` — Chrome 웹 스토어 / Edge MV3 패키지

---

## 브라우저에 언팩 확장 프로그램 로드

- **Firefox 140+**: `about:debugging#/runtime/this-firefox` → **임시 부가 기능 로드…** → `dist-firefox/manifest.json` 선택(또는 `dist-extension/serphop-firefox-0.1.0.xpi` 사용).
- **Chrome / Edge / Brave 116+**: `chrome://extensions` → **개발자 모드** 활성화 → **압축해제된 확장 프로그램을 로드합니다** → `dist-chromium/` 선택.

---

## 개인정보 보호 및 보안 아키텍처

- **100% 로컬 실행 및 텔레메트리 제로**: Firefox `140+`용으로 `data_collection_permissions: { required: ["none"] }`을 선언했습니다. 분석, 계정, 크래시 리포트 또는 `isot.si`/외부 서버로의 전송이 전혀 없습니다.
- **최소 권한 원칙**: `downloads`, `cookies`, `history`, `webRequestBlocking` 권한을 요청하지 않습니다. 임시 리디렉션 체인은 `storage.session`에만 보관되며 탭 종료나 브라우저 종료 시 자동 삭제됩니다.
- **제로 XSS 및 엄격한 CSP**: `eval()`, `new Function()`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, 인라인 스크립트/핸들러, 원격 CDN을 전혀 사용하지 않습니다. 모든 UI는 `src/shared/dom-safe.ts`(`document.createElement` + `textContent`)로 안전하게 생성합니다.
- **안전한 내보내기**: HTML/Markdown 태그, CSV 수식 접두사(`=`, `+`, `@`) 및 `curl -IL` 내부 셸 메타문자를 안전하게 이스케이프합니다.

---

## 홈페이지 및 라이선스

- **홈페이지**: [https://isot.si/serphop/](https://isot.si/serphop/)
- **AMO 심사 노트**: [AMO-REVIEWER-NOTES.md](AMO-REVIEWER-NOTES.md)
- **Chrome 웹 스토어 명세**: [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md)
- **라이선스**: [MIT License](LICENSE) © 2026 [showhoo](https://github.com/showhoo)

## 유지 관리자

<p>
  <a href="https://isot.si/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://isot.si/assets/brand/badge-maintained-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="https://isot.si/assets/brand/badge-maintained-light.svg">
      <img alt="Powered by isot.si" src="https://isot.si/assets/brand/badge-maintained-dark.svg" height="28">
    </picture>
  </a>
</p>
