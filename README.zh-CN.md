# SerpHop 搜跃 — 技术 SEO 一键审计、HTTP 无损跳转追踪、SSR/CSR 语义对比与 2026 GEO 体检器

**SerpHop 搜跃**（Gecko ID：`serphop@isot.si`）是一款 **100% 本地运行、零遥测、源码无混淆** 的双端同源 Manifest V3 浏览器扩展，原生支持 **Firefox 140+**（含 Android 142+）与 **Chromium 116+**（Chrome / Edge / Brave）。它将技术 SEO 页内体检、HTTP/客户端/SPA 跳转链无损追踪、SSR 原始 HTML 与 CSR 水合 DOM 语义对比、实时 Core Web Vitals 以及 2026 AI 搜索（GEO）就绪度审计融合进不到 `180 KiB` 的高密度面板中。

- **产品主页**：[https://isot.si/serphop/](https://isot.si/serphop/)
- **English README**: [README.md](./README.md)
- **开源协议**：[MIT](./LICENSE)

---

## 核心功能亮点

### 1. 三层协同 HTTP / 客户端 / SPA 无损跳转追踪引擎
- **彻底解决 MV3 后台休眠“丢链”痛点**：基于 `storage.session` 与按标签串行化原子写队列（`enqueueTabMutation`），支持 60 标签 LRU 自动淘汰与 20 跳重定向死循环截断保护。
- **全类型跳点精准还原**：
  - 服务端 `301` / `302` / `307` / `308` 逐跳毫秒级耗时、服务器 IP 与缓存命中标记
  - 智能区分浏览器内部 **`307 (HSTS Browser Upgrade)`**，绝不误报为服务端临时重定向
  - 捕获 **`<meta http-equiv="refresh">`** 与 **`< 5000ms` 无用户交互 JS 自动跳转**（攻克 Firefox Bugzilla #1595621 缺失 `client_redirect` 标记的历史限制）
  - 监听 **`SPA Route (pushState)`** 前端软路由切换并自动触发实时重扫
- **4 字符超清动态角标**：直连 `200`（翠绿 `#16A34A`）、单跳 `301`/`META`/`JS`（琥珀 `#D97706`）、多跳 `301²`/`301³`/`301+`（深橙 `#EA580C`）、异常或禁索引 `404`/`500`/`NOIX`（警示红 `#DC2626`）。
- **HTTP 响应头 vs HTML 标签交叉冲突诊断**：自动告警 `X-Robots-Tag: noindex` 覆盖 HTML `index`、HTTP `Link` Canonical 与 HTML `<link rel="canonical">` 双重不一致、HTTPS 缺失 HSTS、`Cache-Control: no-store` 拖慢 TTFB 等隐蔽缺陷。

### 2. SSR 原始 HTML vs CSR 渲染 DOM 9 维结构化语义 Diff
2026 主流实时 AI 检索爬虫（`OAI-SearchBot`、`PerplexityBot`、`Claude-SearchBot`）几乎不执行客户端 JS。SerpHop 使用零脚本执行风险的 `DOMParser` 提取原始 HTML，与实时 DOM 进行 9 维对比：
1. `<title>` 网页标题
2. Meta Description 描述
3. Canonical 规范链接（JS 动态注入/篡改直接触发高危告警）
4. Meta Robots 指令（精准捕获 **`SSR noindex` + `CSR index` 致命死锁**）
5. Hreflang 多语言互指集合
6. 主 `H1` 与 `H1–H6` 标题树（识别骨架屏空壳 SSR）
7. 正文可见词数与 **客户端渲染依赖率（CSR Reliance `%`）**（`> 40%` 黄牌，`> 75%` 红牌）
8. 可抓取 `<a href>` 链接数 vs JS 伪链接
9. JSON-LD `@type` 实体集（标注 `CSR-Injected Schema` 漏读风险）

支持一键切换 **同源会话视角**（审计需登录的预发/测试后台）与 **纯净无 Cookie 爬虫视角**。

### 3. 2026 AI 搜索 / GEO 就绪度与 JSON-LD `@graph` 实体树审计
- **RFC 9309 标准 `/robots.txt` 最长路径匹配矩阵**：支持 `*` 通配符、`$` 结尾锚点与特定爬虫组优先级覆盖，针对当前 URL 精确判定：
  - **8 类实时 AI 检索与引用爬虫（建议 ALLOW）**：`OAI-SearchBot`、`ChatGPT-User`、`PerplexityBot`、`Perplexity-User`、`Claude-SearchBot`、`Claude-User`、`Googlebot`、`Bingbot`
  - **6 类大模型预训练语料爬虫（按版权策略自主控制）**：`GPTBot`、`ClaudeBot`、`Google-Extended`、`CCBot`、`Applebot-Extended`、`Bytespider`
  - **页级 AI 控制指令**：`noai`、`noimageai`、`nosnippet`、`max-snippet:0`
- **`/llms.txt`、`/llms-full.txt` 与 `Sitemap.xml` 防软 404 真伪校验**：基于 2 MB 流式内存上限安全探测，自动拦截返回 HTTP 200 `text/html`（`<!DOCTYPE html>`）的 SPA 软 404 假阳性，校验 `<urlset>` / `<sitemapindex>` 站点地图结构并提取 `/llms.txt` 一级标题、摘要与收录链接数。
- **Schema.org JSON-LD `@graph` 深度审计**：展平嵌套 `@graph`，精确到行号/列号定位 JSON 语法错误，并审计 `Organization`/`Person`/`Article`/`FAQPage` 核心字段完整度及 `sameAs` 权威知识图谱锚点。

### 4. 页内 SEO、实时 CWV 节点定位与一键导出诊断工单
- **标题/描述像素截断尺与 Hreflang 多语言矩阵审计**：基于 Canvas 2D 测量像素宽度（桌面 `600px` / 移动 `540px` 预警）并支持一键复制，合并审计 HTML `<link>` 与 RFC 8288 HTTP `Link` 响应头中的 `hreflang`（精准告警缺失当前页自引用与同语种多 URL 冲突）。
- **实时 Core Web Vitals（`TTFB` / `LCP` / `CLS` / `INP`）**：支持一键在原网页滚动并高亮触发 LCP 或 CLS 位移的具体 DOM 元素。
- **大纲、死链抽检与社交卡片预览**：`H1–H6` 跳级告警（如 `H1 → H3`）、响应头与页内链接即时关键词检索、可随时停止的 5 req/s 限流页内死链抽检、Open Graph 与 X Card 真实视觉预览（`referrerPolicy="no-referrer"` 隐私保护）及首屏大图误加 `loading="lazy"` 告警。
- **零额外权限中英双语导出**：无需 `downloads` 权限，支持按当前界面语言一键复制或下载中/英文 **Markdown 诊断工单**、**JSON 完整快照**、**CSV 明细表** 及 `curl -IL` 复现命令，并支持侧边栏常驻固定。

---

## 本地构建与自动化测试

```bash
# 环境要求：Node.js >= 22.0.0（零原生 C++ 图像依赖、零外部二进制依赖）
npm ci
npm run check
```

构建产物位于 `dist-extension/`：
- `dist-extension/serphop-firefox-0.1.0.xpi`（Firefox AMO 安装包）
- `dist-extension/serphop-firefox-0.1.0-source.zip`（AMO 可复现审查源码包）
- `dist-extension/serphop-chromium-0.1.0.zip`（Chrome Web Store / Edge 上架包）
