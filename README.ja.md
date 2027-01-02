<p align="center"><img src="public/icons/icon-128.png" width="96" alt="SerpHop"></p>

<h1 align="center">SerpHop (搜跃)</h1>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <b><a href="README.ja.md">日本語</a></b> · <a href="README.ko.md">한국어</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a></p>

> **ワンクリックでテクニカル SEO 監査、HTTP/JS/SPA リダイレクト経路の完全追跡、SSR/CSR 差分比較、リアルタイム CWV、2026 年向け AI/GEO 診断を実行できます。**

**SerpHop**（`serphop@isot.si`）は、**Firefox 140+**（デスクトップおよび Android `142+`）と **Chromium 116+**（Chrome、Edge、Brave）に対応した、100% ローカル動作・テレメトリゼロの Manifest V3 ブラウザ拡張機能です。ページ内テクニカル SEO 監査、複数ホップのリダイレクト追跡、SSR 生 HTML とハイドレーション済み CSR DOM のセマンティック差分比較、リアルタイム Core Web Vitals、そして 2026 年の AI 検索 / 生成エンジン最適化（GEO）診断を、`< 180 KiB` の非難読化インスペクターに統合しています。

<p align="center"><b><a href="https://microsoftedge.microsoft.com/addons/detail/haadcofkfcekadfdhobabbfpmpnffkdb">Microsoft Edge でインストール</a></b> · <a href="https://isot.si/serphop/">ホームページ</a> · <a href="AMO-REVIEWER-NOTES.md">AMO レビュアー向け資料</a> · <a href="CHROMEWEBSTORE.md">Chrome Web Store 仕様</a> · <a href="LICENSE">ライセンス</a></p>

---

## 主な機能

### 1. 3 層・欠損ゼロの HTTP / クライアント / SPA リダイレクト経路トレーサー
- **MV3 バックグラウンド休止でも経路を失わない設計**：タブごとのホップ履歴をシリアライズ書き込みキュー（`enqueueTabMutation`）経由で `storage.session` にアトミック保存します。**60 タブ LRU 退避**と **20 ホップのループ上限**（SPA ルート向けのスライディングウィンドウ退避付き）により、長時間の閲覧でも安定して動作します。
- **すべてのリダイレクト種別を正確に識別**：
  - サーバー HTTP `301`、`302`、`303`、`307`、`308` リダイレクトのホップ別レイテンシ（`ms`）、サーバー IP、キャッシュステータス。
  - ブラウザ内部の **`307 (HSTS Browser Upgrade)`** を合成ラベルで区別し、`http://` → `https://` の自動アップグレードをサーバー側の一時リダイレクトと誤認しません。
  - **`<meta http-equiv="refresh">`**（`> 15s` の遅延リフレッシュ警告を含む）およびユーザー操作なしの **`< 5000ms` JavaScript リダイレクト**を検出します。モバイルのタッチ操作や信頼済みクリックを尊重しつつ、Firefox Bugzilla #1595621 による `client_redirect` 修飾子欠落を解消します。
  - **`SPA Route (pushState)`** のソフトナビゲーションを追跡し、`getAuthoritativeHttpHop()` で元のドキュメントヘッダーを保持しながら古い `NOIX` バッジを適切にクリアします。
- **リロード不要のライブ HTTP ヘッダー取得**：拡張機能起動前に開いていたタブや復元タブでは、`probeLiveUrlHeaders` が再読み込みなしでヘッダーを取得します。必要に応じてワンクリックの **Reload** ボタンも利用できます。
- **HTTP ヘッダー vs. HTML クロス監査**：複数行の `X-Robots-Tag` ヘッダーをクローラー単位で厳密に分離（`ia_archiver: noindex`、`adsbot-google: noindex`、`googlebot-news: noindex` などの他ボットへの混入を防止）し、RFC 8288 HTTP `Link` canonical と HTML `<link rel="canonical">` の矛盾、HTTPS での HSTS 欠落、`Cache-Control: no-store` による bfcache 阻害を検出します。

#### 4 文字の動的ツールバーバッジ

| バッジ | カラー | 意味 |
|---|---|---|
| `200` | `#16A34A` エメラルド | リダイレクトなしの直接 `200 OK` |
| `301` / `302` / `307` / `308` / `META` / `JS` | `#D97706` アンバー | 単一ホップのサーバー / Meta Refresh / JS リダイレクト |
| `301²` / `301³` / `301+` | `#EA580C` ディープオレンジ | 複数ホップのリダイレクトチェーン（2・3・4 ホップ以上） |
| `404` / `410` / `500` / `NOIX` / `ERR` | `#DC2626` アラートレッド | HTTP 4xx/5xx エラー、有効な `noindex` 指定、またはネットワークエラー |

---

