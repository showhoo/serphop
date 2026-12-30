/**
 * Diagnostic Report & Repro Exporters (Markdown Ticket, JSON Snapshot, CSV Tables, safe `curl -IL`).
 * Neutralizes untrusted HTML/Markdown/CSV/Shell payloads from audited webpages.
 */
import type { FullAuditReportBundle, HeadingItem, LinkItem, RedirectHop } from "../shared/types.js";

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
  if (/^[=+\-@\t\r]/.test(str)) {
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

export function exportMarkdownReport(bundle: FullAuditReportBundle): string {
  const lines: string[] = [];
  lines.push(`# SerpHop Technical SEO, Redirect & 2026 GEO Diagnostic Report`);
  lines.push("");
  lines.push(`- **Target URL**: \`${bundle.url.replace(/`/g, "%60")}\``);
  lines.push(`- **Generated At**: ${bundle.generatedAt}`);
  lines.push(`- **SEO Health Score**: **${bundle.health.score}/100 (${bundle.health.grade})** — ${escapeMarkdownCell(bundle.health.indexabilityReasonEn)}`);
  if (bundle.geo) {
    lines.push(`- **2026 GEO Readiness**: **${bundle.geo.score}/100 (${bundle.geo.grade})**`);
  }
  if (bundle.ssrDiff && !bundle.ssrDiff.error) {
    lines.push(`- **CSR Reliance Ratio**: **${bundle.ssrDiff.csrReliancePct}%** (SSR ${bundle.ssrDiff.ssrWordCount} words vs CSR ${bundle.ssrDiff.csrWordCount} words)`);
  }
  lines.push("");

  // 1. Priority Issues
  lines.push(`## 1. Priority Issues (${bundle.health.issues.length})`);
  lines.push("");
  if (bundle.health.issues.length === 0) {
    lines.push(`No critical or warning issues detected.`);
  } else {
    lines.push(`| Severity | Category | Diagnostic | Detail |`);
    lines.push(`|---|---|---|---|`);
    for (const issue of bundle.health.issues) {
      lines.push(
        `| **${issue.severity.toUpperCase()}** | ${escapeMarkdownCell(issue.category)} | ${escapeMarkdownCell(issue.titleEn)} | ${escapeMarkdownCell(issue.detailEn)} |`
      );
    }
  }
  lines.push("");

  // 2. HTTP Redirect & Navigation Chain
  lines.push(`## 2. HTTP Redirect & Navigation Chain`);
  lines.push("");
  if (bundle.session && bundle.session.hops.length > 0) {
    lines.push("```sh");
    lines.push(buildCurlSnippet(bundle.session.initialUrl || bundle.url));
    lines.push("```");
    lines.push("");
    lines.push(`| Hop | Type | Status | URL | Latency | X-Robots-Tag / Location |`);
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
          : "Final";
      lines.push(
        `| #${hop.index + 1} | ${escapeMarkdownCell(hop.kind)} | ${escapeMarkdownCell(statusLabel)} | ${escapeMarkdownCell(hop.url)} | ${hop.latencyMs}ms | ${escapeMarkdownCell(note)} |`
      );
    }
  } else {
    lines.push(`No active HTTP hop session captured.`);
  }
  lines.push("");

  // 3. On-Page Meta & Live Core Web Vitals
  if (bundle.snapshot) {
    const s = bundle.snapshot;
    lines.push(`## 3. On-Page Meta & Live Core Web Vitals`);
    lines.push("");
    lines.push(`| Field | Value | Metrics |`);
    lines.push(`|---|---|---|`);
    lines.push(`| Title | ${escapeMarkdownCell(s.title || "(missing)")} | ${s.titleLength} chars / ~${s.titlePixelWidth}px |`);
    lines.push(`| Meta Description | ${escapeMarkdownCell(s.metaDescription || "(missing)")} | ${s.metaDescriptionLength} chars / ~${s.metaDescriptionPixelWidth}px |`);
    lines.push(`| Canonical | ${escapeMarkdownCell(s.canonical || "(missing)")} | ${s.canonicalCount} tag(s) |`);
    lines.push(`| Meta Robots | ${escapeMarkdownCell(s.metaRobots || "(none)")} | Googlebot: ${escapeMarkdownCell(s.metaGooglebot || "(none)")} |`);
    lines.push(
      `| Live CWV | TTFB: ${s.cwv.ttfbMs ?? "—"}ms · LCP: ${s.cwv.lcpMs ?? "—"}ms | CLS: ${s.cwv.clsScore !== null ? s.cwv.clsScore.toFixed(3) : "—"} · INP: ${s.cwv.inpMs ?? "—"}ms |`
    );
    lines.push("");
  }

  // 4. SSR vs CSR Semantic Diff
  if (bundle.ssrDiff && !bundle.ssrDiff.error) {
    lines.push(`## 4. SSR Raw HTML vs Hydrated CSR DOM (${bundle.ssrDiff.mode})`);
    lines.push("");
    lines.push(`| Signal | Verdict | SSR Raw HTML | Hydrated CSR DOM |`);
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
    lines.push(`## 5. 2026 AI / GEO Crawler & Entity Readiness`);
    lines.push("");
    lines.push(`- **/llms.txt**: **${g.llmsTxt.status}** — ${escapeMarkdownCell(g.llmsTxt.reasonEn)}`);
    lines.push(`- **/llms-full.txt**: **${g.llmsFullTxt.status}** — ${escapeMarkdownCell(g.llmsFullTxt.reasonEn)}`);
    lines.push(`- **JSON-LD Entities**: ${g.schema.entities.length} (${escapeMarkdownCell(g.schema.allTypes.join(", ") || "none")}), Syntax Errors: ${g.schema.syntaxErrors.length}, Authority \`sameAs\`: ${g.schema.authorityDomains.length}`);
    lines.push("");
    lines.push(`| AI Bot | Category | Access | Matched Group | Matched Rule |`);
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
      const cleanText = h.text.replace(/\r?\n/g, " ").trim() || "(empty)";
      const flag = h.hidden ? " [hidden]" : "";
      return `${indent}- **H${h.level}** ${cleanText}${flag}`;
    })
    .join("\n");
}
