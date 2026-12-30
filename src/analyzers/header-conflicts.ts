/**
 * HTTP Response Headers vs HTML Meta / Canonical / Hreflang Cross-Auditor.
 * Detects X-Robots-Tag conflicts, RFC 8288 HTTP Link canonical & hreflang entries,
 * missing HSTS on HTTPS, Cache-Control: no-store TTFB penalties, and redirect chain hazards.
 */
import type {
  DomSeoSnapshot,
  HeaderConflictIssue,
  HreflangItem,
  RedirectHop,
  TabHopSession,
} from "../shared/types.js";
import { extractApplicableXRobotsDirectives } from "./robots-parser.js";

const HREFLANG_ISO_RE = /^[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?$/i;

export function isValidHreflangCode(rawCode: string): boolean {
  const code = rawCode.trim();
  if (!code) return false;
  if (code.toLowerCase() === "x-default") return true;
  return HREFLANG_ISO_RE.test(code);
}

/**
 * Returns the authoritative underlying HTTP document response hop (`kind === "final" || kind === "error"`),
 * so subsequent SPA `history.pushState` hops (`statusCode: 0`, `importantHeaders: {}`) never shadow
 * the document's HTTP status code, `X-Robots-Tag`, or RFC 8288 `Link` headers.
 */
export function getAuthoritativeHttpHop(
  session: TabHopSession | null | undefined
): RedirectHop | null {
  if (!session || session.hops.length === 0) return null;
  for (let i = session.hops.length - 1; i >= 0; i--) {
    const hop = session.hops[i]!;
    if (hop.kind === "final" || hop.kind === "error") {
      return hop;
    }
  }
  return session.hops[session.hops.length - 1] ?? null;
}

/**
 * Splits an RFC 8288 `Link` header into individual link-value segments without breaking on commas
 * inside `<URI-Reference>` or quoted parameter strings.
 */
export function splitRfc8288LinkHeader(linkHeader: string): string[] {
  const segments: string[] = [];
  let inAngles = false;
  let inQuotes = false;
  let escaped = false;
  let start = 0;

  for (let i = 0; i < linkHeader.length; i++) {
    const ch = linkHeader[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inQuotes && ch === "\\") {
      escaped = true;
      continue;
    }
    if (!inAngles && ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes) {
      if (ch === "<") inAngles = true;
      else if (ch === ">") inAngles = false;
      else if (ch === "," && !inAngles) {
        const seg = linkHeader.slice(start, i).trim();
        if (seg) segments.push(seg);
        start = i + 1;
      }
    }
  }

  const tail = linkHeader.slice(start).trim();
  if (tail) segments.push(tail);
  return segments;
}

function linkSegmentHasRel(segmentAfterUri: string, targetRel: string): boolean {
  const relMatch = segmentAfterUri.match(/;\s*rel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s;,]+))/i);
  if (!relMatch) return false;
  const rawRel = (relMatch[1] ?? relMatch[2] ?? relMatch[3] ?? "").trim().toLowerCase();
  return rawRel.split(/\s+/).includes(targetRel.toLowerCase());
}

export function extractCanonicalFromLinkHeader(linkHeader: string | undefined): string | null {
  if (!linkHeader) return null;
  for (const seg of splitRfc8288LinkHeader(linkHeader)) {
    const urlMatch = seg.match(/<([^>]+)>/);
    const rawHref = urlMatch?.[1]?.trim() ?? "";
    if (!urlMatch || !rawHref) continue;
    const paramsPart = seg.slice((urlMatch.index ?? 0) + urlMatch[0].length);
    if (linkSegmentHasRel(paramsPart, "canonical")) {
      return rawHref;
    }
  }
  return null;
}

export function extractHreflangsFromLinkHeader(
  linkHeader: string | undefined,
  baseUrl?: string
): HreflangItem[] {
  if (!linkHeader) return [];
  const items: HreflangItem[] = [];

  for (const seg of splitRfc8288LinkHeader(linkHeader)) {
    const urlMatch = seg.match(/<([^>]+)>/);
    const rawHref = urlMatch?.[1]?.trim() ?? "";
    if (!urlMatch || !rawHref) continue;
    const paramsPart = seg.slice((urlMatch.index ?? 0) + urlMatch[0].length);
    if (!linkSegmentHasRel(paramsPart, "alternate")) continue;

    let resolvedHref = rawHref;
    if (rawHref && baseUrl) {
      try {
        resolvedHref = new URL(rawHref, baseUrl).href;
      } catch {
        resolvedHref = rawHref;
      }
    }

    const hlRegex = /;\s*hreflang\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s;,]+))/gi;
    let m: RegExpExecArray | null;
    while ((m = hlRegex.exec(paramsPart)) !== null) {
      const code = (m[1] ?? m[2] ?? m[3] ?? "").trim();
      if (!code) continue;
      items.push({
        hreflang: code,
        href: resolvedHref,
        validCode: isValidHreflangCode(code),
        isXDefault: code.toLowerCase() === "x-default",
        source: "http",
      });
    }
  }

  return items;
}

export function normalizeUrlForCompare(rawUrl: string, baseUrl?: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  try {
    const u = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    u.hash = "";
    return u.href;
  } catch {
    return trimmed.split("#")[0] ?? trimmed;
  }
}

