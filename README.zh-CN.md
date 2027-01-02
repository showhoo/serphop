<p align="center"><img src="public/icons/icon-128.png" width="96" alt="SerpHop"></p>

<h1 align="center">SerpHop (搜跃)</h1>

<p align="center"><a href="README.md">English</a> · <b><a href="README.zh-CN.md">简体中文</a></b> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a></p>

> **一键完成技术 SEO 审计、HTTP/JS/SPA 无损跳转追踪、SSR/CSR 语义对比、实时 CWV 定位与 2026 AI/GEO 就绪度体检。**

**SerpHop（搜跃）**（Gecko ID：`serphop@isot.si`）是一款 **100% 本地运行、零遥测、源码无混淆** 的 Manifest V3 浏览器扩展，原生支持 **Firefox 140+**（桌面端及 Android `142+`）与 **Chromium 116+**（Chrome、Edge、Brave）。它将页内技术审计、无损多跳重定向追踪、SSR 原始 HTML 与 CSR 水合 DOM 语义对比、实时 Core Web Vitals 以及 2026 AI 搜索 / 生成式引擎优化（GEO）校验集成进不到 `< 180 KiB` 的轻量面板中。

<p align="center"><b><a href="https://microsoftedge.microsoft.com/addons/detail/haadcofkfcekadfdhobabbfpmpnffkdb">Microsoft Edge 商店安装</a></b> · <a href="https://isot.si/serphop/">产品主页</a> · <a href="AMO-REVIEWER-NOTES.md">AMO 审核说明</a> · <a href="CHROMEWEBSTORE.md">Chrome 商店规范</a> · <a href="LICENSE">开源协议</a></p>

---

## 核心功能

### 1. 三层协同 HTTP / 客户端 / SPA 无损跳转追踪引擎
- **MV3 后台休眠不丢链**：通过 `storage.session` 与按标签页串行化的原子写队列（`enqueueTabMutation`）持久化每跳瀑布流，内置 **60 标签 LRU 淘汰** 与 **20 跳循环截断上限**（针对 SPA 路由采用滑动窗口淘汰，避免长会话卡顿或僵死）。
- **全类型跳点精准还原**：
  - 服务端 HTTP `301`、`302`、`303`、`307`、`308` 跳转，记录逐跳耗时（`ms`）、服务器 IP 与缓存状态头。
  - 智能区分浏览器内部合成的 **`307 (HSTS Browser Upgrade)`**，绝不把 `http://` → `https://` 本地升级误报为服务端临时重定向。
  - 捕获 **`<meta http-equiv="refresh">`**（含 `> 15s` 延迟刷新告警）及 **`< 5000ms` 无用户交互 JS 自动跳转**，攻克 Firefox Bugzilla #1595621 缺失 `client_redirect` 标记的历史问题，同时正确尊重移动端触摸与可信点击事件。
  - 追踪 **`SPA Route (pushState)`** 前端软路由切换，配合 `getAuthoritativeHttpHop()` 完整保留底层文档响应头并自动清除残留的 `NOIX` 角标。
- **零刷新实时响应头兜底**：对于安装前已打开或会话恢复的标签页，可通过 `probeLiveUrlHeaders` 免刷新实时探测 HTTP 响应头，并提供一键 **Reload** 按钮按需重载抓包。
- **HTTP 响应头 vs. HTML 交叉冲突审计**：支持多条 `X-Robots-Tag` 响应头的爬虫作用域严格隔离（防止 `ia_archiver: noindex`、`adsbot-google: noindex`、`googlebot-news: noindex` 等定向指令串扰其他爬虫），同时检查 RFC 8288 HTTP `Link` Canonical 与 `<link rel="canonical">` 不一致、HTTPS 缺失 HSTS 以及 `Cache-Control: no-store` 对 bfcache 的影响。

#### 4 字符超清动态工具栏角标

| 角标 | 颜色 | 含义 |
|---|---|---|
| `200` | `#16A34A` 翠绿 | 直连 `200 OK`，无重定向跳点 |
| `301` / `302` / `307` / `308` / `META` / `JS` | `#D97706` 琥珀 | 单跳服务端重定向、Meta Refresh 或 JS 客户端跳转 |
| `301²` / `301³` / `301+` | `#EA580C` 深橙 | 多跳重定向链（2 跳、3 跳或 4 跳及以上） |
| `404` / `410` / `500` / `NOIX` / `ERR` | `#DC2626` 警示红 | HTTP 4xx/5xx 异常、生效中的 `noindex` 拦截或网络错误 |

---

