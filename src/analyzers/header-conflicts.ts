/**
 * HTTP Response Headers vs HTML Meta / Canonical Cross-Auditor.
 * Detects X-Robots-Tag conflicts, RFC 8288 HTTP Link canonical mismatches,
 * missing HSTS on HTTPS, Cache-Control: no-store TTFB penalties, and redirect chain hazards.
 */
import type { DomSeoSnapshot, HeaderConflictIssue, RedirectHop, TabHopSession } from "../shared/types.js";

export function extractCanonicalFromLinkHeader(linkHeader: string | undefined): string | null {
  if (!linkHeader) return null;
  // RFC 8288 Link: <https://example.com/page>; rel="canonical"
  const segments = linkHeader.split(/,(?=\s*<)/);
  for (const seg of segments) {
    const urlMatch = seg.match(/<\s*([^>]+)\s*>/);
    if (!urlMatch?.[1]) continue;
    if (/;\s*rel\s*=\s*"?(?:[^";]*\s)?canonical(?:\s[^";]*)?"?(?:;|$)/i.test(seg)) {
      return urlMatch[1].trim();
    }
  }
  return null;
}

function normalizeUrlForCompare(rawUrl: string, baseUrl?: string): string {
  try {
    const u = baseUrl ? new URL(rawUrl, baseUrl) : new URL(rawUrl);
    u.hash = "";
    return u.href;
  } catch {
    return rawUrl.trim();
  }
}

function hasDirective(raw: string | undefined, directive: string): boolean {
  if (!raw) return false;
  const re = new RegExp(`(?:^|[\\s,;:])${directive}(?:$|[\\s,;])`, "i");
  return re.test(raw);
}

