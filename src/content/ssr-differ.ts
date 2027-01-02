/**
 * 9-Signal SSR Raw HTML vs Hydrated CSR DOM Semantic Differ (`src/content/ssr-differ.ts`).
 *
 * Security rule: Uses browser-native inert `new DOMParser().parseFromString(rawHtml, "text/html")`
 * inside Content Script / UI thread (NEVER in Chromium Service Worker, NEVER via innerHTML).
 * Includes a deterministic zero-dependency tag extractor fallback when run in bare Node.js unit tests.
 */
import type {
  DomSeoSnapshot,
  SsrDiffItem,
  SsrDiffResult,
  SsrDiffVerdict,
  SsrFetchMode,
} from "../shared/types.js";
import {
  collectAllMetaContent,
  countVisibleWordsFromText,
  getHtmlTitleElements,
} from "./dom-extractor.js";

export interface ExtractedRawSignals {
  title: string;
  titleCount: number;
  metaDescription: string;
  metaDescriptionCount: number;
  canonical: string;
  metaRobots: string;
  hreflangs: Array<{ hreflang: string; href: string }>;
  h1Texts: string[];
  totalHeadings: number;
  visibleWordCount: number;
  crawlableLinkCount: number;
  jsonLdTypes: string[];
}

function resolveMaybeUrl(raw: string, baseUrl: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    return new URL(trimmed, baseUrl).href;
  } catch {
    return trimmed;
  }
}