### 2. SSR 原始 HTML vs. CSR 水合 DOM 9 维语义对比
由于实时 AI 检索爬虫很少执行客户端 JavaScript，SerpHop 使用离线惰性 `DOMParser` 解析原始 SSR HTML，并与实时水合 DOM 逐项比对 **9 维核心语义信号**，支持一键切换 **同源会话（Same-Origin Session）**（适配需登录的预发环境）与 **纯净爬虫（Clean Crawler / No Cookies）** 视角。

| # | 对比信号 | 核心校验与边界处理 |
|---|---|---|
| 1 | `<title>` | 严格排除内联 `<svg><title>` 图标标题，并统计重复标签数量 |
| 2 | Meta Description | 对比 SSR 与 CSR 描述文本，并统计重复标签数量 |
| 3 | Canonical 规范链接 | JS 动态注入或篡改 Canonical 直接标为 `CRITICAL` 高危 |
| 4 | 多标签 Meta Robots | 聚合全部 `<meta name="robots">` / `googlebot` 标签，捕获致命 **`SSR noindex` + `CSR index` 死锁** |
| 5 | `hreflang` 集合 | 对比水合前后的多语言互指声明变化 |
| 6 | `H1` 与 `H1–H6` 标题树 | 识别 SSR 空壳骨架屏与前端 JS 改写的标题层级 |
| 7 | 可见词数与 CSR 依赖率 `%` | 计算客户端渲染依赖占比（`> 40%` 告警、`> 75%` 严重） |
| 8 | 可抓取 `<a href>` 链接 | 区分搜索引擎可抓取锚点与 JS 伪链接（如 `javascript:` 或缺失 `href`） |
| 9 | JSON-LD `@type` 实体 | 标记仅靠客户端注入、非 JS 爬虫不可见的 `CSR-Injected Schema` |

---

### 3. 2026 AI 搜索 / GEO 就绪度与 JSON-LD `@graph` 审计器
- **RFC 9309 `/robots.txt` 路径匹配引擎**：完整实现 §2.2.2 非 ASCII UTF-8 百分号编码规范化、线性时间 `*` 通配符匹配、`$` 结尾锚点、最长路径优先、`Allow` 平局胜出及特定爬虫组覆盖规则，基于当前精确 URL 逐一判定：
  - **8 类实时 AI 检索与引用爬虫**：`OAI-SearchBot`、`ChatGPT-User`、`PerplexityBot`、`Perplexity-User`、`Claude-SearchBot`、`Claude-User`、`Googlebot`、`Bingbot`
  - **6 类模型训练爬虫**：`GPTBot`、`ClaudeBot`、`Google-Extended`、`CCBot`、`Applebot-Extended`、`Bytespider`
  - **页级 AI 指令**：`noai`、`noimageai`、`nosnippet`、`max-snippet:0`
- **`/llms.txt`、`/llms-full.txt` 与 XML `sitemap.xml` 真伪校验**：自动拦截返回 `200 OK` 与 `text/html` / `<!DOCTYPE html>` 的 SPA 软 404 假阳性，在 **2 MB 流式内存上限** 内验证 `<urlset>` / `<sitemapindex>` 站点地图（优先读取 `/robots.txt` 中的首条 `Sitemap:`，否则回退至 `/sitemap.xml`）并提取 `/llms.txt` 结构摘要。
- **JSON-LD `@graph` 展平审计器**：展平嵌套 `@graph` 数组，精确到行号、列号与字符偏移量定位 JSON 语法错误，检查核心推荐字段及 `sameAs` 权威知识图谱实体链接。

---

### 4. 页内 SEO、实时 CWV、6 标签界面与一键导出
- **SERP 像素尺与实时预览**：基于 Canvas 2D 测量像素宽度，提供可交互的 Google SERP **桌面端（`600px`）** 与 **移动端（`540px`）** 实时预览及一键复制按钮。
- **统一多语言 `hreflang` 集群审计**：合并审计 HTML `<link rel="alternate" hreflang>` 与 RFC 8288 HTTP `Link` 响应头，精准告警缺失当前页自引用与重复语言冲突。
- **现代图片格式与性能审计**：识别 `<picture>`、Next.js `/_next/image`、Cloudflare `/cdn-cgi/image/` 与 Cloudinary 现代格式优化，并告警首屏 LCP 大图误加 `loading="lazy"`。
- **实时 Core Web Vitals 与深层 DOM 高亮**：通过带缓冲的 `PerformanceObserver` 采集 `TTFB`、`LCP`、`CLS`、`INP`，支持一键 **Locate in Page** 滚动定位并高亮深层 DOM 节点（`depth <= 64`，`data-serphop-highlight`）。
- **6 标签高效工作台**（默认快捷键 `Alt+Shift+S`）：
  - **标签页**：`Overview`、`Hops & Headers`、`SSR vs CSR`、`GEO & Schema`、`Outline & Links`、`Media & Social`
  - **交互体验**：`Auto / Light / Dark` 三态主题、`EN / zh-CN` 即时语言切换、常驻侧边栏（Sidebar / Side Panel）、响应头与页内链接即时关键词筛选、可随时取消的 **`5 req/s` 限流死链检测器**，以及带 `referrerPolicy="no-referrer"` 隐私保护的 OG / X Card 社交卡片预览。