export function detectHeaderConflicts(
  session: TabHopSession | null,
  snapshot: DomSeoSnapshot | null
): HeaderConflictIssue[] {
  const issues: HeaderConflictIssue[] = [];
  if (!session || session.hops.length === 0) return issues;

  if (session.truncated) {
    issues.push({
      id: "redirect-loop-truncated",
      severity: "critical",
      titleEn: "Redirect Loop / Excessive Chain (> 20 Hops)",
      titleZh: "重定向死循环 / 超长链路告警（超过 20 跳）",
      detailEn: "Navigation exceeded 20 hops and was truncated. Search crawlers abort after 5–10 redirects.",
      detailZh: "当前导航超过 20 跳上限已被截断，Googlebot/AI 爬虫通常在 5–10 跳后直接放弃抓取。",
    });
  }

  const redirectHops: RedirectHop[] = [];
  let finalHop: RedirectHop | null = null;
  for (const hop of session.hops) {
    if (
      hop.kind === "server_redirect" ||
      hop.kind === "hsts_upgrade" ||
      hop.kind === "meta_refresh" ||
      hop.kind === "js_redirect"
    ) {
      redirectHops.push(hop);
    }
    if (hop.kind === "final" || hop.kind === "error") {
      finalHop = hop;
    }
  }
  if (!finalHop) {
    finalHop = session.hops[session.hops.length - 1] ?? null;
  }

  // Check intermediate redirect hops for X-Robots-Tag or temporary/client redirects
  const realRedirects = redirectHops.filter((h) => !h.isHstsUpgrade);
  if (realRedirects.length >= 2) {
    issues.push({
      id: "multi-hop-chain",
      severity: "warning",
      titleEn: `Multi-Hop Redirect Chain (${realRedirects.length} hops)`,
      titleZh: `多跳重定向链损耗（共 ${realRedirects.length} 跳）`,
      detailEn: `Consolidate intermediate redirects directly to the final destination to save crawl budget and cut ${session.totalLatencyMs}ms latency.`,
      detailZh: `建议将中间跳转合并为一步直达最终 URL，减少爬虫预算损耗与 ${session.totalLatencyMs}ms 累计延迟。`,
    });
  }

  for (const rHop of redirectHops) {
    const intermediateRobots = rHop.importantHeaders["x-robots-tag"];
    if (intermediateRobots) {
      issues.push({
        id: `intermediate-x-robots-${rHop.index}`,
        severity: "info",
        titleEn: `Intermediate Hop #${rHop.index + 1} Carries X-Robots-Tag`,
        titleZh: `中间跳 #${rHop.index + 1} 携带了 X-Robots-Tag`,
        detailEn: `Hop ${rHop.statusCode} (${rHop.url}) sent X-Robots-Tag: "${intermediateRobots}". Directives on redirecting URLs can confuse index consolidation.`,
        detailZh: `状态码 ${rHop.statusCode} 中间跳返回了 X-Robots-Tag: "${intermediateRobots}"，可能干扰权重合并。`,
        headerValue: intermediateRobots,
      });
    }

    if (rHop.kind === "meta_refresh" || rHop.kind === "js_redirect") {
      issues.push({
        id: `client-redirect-${rHop.index}`,
        severity: "warning",
        titleEn: `Client-Side ${rHop.kind === "meta_refresh" ? "Meta Refresh" : "JavaScript"} Redirect Detected`,
        titleZh: `检出客户端 ${rHop.kind === "meta_refresh" ? "Meta Refresh" : "JavaScript"} 跳转`,
        detailEn: `Client-side redirects require HTML/JS rendering and are ignored by most 2026 AI retrieval bots. Replace with HTTP 301/308.`,
        detailZh: `客户端跳转依赖浏览器解析渲染，绝大多数 2026 AI 实时检索爬虫无法跟随，建议改为服务端 301/308。`,
      });
    }
  }

  if (!finalHop) return issues;

  const xRobots = finalHop.importantHeaders["x-robots-tag"] ?? "";
  const headerNoindex = hasDirective(xRobots, "noindex") || hasDirective(xRobots, "none");
  const headerIndex = hasDirective(xRobots, "index");

  if (snapshot) {
    const htmlRobotsCombined = [snapshot.metaRobots, snapshot.metaGooglebot].filter(Boolean).join(", ");
    const htmlNoindex = hasDirective(htmlRobotsCombined, "noindex") || hasDirective(htmlRobotsCombined, "none");

    if (headerNoindex && !htmlNoindex) {
      issues.push({
        id: "x-robots-noindex-conflict",
        severity: "critical",
        titleEn: "HTTP X-Robots-Tag: noindex Blocks Indexing Despite HTML",
        titleZh: "严重冲突：HTTP X-Robots-Tag: noindex 阻断页面索引",
        detailEn: `HTTP header sends "${xRobots}" while HTML meta robots is "${htmlRobotsCombined || "(implicit index)"}". The most restrictive rule wins — this page CANNOT be indexed!`,
        detailZh: `HTTP 响应头返回 "${xRobots}"，而 HTML Meta 为 "${htmlRobotsCombined || "默认允许索引"}"。搜索引擎按最严规则执行，页面将被彻底禁止索引！`,
        headerValue: xRobots,
        htmlValue: htmlRobotsCombined || "index (default)",
      });
    } else if (htmlNoindex && headerIndex) {
      issues.push({
        id: "html-noindex-vs-header-index",
        severity: "warning",
        titleEn: "Conflicting Robots Directives (HTML noindex vs HTTP index)",
        titleZh: "索引指令冲突（HTML noindex vs HTTP X-Robots-Tag index）",
        detailEn: `HTML meta declares "${htmlRobotsCombined}" while HTTP X-Robots-Tag declares "${xRobots}". Crawlers obey the restrictive noindex.`,
        detailZh: `HTML 声明了 "${htmlRobotsCombined}" 而响应头声明 "${xRobots}"，搜索引擎仍会按 noindex 拒绝收录。`,
        headerValue: xRobots,
        htmlValue: htmlRobotsCombined,
      });
    }

    const linkHeaderRaw = finalHop.importantHeaders["link"];
    const headerCanonicalRaw = extractCanonicalFromLinkHeader(linkHeaderRaw);
    if (headerCanonicalRaw && snapshot.canonical) {
      const normHeaderCanon = normalizeUrlForCompare(headerCanonicalRaw, finalHop.url);
      const normHtmlCanon = normalizeUrlForCompare(snapshot.canonical, snapshot.url);
      if (normHeaderCanon !== normHtmlCanon) {
        issues.push({
          id: "dual-canonical-mismatch",
          severity: "critical",
          titleEn: "Dual Canonical Mismatch (HTTP Link Header vs HTML <link>)",
          titleZh: "Canonical 双重声明不一致（HTTP Link 头 vs HTML 标签）",
          detailEn: `HTTP Link header points to "${normHeaderCanon}" while HTML <link rel="canonical"> points to "${normHtmlCanon}". Crawlers may ignore both.`,
          detailZh: `HTTP Link 头指向 "${normHeaderCanon}"，而 HTML 标签指向 "${normHtmlCanon}"，双重冲突会导致搜索引擎忽略规范链接。`,
          headerValue: normHeaderCanon,
          htmlValue: normHtmlCanon,
        });
      }
    }
  }

  // Missing HSTS on HTTPS final response
  const isHttps = /^https:\/\//i.test(finalHop.url);
  const hsts = finalHop.importantHeaders["strict-transport-security"];
  if (isHttps && finalHop.statusCode > 0 && !finalHop.fromCache && !hsts) {
    issues.push({
      id: "missing-hsts",
      severity: "warning",
      titleEn: "Missing Strict-Transport-Security (HSTS) Header",
      titleZh: "HTTPS 响应缺失 Strict-Transport-Security (HSTS) 安全头",
      detailEn: "Without HSTS, HTTP links incur an extra network redirect instead of an instant browser HSTS upgrade.",
      detailZh: "未配置 HSTS 会导致首次 http:// 访问必须经历真实服务端重定向，增加首跳耗时与降级风险。",
    });
  }

  // Cache-Control: no-store check
  const cacheControl = finalHop.importantHeaders["cache-control"] ?? "";
  if (/\bno-store\b/i.test(cacheControl)) {
    issues.push({
      id: "cache-control-no-store",
      severity: "info",
      titleEn: "Cache-Control: no-store Degrades Repeat TTFB & bfcache",
      titleZh: "Cache-Control: no-store 禁用浏览器缓存与往返缓存 (bfcache)",
      detailEn: `Response sent "${cacheControl}", disabling instant back/forward navigation and increasing Core Web Vitals TTFB/LCP.`,
      detailZh: `响应头携带 "${cacheControl}"，会破坏浏览器前进/后退瞬时恢复并拖慢 TTFB 指标。`,
      headerValue: cacheControl,
    });
  }

  return issues;
}