export function getMergedHreflangs(
  session: TabHopSession | null,
  snapshot: DomSeoSnapshot | null
): HreflangItem[] {
  const htmlItems = snapshot?.hreflangs ?? [];
  const httpHop = getAuthoritativeHttpHop(session);
  const linkHeader = httpHop?.importantHeaders["link"];
  const baseUrl = snapshot?.url || httpHop?.url;
  const httpItems = extractHreflangsFromLinkHeader(linkHeader, baseUrl);
  if (httpItems.length === 0) return htmlItems;

  const merged = [...htmlItems];
  for (const item of httpItems) {
    const duplicateSameSource = merged.some(
      (existing) =>
        existing.source === item.source &&
        existing.hreflang.toLowerCase() === item.hreflang.toLowerCase() &&
        normalizeUrlForCompare(existing.href, baseUrl) === normalizeUrlForCompare(item.href, baseUrl)
    );
    if (!duplicateSameSource) {
      merged.push(item);
    }
  }
  return merged;
}

export interface HreflangClusterAudit {
  total: number;
  hasXDefault: boolean;
  hasSelfReference: boolean;
  expectedSelfUrl: string;
  conflictingCodes: Array<{ code: string; urls: string[] }>;
  invalidCodes: string[];
  selfReferencedIndices: Set<number>;
  conflictingCodeSet: Set<string>;
}

export function auditHreflangCluster(params: {
  hreflangs: HreflangItem[];
  pageUrl: string;
  canonicalUrl?: string | null;
}): HreflangClusterAudit {
  const { hreflangs, pageUrl, canonicalUrl } = params;
  const normPage = normalizeUrlForCompare(pageUrl);
  const normCanon = canonicalUrl ? normalizeUrlForCompare(canonicalUrl, pageUrl) : "";
  const expectedSelfUrl = normCanon || normPage;

  const selfReferencedIndices = new Set<number>();
  const urlsByCode = new Map<string, Set<string>>();
  const invalidCodes: string[] = [];
  let hasXDefault = false;

  hreflangs.forEach((item, idx) => {
    if (item.isXDefault) hasXDefault = true;
    if (!item.validCode) {
      invalidCodes.push(item.hreflang || "(empty)");
    }

    const normTarget = normalizeUrlForCompare(item.href, pageUrl);
    if (
      normTarget &&
      (normTarget === normPage || (Boolean(normCanon) && normTarget === normCanon))
    ) {
      selfReferencedIndices.add(idx);
    }

    const codeKey = item.hreflang.trim().toLowerCase();
    if (codeKey && normTarget) {
      const set = urlsByCode.get(codeKey) ?? new Set<string>();
      set.add(normTarget);
      urlsByCode.set(codeKey, set);
    }
  });

  const conflictingCodes: Array<{ code: string; urls: string[] }> = [];
  const conflictingCodeSet = new Set<string>();
  for (const [code, urlSet] of urlsByCode.entries()) {
    if (urlSet.size > 1) {
      conflictingCodes.push({ code, urls: Array.from(urlSet) });
      conflictingCodeSet.add(code);
    }
  }

  return {
    total: hreflangs.length,
    hasXDefault,
    hasSelfReference: hreflangs.length === 0 || selfReferencedIndices.size > 0,
    expectedSelfUrl,
    conflictingCodes,
    invalidCodes,
    selfReferencedIndices,
    conflictingCodeSet,
  };
}

function hasDirective(raw: string | undefined, directive: string): boolean {
  if (!raw) return false;
  const re = new RegExp(`(?:^|[\\s,;])${directive}(?:$|[\\s,;])`, "i");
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
  for (const hop of session.hops) {
    if (
      hop.kind === "server_redirect" ||
      hop.kind === "hsts_upgrade" ||
      hop.kind === "meta_refresh" ||
      hop.kind === "js_redirect"
    ) {
      redirectHops.push(hop);
    }
  }
  const finalHop = getAuthoritativeHttpHop(session);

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

  const xRobotsRaw = finalHop.importantHeaders["x-robots-tag"] ?? "";
  const applicableXRobots = extractApplicableXRobotsDirectives(xRobotsRaw);
  const headerNoindex =
    hasDirective(applicableXRobots, "noindex") || hasDirective(applicableXRobots, "none");
  const headerIndex = hasDirective(applicableXRobots, "index");

  if (snapshot) {
    const htmlRobotsCombined = [snapshot.metaRobots, snapshot.metaGooglebot].filter(Boolean).join(", ");
    const htmlNoindex = hasDirective(htmlRobotsCombined, "noindex") || hasDirective(htmlRobotsCombined, "none");

    if (headerNoindex && !htmlNoindex) {
      issues.push({
        id: "x-robots-noindex-conflict",
        severity: "critical",
        titleEn: "HTTP X-Robots-Tag: noindex Blocks Indexing Despite HTML",
        titleZh: "严重冲突：HTTP X-Robots-Tag: noindex 阻断页面索引",
        detailEn: `HTTP header sends "${xRobotsRaw}" while HTML meta robots is "${htmlRobotsCombined || "(implicit index)"}". The most restrictive rule wins — this page CANNOT be indexed!`,
        detailZh: `HTTP 响应头返回 "${xRobotsRaw}"，而 HTML Meta 为 "${htmlRobotsCombined || "默认允许索引"}"。搜索引擎按最严规则执行，页面将被彻底禁止索引！`,
        headerValue: xRobotsRaw,
        htmlValue: htmlRobotsCombined || "index (default)",
      });
    } else if (htmlNoindex && headerIndex) {
      issues.push({
        id: "html-noindex-vs-header-index",
        severity: "warning",
        titleEn: "Conflicting Robots Directives (HTML noindex vs HTTP index)",
        titleZh: "索引指令冲突（HTML noindex vs HTTP X-Robots-Tag index）",
        detailEn: `HTML meta declares "${htmlRobotsCombined}" while HTTP X-Robots-Tag declares "${xRobotsRaw}". Crawlers obey the restrictive noindex.`,
        detailZh: `HTML 声明了 "${htmlRobotsCombined}" 而响应头声明 "${xRobotsRaw}"，搜索引擎仍会按 noindex 拒绝收录。`,
        headerValue: xRobotsRaw,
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