- **零 `downloads` 权限双语导出**：无需申请 `downloads` 权限，即可按当前界面语言（`EN` / `zh-CN`）一键复制或保存 **Markdown** 诊断工单、**JSON** 完整快照、**CSV** 明细表（跳转链、标题、链接）及 POSIX 安全转义的 `curl -IL` 复现命令。

---

## 从源码构建、测试与打包

### 环境要求
- **Node.js `>= 22.0.0`** 与 `npm`（零原生 C++ 插件，零 Python 依赖）

### 快速验证
```bash
npm ci
npm run check
```

| 脚本命令 | 说明 |
|---|---|
| `npm run icons` | 使用纯 `node:zlib` 生成高清 RGBA PNG 图标（`16`、`32`、`48`、`128`） |
| `npm run typecheck` | 对 `src/` 与 `test/` 执行严格 TypeScript 类型检查 |
| `npm run build` | 生成图标并编译无混淆 ES2022 模块（`tsc -p tsconfig.json`） |
| `npm test` | 运行 **10 个测试套件共 `36/36` 项测试**，涵盖实时 Headless Chrome CDP E2E（`browser-e2e.test.ts`）、本地 HTTP 夹具测试、XSS/CSV/Shell 加固与 AMO 合规检查 |
| `npm run ext:build` | 生成未打包目录（`dist-firefox/`、`dist-chromium/`）与商店分发归档 |
| `npm run check` | 依次执行 `typecheck`、`build`、`test` 与 `ext:build` |

### 构建产物（`dist-extension/`）
- `dist-extension/serphop-firefox-0.1.0.xpi` — Mozilla AMO MV3 安装包（`web-ext lint --warnings-as-errors`：**`0 errors / 0 warnings / 0 notices`**）
- `dist-extension/serphop-firefox-0.1.0-source.zip` — 可复现 AMO 审查源码压缩包
- `dist-extension/serphop-chromium-0.1.0.zip` — Chrome Web Store / Edge MV3 上架包

---

## 在浏览器中加载未打包扩展

- **Firefox 140+**：打开 `about:debugging#/runtime/this-firefox` → 点击 **Load Temporary Add-on…（临时载入附加组件）** → 选择 `dist-firefox/manifest.json`（或直接安装 `dist-extension/serphop-firefox-0.1.0.xpi`）。
- **Chrome / Edge / Brave 116+**：打开 `chrome://extensions` → 开启 **开发者模式** → 点击 **加载已解压的扩展程序** → 选择 `dist-chromium/`。

---

## 隐私与安全架构

- **100% 本地运行与零遥测**：面向 Firefox `140+` 显式声明 `data_collection_permissions: { required: ["none"] }`，不包含任何统计埋点、账号系统、崩溃上报或对 `isot.si` / 第三方服务器的外部请求。
- **最小权限原则**：绝不申请 `downloads`、`cookies`、`history` 或 `webRequestBlocking` 权限。临时跳转链仅保存在 `storage.session` 中，标签页关闭或浏览器退出时自动销毁。
- **零 XSS 与严格 CSP**：全仓零 `eval()`、`new Function()`、`innerHTML`、`outerHTML`、`insertAdjacentHTML`、`document.write`、内联脚本/事件处理器及远程 CDN 资源。所有 UI 节点均通过 `src/shared/dom-safe.ts` 使用 `document.createElement` 与 `textContent` 安全构建。
- **导出安全加固**：对 HTML/Markdown 标签、CSV 公式注入前缀（`=`、`+`、`@`）以及 `curl -IL` 中的 Shell 元字符均执行严格转义。

---

## 主页与开源协议

- **产品主页**：[https://isot.si/serphop/](https://isot.si/serphop/)
- **AMO 审核说明**：[AMO-REVIEWER-NOTES.md](AMO-REVIEWER-NOTES.md)
- **Chrome 商店规范**：[CHROMEWEBSTORE.md](CHROMEWEBSTORE.md)
- **开源协议**：[MIT License](LICENSE) © 2026 [showhoo](https://github.com/showhoo)

## 维护方

<p>
  <a href="https://isot.si/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://isot.si/assets/brand/badge-maintained-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="https://isot.si/assets/brand/badge-maintained-light.svg">
      <img alt="Powered by isot.si" src="https://isot.si/assets/brand/badge-maintained-dark.svg" height="28">
    </picture>
  </a>
</p>