### 2. SSR 生 HTML vs. ハイドレーション済み CSR DOM の 9 シグナル差分比較
AI 検索のリアルタイム取得クローラーはクライアント側 JavaScript を実行しないケースが大半です。SerpHop は安全なオフライン `DOMParser` で生 HTML を解析し、ライブ DOM と **9 つのセマンティックシグナル**を比較します。認証済みステージング向けの **Same-Origin Session** と **Clean Crawler (No Cookies)** の切り替えにも対応しています。

| # | シグナル | 主な検証内容・エッジケース |
|---|---|---|
| 1 | `<title>` | インラインの `<svg><title>` を厳密に除外し、重複タグ数も計測 |
| 2 | Meta Description | SSR / CSR 間の記述差分および重複タグ数を検出 |
| 3 | Canonical URL | JS による注入・改ざんを `CRITICAL` として警告 |
| 4 | 複数タグの Meta Robots | 複数の `<meta name="robots">` / `googlebot` を統合し、致命的な **`SSR noindex` + `CSR index` デッドロック**を検出 |
| 5 | `hreflang` セット | ハイドレーション前後の多言語代替リンク集合を比較 |
| 6 | `H1` と `H1–H6` 階層ツリー | 空の SSR シェルや JS による見出し構造の変化を特定 |
| 7 | 可視ワード数と CSR 依存率 `%` | クライアント描画依存度を算出（`> 40%` 警告、`> 75%` 重大） |
| 8 | クロール可能な `<a href>` | 通常のリンクと JS 疑似リンク（`javascript:`、空 `href` 等）を分離 |
| 9 | JSON-LD `@type` エンティティ | 非 JS クローラーから見えない `CSR-Injected Schema` を警告 |

---

### 3. 2026 年 AI 検索 / GEO 診断 & JSON-LD `@graph` インスペクター
- **RFC 9309 準拠 `/robots.txt` パスマッチャー**：§2.2.2 の非 ASCII UTF-8 パーセントエンコーディング正規化、線形時間の `*` ワイルドカード、`$` 終端アンカー、最長一致優先、`Allow` 同率優先を実装し、現在の正確な URL に対して判定します。
  - **ライブ AI 検索・引用ボット（8 種）**：`OAI-SearchBot`、`ChatGPT-User`、`PerplexityBot`、`Perplexity-User`、`Claude-SearchBot`、`Claude-User`、`Googlebot`、`Bingbot`
  - **モデル学習クローラー（6 種）**：`GPTBot`、`ClaudeBot`、`Google-Extended`、`CCBot`、`Applebot-Extended`、`Bytespider`
  - **ページ単位の AI ディレクティブ**：`noai`、`noimageai`、`nosnippet`、`max-snippet:0`
- **`/llms.txt`・`/llms-full.txt`・XML `sitemap.xml` バリデーター**：`200 OK` で `text/html` や `<!DOCTYPE html>` を返す SPA のソフト 404 を自動排除し、**2 MB ストリーミングメモリ上限**の範囲内で `<urlset>` / `<sitemapindex>` サイトマップ（`/robots.txt` の先頭 `Sitemap:` または `/sitemap.xml`）を検証します。
- **JSON-LD `@graph` インスペクター**：ネストされた `@graph` 配列をフラット化し、JSON 構文エラーを行・列・文字オフセット単位で特定するとともに、推奨プロパティや `sameAs` 権威エンティティリンクを監査します。

---

### 4. ページ内 SEO・リアルタイム CWV・6 タブ UI・ワンクリック出力
- **SERP ピクセルメーター & ライブプレビュー**：Canvas 2D のピクセル計測に基づき、Google SERP の**デスクトップ（`600px`）**・**モバイル（`540px`）**プレビューを表示します（ワンクリックコピー付き）。
- **統合 `hreflang` クラスター監査**：HTML `<link rel="alternate" hreflang>` と RFC 8288 HTTP `Link` ヘッダーを統合して監査し、自己参照の欠落や重複言語コードの競合を検出します。
- **モダン画像最適化の検出**：`<picture>`、`/_next/image`、Cloudflare `/cdn-cgi/image/`、Cloudinary の配信形式を判定し、ファーストビュー LCP 画像に誤って付与された `loading="lazy"` を警告します。
- **リアルタイム Core Web Vitals & 深い DOM ハイライト**：バッファ付き `PerformanceObserver` で `TTFB`、`LCP`、`CLS`、`INP` を計測し、ワンクリックでページ内スクロールと深い DOM（`depth <= 64`）要素のハイライト（`data-serphop-highlight`）を行えます。
- **6 タブ UI**（デフォルトショートカット `Alt+Shift+S`）：
  - **タブ構成**：`Overview`、`Hops & Headers`、`SSR vs CSR`、`GEO & Schema`、`Outline & Links`、`Media & Social`
  - **主な操作性**：`Auto / Light / Dark` の 3 状態テーマ、`EN / zh-CN` 即時切り替え、常駐サイドバー / サイドパネル、ヘッダーおよびリンクの即時キーワード検索、いつでも中断できる **`5 req/s` リンク切れチェック**、`referrerPolicy="no-referrer"` を適用した OG / X カードプレビュー。
