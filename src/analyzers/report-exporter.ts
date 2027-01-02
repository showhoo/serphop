/**
 * Diagnostic Report & Repro Exporters (Markdown Ticket, JSON Snapshot, CSV Tables, safe `curl -IL`).
 * Neutralizes untrusted HTML/Markdown/CSV/Shell payloads from audited webpages.
 */
import type {
  FullAuditReportBundle,
  HeadingItem,
  LinkItem,
  RedirectHop,
  UiLocale,
} from "../shared/types.js";

/**
 * Neutralizes HTML tags, Markdown table pipes, and line breaks for safe Markdown table cells.
 */
export function escapeMarkdownCell(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return "";
  return String(raw)
    .replace(/\r?\n|\r/g, " ")
    .replace(/\|/g, "\\|")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .trim();
}

/**
 * Protects CSV cells against RFC 4180 delimiter breakage AND Spreadsheet Formula Injection (`=`, `+`, `-`, `@`).
 */
export function escapeCsvCell(raw: string | number | boolean | null | undefined): string {
  if (raw === null || raw === undefined) return "";
  let str = String(raw);
  if (/^[=+\-@\t\r\n]/.test(str)) {
    str = "'" + str;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates a POSIX-safe `curl -IL` command with strict control-char stripping & single-quote escaping.
 */
export function buildCurlSnippet(targetUrl: string): string {
  const cleaned = (targetUrl || "").replace(/[\r\n\0]/g, "").trim();
  const safeSingleQuoted = cleaned.replace(/'/g, "'\\''");
  return `curl -IL --max-redirs 20 '${safeSingleQuoted}'`;
}

export function exportMarkdownReport(
  bundle: FullAuditReportBundle,
  locale: UiLocale = "en"
): string {
  const isZh = locale === "zh-CN";
  const lines: string[] = [];

  lines.push(
    isZh
      ? `# SerpHop 搜跃 技术 SEO、跳转链与 2026 GEO 诊断报告`
      : `# SerpHop Technical SEO, Redirect & 2026 GEO Diagnostic Report`
  );
  lines.push("");
  const safeUrlInline = (bundle.url || "").replace(/[\r\n]/g, "").replace(/`/g, "%60");
  lines.push(
    isZh
      ? `- **检测 URL**: \`${safeUrlInline}\``
      : `- **Target URL**: \`${safeUrlInline}\``
  );
  lines.push(
    isZh
      ? `- **生成时间**: ${bundle.generatedAt}`
      : `- **Generated At**: ${bundle.generatedAt}`
  );
  const indexReason = isZh
    ? bundle.health.indexabilityReasonZh
    : bundle.health.indexabilityReasonEn;
  lines.push(
    isZh
      ? `- **SEO 健康分**: **${bundle.health.score}/100 (${bundle.health.grade})** — ${escapeMarkdownCell(indexReason)}`
      : `- **SEO Health Score**: **${bundle.health.score}/100 (${bundle.health.grade})** — ${escapeMarkdownCell(indexReason)}`
  );
  if (bundle.geo) {
    lines.push(
      isZh
        ? `- **2026 GEO 就绪分**: **${bundle.geo.score}/100 (${bundle.geo.grade})**`
        : `- **2026 GEO Readiness**: **${bundle.geo.score}/100 (${bundle.geo.grade})**`
    );
  }
  if (bundle.ssrDiff && !bundle.ssrDiff.error) {
    lines.push(
      isZh
        ? `- **CSR 客户端渲染依赖率**: **${bundle.ssrDiff.csrReliancePct}%**（SSR ${bundle.ssrDiff.ssrWordCount} 词 vs CSR ${bundle.ssrDiff.csrWordCount} 词）`
        : `- **CSR Reliance Ratio**: **${bundle.ssrDiff.csrReliancePct}%** (SSR ${bundle.ssrDiff.ssrWordCount} words vs CSR ${bundle.ssrDiff.csrWordCount} words)`
    );
  }
  lines.push("");

  // 1. Priority Issues
  lines.push(
    isZh
      ? `## 1. 高优诊断问题清单 (${bundle.health.issues.length})`
      : `## 1. Priority Issues (${bundle.health.issues.length})`
  );
  lines.push("");
  if (bundle.health.issues.length === 0) {
    lines.push(
      isZh ? `未检出高危或警告级技术 SEO 问题。` : `No critical or warning issues detected.`
    );
  } else {
    lines.push(
      isZh
        ? `| 严重级别 | 分类 | 诊断项 | 详细说明 |`
        : `| Severity | Category | Diagnostic | Detail |`
    );
    lines.push(`|---|---|---|---|`);
    for (const issue of bundle.health.issues) {
      const title = isZh ? issue.titleZh : issue.titleEn;
      const detail = isZh ? issue.detailZh : issue.detailEn;
      lines.push(
        `| **${issue.severity.toUpperCase()}** | ${escapeMarkdownCell(issue.category)} | ${escapeMarkdownCell(title)} | ${escapeMarkdownCell(detail)} |`
      );
    }
  }
  lines.push("");

  // 2. HTTP Redirect & Navigation Chain
  lines.push(
    isZh ? `## 2. HTTP 与客户端跳转链路` : `## 2. HTTP Redirect & Navigation Chain`
  );
  lines.push("");
  if (bundle.session && bundle.session.hops.length > 0) {
    lines.push("```sh");
    lines.push(buildCurlSnippet(bundle.session.initialUrl || bundle.url));
    lines.push("```");
    lines.push("");
    lines.push(
      isZh
        ? `| 跳序 | 类型 | 状态码 | URL | 耗时 | X-Robots-Tag / 目标地址 |`
        : `| Hop | Type | Status | URL | Latency | X-Robots-Tag / Location |`
    );
    lines.push(`|---|---|---|---|---|---|`);
    for (const hop of bundle.session.hops) {
      const statusLabel = hop.isHstsUpgrade
        ? "307 (HSTS Upgrade)"
        : hop.statusCode > 0
          ? String(hop.statusCode)
          : hop.kind.toUpperCase();
      const note = hop.importantHeaders["x-robots-tag"]
        ? `X-Robots: ${hop.importantHeaders["x-robots-tag"]}`
        : hop.targetUrl
          ? `-> ${hop.targetUrl}`
          : isZh
            ? "最终响应"
            : "Final";
      lines.push(
        `| #${hop.index + 1} | ${escapeMarkdownCell(hop.kind)} | ${escapeMarkdownCell(statusLabel)} | ${escapeMarkdownCell(hop.url)} | ${hop.latencyMs}ms | ${escapeMarkdownCell(note)} |`
      );
    }
  } else {
    lines.push(
      isZh ? `当前会话未捕获到 HTTP 跳转记录。` : `No active HTTP hop session captured.`
    );
  }
  lines.push("");

  // 3. On-Page Meta & Live Core Web Vitals
  if (bundle.snapshot) {
    const s = bundle.snapshot;
    const missingLabel = isZh ? "(缺失)" : "(missing)";
    const noneLabel = isZh ? "(无)" : "(none)";
    lines.push(
      isZh
        ? `## 3. 页面核心 Meta 与实时核心网页指标 (CWV)`
        : `## 3. On-Page Meta & Live Core Web Vitals`
    );
    lines.push("");
    lines.push(isZh ? `| 字段 | 当前值 | 指标详情 |` : `| Field | Value | Metrics |`);
    lines.push(`|---|---|---|`);
    lines.push(
      `| Title | ${escapeMarkdownCell(s.title || missingLabel)} | ${s.titleLength} ${isZh ? "字符" : "chars"} / ~${s.titlePixelWidth}px |`
    );
    lines.push(
      `| Meta Description | ${escapeMarkdownCell(s.metaDescription || missingLabel)} | ${s.metaDescriptionLength} ${isZh ? "字符" : "chars"} / ~${s.metaDescriptionPixelWidth}px |`
    );
    lines.push(
      `| Canonical | ${escapeMarkdownCell(s.canonical || missingLabel)} | ${s.canonicalCount} ${isZh ? "个标签" : "tag(s)"} |`
    );
    lines.push(
      `| Meta Robots | ${escapeMarkdownCell(s.metaRobots || noneLabel)} | Googlebot: ${escapeMarkdownCell(s.metaGooglebot || noneLabel)} |`
    );
    if (s.metaRefresh) {
      lines.push(
        `| Meta Refresh | ${escapeMarkdownCell(s.metaRefresh.raw)} | ${s.metaRefresh.delaySec}s${s.metaRefresh.targetUrl ? ` -> ${escapeMarkdownCell(s.metaRefresh.targetUrl)}` : ""} |`
      );
    }
    lines.push(
      `| Live CWV | TTFB: ${s.cwv.ttfbMs ?? "—"}ms · LCP: ${s.cwv.lcpMs ?? "—"}ms | CLS: ${s.cwv.clsScore !== null ? s.cwv.clsScore.toFixed(3) : "—"} · INP: ${s.cwv.inpMs ?? "—"}ms |`
    );
    lines.push("");
  }

  // 4. SSR vs CSR Semantic Diff
  if (bundle.ssrDiff && !bundle.ssrDiff.error) {
    lines.push(
      isZh
        ? `## 4. SSR 原始 HTML vs 水合后 CSR DOM 语义对比 (${bundle.ssrDiff.mode})`
        : `## 4. SSR Raw HTML vs Hydrated CSR DOM (${bundle.ssrDiff.mode})`
    );
    lines.push("");
    lines.push(
      isZh
        ? `| 核心信号 | 判定 | SSR 原始 HTML | CSR 水合后 DOM |`
        : `| Signal | Verdict | SSR Raw HTML | Hydrated CSR DOM |`
    );
    lines.push(`|---|---|---|---|`);
    for (const item of bundle.ssrDiff.items) {
      lines.push(
        `| ${escapeMarkdownCell(item.id)} | **${item.verdict}** | ${escapeMarkdownCell(item.ssrValue)} | ${escapeMarkdownCell(item.csrValue)} |`
      );
    }
    lines.push("");
  }

  // 5. 2026 AI / GEO Readiness
  if (bundle.geo) {
    const g = bundle.geo;
    lines.push(
      isZh
        ? `## 5. 2026 AI 搜索 / GEO 爬虫、Sitemap 与实体就绪度`
        : `## 5. 2026 AI / GEO Crawler, Sitemap & Entity Readiness`
    );
    lines.push("");
    lines.push(
      `- **/llms.txt**: **${g.llmsTxt.status}** — ${escapeMarkdownCell(isZh ? g.llmsTxt.reasonZh : g.llmsTxt.reasonEn)}`
    );
    lines.push(
      `- **/llms-full.txt**: **${g.llmsFullTxt.status}** — ${escapeMarkdownCell(isZh ? g.llmsFullTxt.reasonZh : g.llmsFullTxt.reasonEn)}`
    );
    if (g.sitemap) {
      const safeSitemapUrl = (g.sitemap.fetchedUrl || "").replace(/[\r\n]/g, "").replace(/`/g, "%60");
      lines.push(
        `- **Sitemap XML** (\`${safeSitemapUrl}\`): **${g.sitemap.status}** — ${escapeMarkdownCell(isZh ? g.sitemap.reasonZh : g.sitemap.reasonEn)}`
      );
    }
    lines.push(
      isZh
        ? `- **JSON-LD 结构化实体**: ${g.schema.entities.length} 个（${escapeMarkdownCell(g.schema.allTypes.join(", ") || "无")}），语法错误: ${g.schema.syntaxErrors.length}，权威 \`sameAs\` 域名: ${g.schema.authorityDomains.length}`
        : `- **JSON-LD Entities**: ${g.schema.entities.length} (${escapeMarkdownCell(g.schema.allTypes.join(", ") || "none")}), Syntax Errors: ${g.schema.syntaxErrors.length}, Authority \`sameAs\`: ${g.schema.authorityDomains.length}`
    );
    lines.push("");
    lines.push(
      isZh
        ? `| AI 爬虫 | 类别 | 访问权限 | 命中规则组 | 命中规则 |`
        : `| AI Bot | Category | Access | Matched Group | Matched Rule |`
    );
    lines.push(`|---|---|---|---|---|`);
    for (const bot of [...g.robots.retrievalBots, ...g.robots.trainingBots]) {
      lines.push(
        `| ${escapeMarkdownCell(bot.token)} | ${bot.category} | **${bot.allowed ? "ALLOW" : "BLOCK"}** | ${escapeMarkdownCell(bot.matchedAgentGroup)} | ${escapeMarkdownCell(bot.matchedRule)} |`
      );
    }
    lines.push("");
  }

  return lines.join("\n");
}

export function exportJsonReport(bundle: FullAuditReportBundle): string {
  return JSON.stringify(bundle, null, 2);
}

export function exportCsvRedirects(hops: RedirectHop[]): string {
  const header = ["Hop", "Kind", "StatusCode", "IsHstsUpgrade", "URL", "TargetURL", "LatencyMs", "IP", "FromCache", "XRobotsTag", "CacheControl"];
  const rows = hops.map((h) => [
    h.index + 1,
    h.kind,
    h.statusCode,
    h.isHstsUpgrade,
    h.url,
    h.targetUrl ?? "",
    h.latencyMs,
    h.ip ?? "",
    h.fromCache,
    h.importantHeaders["x-robots-tag"] ?? "",
    h.importantHeaders["cache-control"] ?? "",
  ]);
  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(",")).join("\n");
}

export function exportCsvHeadings(headings: HeadingItem[]): string {
  const header = ["Level", "Text", "Hidden", "SkippedFrom", "Selector"];
  const rows = headings.map((h) => [
    `H${h.level}`,
    h.text,
    h.hidden,
    h.skippedFrom !== undefined ? `H${h.skippedFrom}` : "",
    h.selector,
  ]);
  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(",")).join("\n");
}

export function exportCsvLinks(links: LinkItem[]): string {
  const header = ["AnchorText", "ResolvedURL", "Scope", "Rel", "EmptyAnchor", "JsPseudo", "HTTPStatus"];
  const rows = links.map((l) => [
    l.anchorText || l.ariaLabel || l.imgAlt || "",
    l.resolvedUrl || l.href,
    l.isJsPseudo ? "js-pseudo" : l.isInternal ? "internal" : "external",
    l.rel.join(" "),
    l.isEmptyAnchor,
    l.isJsPseudo,
    l.checkStatus ?? "",
  ]);
  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(",")).join("\n");
}

export function formatHeadingsMarkdownOutline(headings: HeadingItem[]): string {
  return headings
    .map((h) => {
      const indent = "  ".repeat(Math.max(0, h.level - 1));
      const cleanText =
        h.text
          .replace(/\r?\n|\r/g, " ")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .trim() || "(empty)";
      const flag = h.hidden ? " [hidden]" : "";
      return `${indent}- **H${h.level}** ${cleanText}${flag}`;
    })
    .join("\n");
}