function extractTypesFromJsonLdBlocks(blocks: string[]): string[] {
  const types = new Set<string>();

  function visit(node: unknown): void {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    const obj = node as Record<string, unknown>;
    const rawType = obj["@type"];
    if (typeof rawType === "string" && rawType.trim()) {
      types.add(rawType.trim().replace(/^https?:\/\/schema\.org\//i, ""));
    } else if (Array.isArray(rawType)) {
      for (const item of rawType) {
        if (typeof item === "string" && item.trim()) {
          types.add(item.trim().replace(/^https?:\/\/schema\.org\//i, ""));
        }
      }
    }
    if (Array.isArray(obj["@graph"])) {
      visit(obj["@graph"]);
    }
  }

  for (const raw of blocks) {
    try {
      visit(JSON.parse(raw));
    } catch {
      // Syntax errors handled by schema-auditor
    }
  }
  return Array.from(types).sort();
}

function extractSignalsViaDomParser(rawHtml: string, baseUrl: string): ExtractedRawSignals {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, "text/html");

  const htmlTitleEls = getHtmlTitleElements(doc);
  const title = (
    htmlTitleEls.find((el) => (el.textContent ?? "").trim().length > 0)?.textContent ??
    htmlTitleEls[0]?.textContent ??
    ""
  )
    .replace(/\s+/g, " ")
    .trim();
  const titleCount = htmlTitleEls.length;

  const descNodes = Array.from(doc.querySelectorAll('meta[name="description" i]'));
  const metaDescriptionCount = descNodes.length;
  const metaDescription = (
    descNodes.map((el) => (el.getAttribute("content") ?? "").trim()).find(Boolean) ??
    doc.querySelector('meta[property="description" i]')?.getAttribute("content") ??
    ""
  ).trim();

  const rawCanon = (doc.querySelector('link[rel~="canonical" i], link[rel="canonical" i]')?.getAttribute("href") ?? "").trim();
  const canonical = resolveMaybeUrl(rawCanon, baseUrl);

  const robotsParts = [
    collectAllMetaContent(doc, 'meta[name="robots" i]'),
    collectAllMetaContent(doc, 'meta[name="googlebot" i]'),
  ]
    .map((s) => s.trim())
    .filter(Boolean);
  const metaRobots = robotsParts.join(", ");

  const hreflangs = Array.from(
    doc.querySelectorAll('link[rel~="alternate" i][hreflang], link[rel="alternate" i][hreflang]')
  ).map((el) => ({
    hreflang: (el.getAttribute("hreflang") ?? "").trim().toLowerCase(),
    href: resolveMaybeUrl(el.getAttribute("href") ?? "", baseUrl),
  }));

  const h1Texts = Array.from(doc.querySelectorAll("h1"))
    .map((h) => (h.textContent ?? "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const totalHeadings = doc.querySelectorAll("h1, h2, h3, h4, h5, h6").length;

  // Strip non-content elements in the offline parsed document before counting words
  for (const noise of Array.from(doc.querySelectorAll("script, style, noscript, template, svg, nav, footer, [hidden]"))) {
    noise.remove();
  }
  const visibleWordCount = countVisibleWordsFromText(doc.body?.textContent ?? "");

  let crawlableLinkCount = 0;
  for (const a of Array.from(doc.querySelectorAll("a[href]"))) {
    const href = (a.getAttribute("href") ?? "").trim();
    if (href && href !== "#" && !/^javascript:/i.test(href)) {
      crawlableLinkCount++;
    }
  }

  // Re-parse JSON-LD from original rawHtml because script tags were removed above
  const docForLd = parser.parseFromString(rawHtml, "text/html");
  const ldBlocks = Array.from(docForLd.querySelectorAll('script[type="application/ld+json" i]')).map(
    (s) => s.textContent ?? ""
  );

  return {
    title,
    titleCount,
    metaDescription,
    metaDescriptionCount,
    canonical,
    metaRobots,
    hreflangs,
    h1Texts,
    totalHeadings,
    visibleWordCount,
    crawlableLinkCount,
    jsonLdTypes: extractTypesFromJsonLdBlocks(ldBlocks),
  };
}

function parseAttributesFromTag(tagHtml: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  let firstSkipped = false;
  while ((m = attrRe.exec(tagHtml)) !== null) {
    if (!firstSkipped) {
      firstSkipped = true;
      continue;
    }
    const name = m[1]!.toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[name] = decodeBasicEntities(val);
  }
  return attrs;
}

function decodeBasicEntities(str: string): string {
  return str
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, " ");
}

function stripTags(htmlFragment: string): string {
  return decodeBasicEntities(htmlFragment.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Pure TypeScript offline fallback used ONLY in bare Node.js unit tests where `DOMParser` is absent.
 */
function extractSignalsPureFallback(rawHtml: string, baseUrl: string): ExtractedRawSignals {
  const withoutComments = rawHtml.replace(/<!--[\s\S]*?-->/g, "");
  // Exclude <svg>, <script>, <style>, <noscript>, <template> before matching HTML <title> tags
  const withoutSvgAndScripts = withoutComments.replace(
    /<(svg|script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi,
    " "
  );

  let title = "";
  let titleCount = 0;
  const titleRe = /<title\b[^>]*>([\s\S]*?)<\/title>/gi;
  let tm: RegExpExecArray | null;
  while ((tm = titleRe.exec(withoutSvgAndScripts)) !== null) {
    titleCount++;
    const candidate = stripTags(tm[1] ?? "");
    if (!title && candidate) {
      title = candidate;
    }
  }

  let metaDescription = "";
  let propDescription = "";
  let metaDescriptionCount = 0;
  const robotsParts: string[] = [];
  const metaRe = /<meta\b[^>]*>/gi;
  let mm: RegExpExecArray | null;
  while ((mm = metaRe.exec(withoutSvgAndScripts)) !== null) {
    const attrs = parseAttributesFromTag(mm[0]);
    const rawName = (attrs.name || "").toLowerCase();
    const rawProp = (attrs.property || "").toLowerCase();
    const content = (attrs.content || "").trim();
    if (rawName === "description") {
      metaDescriptionCount++;
      if (!metaDescription && content) {
        metaDescription = content;
      }
    } else if (!propDescription && rawProp === "description" && content) {
      propDescription = content;
    }
    if ((rawName === "robots" || rawName === "googlebot") && content) {
      robotsParts.push(content);
    }
  }
  if (!metaDescription && propDescription) {
    metaDescription = propDescription;
  }

  let canonical = "";
  const hreflangs: Array<{ hreflang: string; href: string }> = [];
  const linkRe = /<link\b[^>]*>/gi;
  let lm: RegExpExecArray | null;
  while ((lm = linkRe.exec(withoutComments)) !== null) {
    const attrs = parseAttributesFromTag(lm[0]);
    const relTokens = (attrs.rel || "").toLowerCase().split(/\s+/);
    if (!canonical && relTokens.includes("canonical") && attrs.href) {
      canonical = resolveMaybeUrl(attrs.href, baseUrl);
    }
    if (relTokens.includes("alternate") && attrs.hreflang) {
      hreflangs.push({
        hreflang: attrs.hreflang.trim().toLowerCase(),
        href: resolveMaybeUrl(attrs.href || "", baseUrl),
      });
    }
  }

  const ldBlocks: string[] = [];
  const ldRe = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = ldRe.exec(withoutComments)) !== null) {
    if (sm[1]) ldBlocks.push(sm[1]);
  }

  const h1Texts: string[] = [];
  let totalHeadings = 0;
  const headingRe = /<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let hm: RegExpExecArray | null;
  while ((hm = headingRe.exec(withoutComments)) !== null) {
    totalHeadings++;
    if (hm[1]!.toLowerCase() === "h1") {
      const txt = stripTags(hm[2] ?? "");
      if (txt) h1Texts.push(txt);
    }
  }

  let crawlableLinkCount = 0;
  const anchorRe = /<a\b[^>]*>/gi;
  let am: RegExpExecArray | null;
  while ((am = anchorRe.exec(withoutComments)) !== null) {
    const attrs = parseAttributesFromTag(am[0]);
    const href = (attrs.href || "").trim();
    if (href && href !== "#" && !/^javascript:/i.test(href)) {
      crawlableLinkCount++;
    }
  }

  const bodyMatch = withoutComments.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const bodyRaw = bodyMatch?.[1] ?? withoutComments;
  const strippedBody = bodyRaw
    .replace(/<(script|style|noscript|template|svg|nav|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  const visibleWordCount = countVisibleWordsFromText(decodeBasicEntities(strippedBody));

  return {
    title,
    titleCount,
    metaDescription,
    metaDescriptionCount,
    canonical,
    metaRobots: robotsParts.join(", "),
    hreflangs,
    h1Texts,
    totalHeadings,
    visibleWordCount,
    crawlableLinkCount,
    jsonLdTypes: extractTypesFromJsonLdBlocks(ldBlocks),
  };
}

export function extractSsrSignalsFromRawHtml(rawHtml: string, baseUrl: string): ExtractedRawSignals {
  if (typeof DOMParser !== "undefined") {
    try {
      return extractSignalsViaDomParser(rawHtml, baseUrl);
    } catch {
      // Fall back cleanly to zero-DOM parser if strict host Trusted Types CSP rejects DOMParser.parseFromString
    }
  }
  return extractSignalsPureFallback(rawHtml, baseUrl);
}

function hasNoindexToken(str: string): boolean {
  return /(?:^|[\s,;:])(?:noindex|none)(?:$|[\s,;])/i.test(str);
}

function compareTextSignal(
  ssrVal: string,
  csrVal: string,
  criticalOnChange = false
): { verdict: SsrDiffVerdict; severity: "ok" | "info" | "warning" | "critical" } {
  if (!ssrVal && !csrVal) return { verdict: "MATCH", severity: "info" };
  if (!ssrVal && csrVal) {
    return {
      verdict: "CSR_ONLY",
      severity: criticalOnChange ? "critical" : "warning",
    };
  }
  if (ssrVal && !csrVal) {
    return { verdict: "SSR_ONLY", severity: "warning" };
  }
  if (ssrVal === csrVal) {
    return { verdict: "MATCH", severity: "ok" };
  }
  return {
    verdict: criticalOnChange ? "CRITICAL" : "MODIFIED",
    severity: criticalOnChange ? "critical" : "warning",
  };
}

export function computeSsrCsrDiff(params: {
  rawHtml: string;
  httpStatus: number;
  mode: SsrFetchMode;
  csrSnapshot: DomSeoSnapshot;
}): SsrDiffResult {
  const { rawHtml, httpStatus, mode, csrSnapshot } = params;
  const ssr = extractSsrSignalsFromRawHtml(rawHtml, csrSnapshot.url);

  const csrRobotsCombined = [csrSnapshot.metaRobots, csrSnapshot.metaGooglebot]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(", ");

  const ssrNoindex = hasNoindexToken(ssr.metaRobots);
  const csrNoindex = hasNoindexToken(csrRobotsCombined);
  const fatalNoindexDeadlock = ssrNoindex && !csrNoindex;

  const csrCrawlableLinks = csrSnapshot.linkCounts.internal + csrSnapshot.linkCounts.external;
  const csrH1Texts = csrSnapshot.headings
    .filter((h) => h.level === 1 && !h.hidden)
    .map((h) => h.text)
    .filter(Boolean);
  const csrJsonLdTypes = extractTypesFromJsonLdBlocks(csrSnapshot.jsonLdBlocks);

  const csrReliancePct =
    csrSnapshot.visibleWordCount <= 0
      ? 0
      : Math.round(
          Math.max(0, 1 - ssr.visibleWordCount / Math.max(csrSnapshot.visibleWordCount, 1)) * 100
        );
  const relianceSeverity: "ok" | "warning" | "critical" =
    csrReliancePct > 75 ? "critical" : csrReliancePct > 40 ? "warning" : "ok";

  const items: SsrDiffItem[] = [];

  // 1. Title
  const isPlaceholderSsrTitle = /^(?:loading\.{0,3}|untitled|react app|vite app)$/i.test(ssr.title);
  const titleCmp = isPlaceholderSsrTitle && csrSnapshot.title
    ? { verdict: "CSR_ONLY" as SsrDiffVerdict, severity: "critical" as const }
    : compareTextSignal(ssr.title, csrSnapshot.title, false);
  items.push({
    id: "title",
    ssrValue: ssr.title || "(empty)",
    csrValue: csrSnapshot.title || "(empty)",
    verdict: titleCmp.verdict,
    severity: titleCmp.verdict === "CSR_ONLY" ? "critical" : titleCmp.severity,
    detailEn:
      titleCmp.verdict === "MATCH"
        ? "Title is rendered identically in raw SSR HTML."
        : "Title relies on client JS hydration; non-JS AI search bots will read the raw SSR title.",
    detailZh:
      titleCmp.verdict === "MATCH"
        ? "Title 在 SSR 原始 HTML 中直出一致。"
        : "网页标题被前端 JS 注入或改写，不执行 JS 的 AI 检索爬虫只会读取原始 SSR 标题。",
  });

  // 2. Meta Description
  const descCmp = compareTextSignal(ssr.metaDescription, csrSnapshot.metaDescription, false);
  items.push({
    id: "metaDescription",
    ssrValue: ssr.metaDescription || "(empty)",
    csrValue: csrSnapshot.metaDescription || "(empty)",
    verdict: descCmp.verdict,
    severity: descCmp.verdict === "CSR_ONLY" ? "critical" : descCmp.severity,
    detailEn:
      descCmp.verdict === "MATCH"
        ? "Meta description matches between SSR and CSR."
        : "Client-injected meta description is invisible to OAI-SearchBot, PerplexityBot, and social unfurlers.",
    detailZh:
      descCmp.verdict === "MATCH"
        ? "Meta 描述在 SSR 与 CSR 中保持一致。"
        : "仅靠客户端注入的 Meta 描述无法被 AI 搜索爬虫与社交分享卡片抓取。",
  });

  // 3. Canonical URL
  const canonCmp = compareTextSignal(ssr.canonical, csrSnapshot.canonical, true);
  items.push({
    id: "canonical",
    ssrValue: ssr.canonical || "(missing)",
    csrValue: csrSnapshot.canonical || "(missing)",
    verdict: canonCmp.verdict,
    severity: canonCmp.severity,
    detailEn:
      canonCmp.verdict === "MATCH"
        ? "Canonical URL is authoritatively served in SSR HTML."
        : "CRITICAL: Google & AI crawlers warn against injecting or mutating <link rel='canonical'> via JavaScript.",
    detailZh:
      canonCmp.verdict === "MATCH"
        ? "Canonical 规范链接已在 SSR 原始 HTML 中权威直出。"
        : "高危：Google 官方明确反对通过前端 JS 动态注入或修改 Canonical 规范链接。",
  });

  // 4. Meta Robots
  let robotsVerdict: SsrDiffVerdict = "MATCH";
  let robotsSeverity: "ok" | "info" | "warning" | "critical" = "ok";
  let robotsDetailEn = "Robots directives match across SSR and CSR.";
  let robotsDetailZh = "Meta Robots 索引指令在 SSR 与 CSR 中完全一致。";

  if (fatalNoindexDeadlock) {
    robotsVerdict = "CRITICAL";
    robotsSeverity = "critical";
    robotsDetailEn =
      "FATAL DEADLOCK: SSR HTML serves 'noindex' while CSR removes it — crawlers abort upon seeing SSR noindex and NEVER render JS!";
    robotsDetailZh =
      "致命死锁：SSR 原始 HTML 返回了 noindex，爬虫首轮看到后会直接放弃进入 JS 渲染队列，前端移除 noindex 永远无效！";
  } else if (!ssrNoindex && csrNoindex) {
    robotsVerdict = "CRITICAL";
    robotsSeverity = "critical";
    robotsDetailEn = "Client JS dynamically injected 'noindex' after page load.";
    robotsDetailZh = "客户端 JS 在页面水合后动态注入了 noindex 禁止索引指令。";
  } else if (ssr.metaRobots !== csrRobotsCombined) {
    robotsVerdict = "MODIFIED";
    robotsSeverity = "warning";
    robotsDetailEn = "Robots meta directives differ between SSR and CSR.";
    robotsDetailZh = "SSR 与 CSR 的 Meta Robots 指令内容不一致。";
  }

  items.push({
    id: "metaRobots",
    ssrValue: ssr.metaRobots || "(implicit index, follow)",
    csrValue: csrRobotsCombined || "(implicit index, follow)",
    verdict: robotsVerdict,
    severity: robotsSeverity,
    detailEn: robotsDetailEn,
    detailZh: robotsDetailZh,
  });

  // 5. Hreflang Set
  const ssrHlSig = ssr.hreflangs
    .map((h) => `${h.hreflang}=${h.href}`)
    .sort()
    .join(" | ");
  const csrHlSig = csrSnapshot.hreflangs
    .map((h) => `${h.hreflang.toLowerCase()}=${h.href}`)
    .sort()
    .join(" | ");
  const hlCmp = compareTextSignal(ssrHlSig, csrHlSig, false);
  items.push({
    id: "hreflang",
    ssrValue: ssr.hreflangs.length > 0 ? `${ssr.hreflangs.length} tag(s)` : "(none)",
    csrValue: csrSnapshot.hreflangs.length > 0 ? `${csrSnapshot.hreflangs.length} tag(s)` : "(none)",
    verdict: hlCmp.verdict,
    severity: hlCmp.severity,
    detailEn:
      hlCmp.verdict === "MATCH"
        ? "Hreflang alternate set is consistent."
        : "Hreflang links should be emitted directly in SSR HTML / HTTP headers.",
    detailZh:
      hlCmp.verdict === "MATCH"
        ? "Hreflang 多语言互指集合一致。"
        : "多语言 Hreflang 应在 SSR 原始 HTML 或 HTTP 响应头中直出。",
  });

  // 6. H1 & Headings
  const ssrH1Summary = `${ssr.h1Texts[0] ? `"${ssr.h1Texts[0]}"` : "(0 H1)"} · ${ssr.totalHeadings} total`;
  const csrH1Summary = `${csrH1Texts[0] ? `"${csrH1Texts[0]}"` : "(0 H1)"} · ${csrSnapshot.headings.length} total`;
  let hVerdict: SsrDiffVerdict = "MATCH";
  let hSeverity: "ok" | "warning" | "critical" = "ok";
  if (ssr.h1Texts.length === 0 && csrH1Texts.length > 0) {
    hVerdict = "CSR_ONLY";
    hSeverity = "critical";
  } else if ((ssr.h1Texts[0] ?? "") !== (csrH1Texts[0] ?? "") || ssr.totalHeadings !== csrSnapshot.headings.length) {
    hVerdict = "MODIFIED";
    hSeverity = "warning";
  }
  items.push({
    id: "headings",
    ssrValue: ssrH1Summary,
    csrValue: csrH1Summary,
    verdict: hVerdict,
    severity: hSeverity,
    detailEn:
      hVerdict === "CSR_ONLY"
        ? "Skeleton SSR Shell: Primary H1 is absent from raw HTML and only hydrated via JS."
        : hVerdict === "MODIFIED"
          ? "Heading outline changes after client hydration."
          : "Primary H1 and heading tree are present in raw SSR HTML.",
    detailZh:
      hVerdict === "CSR_ONLY"
        ? "骨架屏空壳 SSR：原始 HTML 无 H1 主标题，完全依赖前端 JS 水合渲染。"
        : hVerdict === "MODIFIED"
          ? "水合前后页面标题层级数量或主 H1 发生变化。"
          : "主 H1 与标题树已在 SSR 原始 HTML 中直出。",
  });

  // 7. Visible Word Count & CSR Reliance
  const wcVerdict: SsrDiffVerdict =
    csrReliancePct > 75 ? "CSR_ONLY" : csrReliancePct > 40 ? "MODIFIED" : "MATCH";
  items.push({
    id: "wordCount",
    ssrValue: `${ssr.visibleWordCount} words`,
    csrValue: `${csrSnapshot.visibleWordCount} words (${csrReliancePct}% CSR reliance)`,
    verdict: wcVerdict,
    severity: relianceSeverity,
    detailEn:
      csrReliancePct > 75
        ? `Critical (${csrReliancePct}% CSR reliance): Non-JS AI search crawlers see almost zero body copy.`
        : csrReliancePct > 40
          ? `Warning (${csrReliancePct}% CSR reliance): Substantial body text requires JS execution.`
          : `Healthy (${csrReliancePct}% CSR reliance): Core body text is immediately readable in raw HTML.`,
    detailZh:
      csrReliancePct > 75
        ? `红牌（CSR 依赖率 ${csrReliancePct}%）：非 JS AI 检索爬虫几乎无法读到正文内容。`
        : csrReliancePct > 40
          ? `黄牌（CSR 依赖率 ${csrReliancePct}%）：超过四成正文依赖客户端 JS 渲染。`
          : `健康（CSR 依赖率 ${csrReliancePct}%）：核心正文已在 SSR 原始 HTML 直出。`,
  });

  // 8. Crawlable <a href> Links
  let linkVerdict: SsrDiffVerdict = "MATCH";
  let linkSeverity: "ok" | "warning" | "critical" = "ok";
  if (ssr.crawlableLinkCount === 0 && csrCrawlableLinks > 0) {
    linkVerdict = "CSR_ONLY";
    linkSeverity = "critical";
  } else if (csrCrawlableLinks > ssr.crawlableLinkCount + 5 && csrCrawlableLinks > ssr.crawlableLinkCount * 1.4) {
    linkVerdict = "MODIFIED";
    linkSeverity = "warning";
  }
  const pseudoNote = csrSnapshot.linkCounts.jsPseudo > 0 ? ` (+${csrSnapshot.linkCounts.jsPseudo} JS pseudo)` : "";
  items.push({
    id: "links",
    ssrValue: `${ssr.crawlableLinkCount} crawlable <a href>`,
    csrValue: `${csrCrawlableLinks} crawlable <a href>${pseudoNote}`,
    verdict: linkVerdict,
    severity: linkSeverity,
    detailEn:
      linkVerdict === "MATCH"
        ? "Internal/external navigation links are crawlable in raw SSR HTML."
        : "Discovery links added only by client JS or onclick handlers cannot be followed by fast crawlers.",
    detailZh:
      linkVerdict === "MATCH"
        ? "页面内外链已在 SSR 原始 HTML 中提供标准 <a href>。"
        : "大量链接仅在客户端 JS 渲染或使用伪链接，导致非渲染爬虫无法发现下层页面。",
  });

  // 9. JSON-LD @type Set
  const ssrTypesStr = ssr.jsonLdTypes.join(", ");
  const csrTypesStr = csrJsonLdTypes.join(", ");
  const ldCmp = compareTextSignal(ssrTypesStr, csrTypesStr, false);
  items.push({
    id: "jsonLd",
    ssrValue: ssrTypesStr || "(none)",
    csrValue: csrTypesStr || "(none)",
    verdict: ldCmp.verdict,
    severity: ldCmp.verdict === "CSR_ONLY" ? "warning" : ldCmp.severity,
    detailEn:
      ldCmp.verdict === "CSR_ONLY" || ldCmp.verdict === "MODIFIED"
        ? "CSR-Injected Schema: Google WRS can read JS-injected JSON-LD, but non-JS AI crawlers miss it."
        : "Structured data JSON-LD matches between SSR and CSR.",
    detailZh:
      ldCmp.verdict === "CSR_ONLY" || ldCmp.verdict === "MODIFIED"
        ? "CSR 动态注入结构化数据：传统 Google 渲染后可识别，但非 JS AI 爬虫会全部漏读。"
        : "JSON-LD 结构化数据在 SSR 原始 HTML 中完整直出。",
  });

  return {
    mode,
    fetchedUrl: csrSnapshot.url,
    httpStatus,
    ssrWordCount: ssr.visibleWordCount,
    csrWordCount: csrSnapshot.visibleWordCount,
    csrReliancePct,
    relianceSeverity,
    fatalNoindexDeadlock,
    items,
    fetchedAt: Date.now(),
  };
}