- **`downloads` 権限不要のワンクリックエクスポート**：`downloads` 権限を使わずに、ローカライズ済み（`EN` / `zh-CN`）の **Markdown** 診断レポート、**JSON** スナップショット、**CSV** テーブル、および POSIX 安全な `curl -IL` 再現コマンドをコピーまたは保存できます。

---

## ソースからのビルド・テスト・パッケージング

### 動作要件
- **Node.js `>= 22.0.0`** および `npm`（ネイティブ C++ アドオンや Python は不要）

### 実行コマンド
```bash
npm ci
npm run check
```

| スクリプト | 内容 |
|---|---|
| `npm run icons` | 純粋な `node:zlib` で RGBA PNG アイコン（`16`、`32`、`48`、`128`）を生成 |
| `npm run typecheck` | `src/` と `test/` の厳格な TypeScript 型チェックを実行 |
| `npm run build` | アイコン生成と非難読化 ES2022 モジュールのコンパイル（`tsc -p tsconfig.json`） |
| `npm test` | ライブ Headless Chrome CDP E2E（`browser-e2e.test.ts`）、ローカル HTTP フィクスチャ、XSS/CSV/シェル堅牢化、AMO 準拠を含む **10 スイート `36/36` テスト**を実行 |
| `npm run ext:build` | 未パッケージ版（`dist-firefox/`、`dist-chromium/`）とストア提出用アーカイブを生成 |
| `npm run check` | `typecheck`・`build`・`test`・`ext:build` を順次実行 |

### 出力ファイル（`dist-extension/`）
- `dist-extension/serphop-firefox-0.1.0.xpi` — Mozilla AMO MV3 パッケージ（`web-ext lint --warnings-as-errors`：**`0 errors / 0 warnings / 0 notices`**）
- `dist-extension/serphop-firefox-0.1.0-source.zip` — AMO レビュー用再現可能ソースアーカイブ
- `dist-extension/serphop-chromium-0.1.0.zip` — Chrome Web Store / Edge MV3 パッケージ

---

## ブラウザへのアンパック読み込み

- **Firefox 140+**：`about:debugging#/runtime/this-firefox` を開き、**一時的なアドオンを読み込む…** から `dist-firefox/manifest.json` を選択します（`dist-extension/serphop-firefox-0.1.0.xpi` も利用できます）。
- **Chrome / Edge / Brave 116+**：`chrome://extensions` を開いて**デベロッパーモード**を有効にし、**パッケージ化されていない拡張機能を読み込む**から `dist-chromium/` を選択します。

---

## プライバシーとセキュリティ設計

- **100% ローカル・テレメトリゼロ**：Firefox `140+` 向けに `data_collection_permissions: { required: ["none"] }` を宣言しています。アクセス解析・アカウント・クラッシュレポート・`isot.si` や第三者サーバーへの通信は一切ありません。
- **最小限の権限**：`downloads`、`cookies`、`history`、`webRequestBlocking` 権限は要求しません。リダイレクト履歴は `storage.session` にのみ一時保存され、タブを閉じるかブラウザを終了すると自動消去されます。
- **ゼロ XSS & 厳格な CSP**：`eval()`、`new Function()`、`innerHTML`、`outerHTML`、`insertAdjacentHTML`、`document.write`、インラインスクリプト / イベントハンドラー、外部 CDN は一切使用していません。すべての UI は `src/shared/dom-safe.ts`（`document.createElement` + `textContent`）で構築されます。
- **安全なエクスポーター**：HTML/Markdown タグ、CSV 数式インジェクション接頭辞（`=`、`+`、`@`）、および `curl -IL` 内のシェルメタ文字を厳格にエスケープします。

---

## ホームページとライセンス

- **ホームページ**：[https://isot.si/serphop/](https://isot.si/serphop/)
- **AMO レビュアー向け資料**：[AMO-REVIEWER-NOTES.md](AMO-REVIEWER-NOTES.md)
- **Chrome Web Store 仕様**：[CHROMEWEBSTORE.md](CHROMEWEBSTORE.md)
- **ライセンス**：[MIT License](LICENSE) © 2026 [showhoo](https://github.com/showhoo)

## メンテナー

<p>
  <a href="https://isot.si/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://isot.si/assets/brand/badge-maintained-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="https://isot.si/assets/brand/badge-maintained-light.svg">
      <img alt="Powered by isot.si" src="https://isot.si/assets/brand/badge-maintained-dark.svg" height="28">
    </picture>
  </a>
</p>
