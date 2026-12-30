/**
 * Full On-Page Technical SEO & Media DOM Extractor (`src/content/dom-extractor.ts`).
 */
import { measureSerpPixelWidth } from "../shared/serp-metrics.js";
import type {
  CwvMetrics,
  DomSeoSnapshot,
  HeadingItem,
  HreflangItem,
  ImageItem,
  LinkItem,
  MetaRefreshInfo,
  SocialTags,
} from "../shared/types.js";
import { buildUniqueSelector } from "./element-highlighter.js";

export { measureSerpPixelWidth };

const HREFLANG_ISO_RE = /^[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?$/i;

export function isValidHreflangCode(rawCode: string): boolean {
  const code = rawCode.trim();
  if (!code) return false;
  if (code.toLowerCase() === "x-default") return true;
  return HREFLANG_ISO_RE.test(code);
}

export function parseMetaRefreshContent(
  rawContent: string,
  baseUrl: string
): { delaySec: number; targetUrl?: string } | null {
  const trimmed = rawContent.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*(?:[;,]\s*url\s*=\s*(.+))?$/i);
  if (!match) return null;
  const delaySec = Number(match[1]);
  if (!Number.isFinite(delaySec)) return null;

  let rawTarget = (match[2] ?? "").trim();
  if (
    (rawTarget.startsWith("'") && rawTarget.endsWith("'")) ||
    (rawTarget.startsWith('"') && rawTarget.endsWith('"'))
  ) {
    rawTarget = rawTarget.slice(1, -1).trim();
  }
  if (!rawTarget) {
    return { delaySec };
  }
  try {
    return { delaySec, targetUrl: new URL(rawTarget, baseUrl).href };
  } catch {
    return { delaySec, targetUrl: rawTarget };
  }
}

/**
 * Counts visible words accurately across both Latin/Cyrillic and CJK scripts.
 */
export function countVisibleWordsFromText(rawText: string): number {
  if (!rawText) return 0;
  const cjkMatches = rawText.match(/[\u4E00-\u9FFF\u3400-\u4DBF\u3040-\u30FF\uAC00-\uD7AF]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjk = rawText.replace(/[\u4E00-\u9FFF\u3400-\u4DBF\u3040-\u30FF\uAC00-\uD7AF]/g, " ");
  const wordTokens = nonCjk.match(/[A-Za-z0-9\u00C0-\u024F\u0400-\u04FF]+(?:['’-][A-Za-z0-9]+)*/g);
  return cjkCount + (wordTokens ? wordTokens.length : 0);
}

function getMetaContent(doc: Document, selector: string): string {
  const el = doc.querySelector(selector);
  return (el?.getAttribute("content") ?? "").trim();
}

export function collectAllMetaContent(doc: ParentNode, selector: string): string {
  if (typeof doc.querySelectorAll !== "function") return "";
  return Array.from(doc.querySelectorAll(selector))
    .map((el) => (el.getAttribute("content") ?? "").trim())
    .filter(Boolean)
    .join(", ");
}

function isForeignSvgTitleElement(el: Element): boolean {
  if (el.namespaceURI === "http://www.w3.org/2000/svg") return true;
  if (typeof el.closest === "function" && el.closest("svg")) return true;
  let parent: Element | null = el.parentElement;
  while (parent) {
    if (parent.tagName?.toUpperCase() === "SVG") return true;
    parent = parent.parentElement;
  }
  return false;
}

/**
 * Returns only HTML document `<title>` elements, strictly excluding inline `<svg><title>` icons.
 */
export function getHtmlTitleElements(doc: ParentNode): Element[] {
  if (typeof doc.querySelectorAll !== "function") return [];
  return Array.from(doc.querySelectorAll("title")).filter((el) => !isForeignSvgTitleElement(el));
}

function isElementVisuallyHidden(el: Element): boolean {
  if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") {
    return true;
  }
  try {
    const view = el.ownerDocument?.defaultView;
    if (view && typeof view.getComputedStyle === "function") {
      const style = view.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") {
        return true;
      }
    }
  } catch {
    // Ignore
  }
  return false;
}

function extractBodyVisibleWordCount(doc: Document): number {
  const body = doc.body;
  if (!body) return 0;

  const excludedTags = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "TEMPLATE",
    "SVG",
    "NAV",
    "FOOTER",
  ]);

  const chunks: string[] = [];
  function walk(node: Node): void {
    if (node.nodeType === 3) {
      const val = node.nodeValue?.trim();
      if (val) chunks.push(val);
      return;
    }
    if (node.nodeType !== 1) return;
    const elem = node as Element;
    if (excludedTags.has(elem.tagName.toUpperCase())) return;
    if (elem.hasAttribute("hidden") || elem.getAttribute("aria-hidden") === "true") return;
    if (elem.hasAttribute("data-serphop-highlight-banner")) return;

    for (let c = elem.firstChild; c; c = c.nextSibling) {
      walk(c);
    }
  }

  walk(body);
  return countVisibleWordsFromText(chunks.join(" "));
}

function detectImageUrlFormat(urlStr: string): { format: string; isLegacy: boolean } {
  if (!urlStr) return { format: "unknown", isLegacy: false };
  if (/^data:image\/([a-z0-9+.-]+)/i.test(urlStr)) {
    const m = urlStr.match(/^data:image\/([a-z0-9+.-]+)/i);
    const rawFmt = (m?.[1] ?? "data").toLowerCase();
    const fmt = rawFmt === "svg+xml" ? "svg" : rawFmt === "jpg" ? "jpeg" : rawFmt;
    return {
      format: fmt,
      isLegacy: fmt === "png" || fmt === "jpeg" || fmt === "gif" || fmt === "bmp",
    };
  }
  try {
    const parsed = new URL(urlStr, "https://placeholder.local");
    const pathname = parsed.pathname.toLowerCase();
    const sp = parsed.searchParams;

    // 1. Explicit format conversion query parameters (Imgix, Contentful, Shopify, Astro, Fastly, etc.)
    const fmtParam = (sp.get("format") || sp.get("fm") || sp.get("f") || "").trim().toLowerCase();
    if (fmtParam === "avif" || fmtParam === "webp" || fmtParam === "jxl") {
      return { format: fmtParam, isLegacy: false };
    }
    if (fmtParam === "auto") {
      return { format: "auto", isLegacy: false };
    }
    const autoParam = (sp.get("auto") || "").trim().toLowerCase();
    if (/\bformat\b/.test(autoParam) || autoParam === "webp" || autoParam === "avif") {
      return { format: "auto", isLegacy: false };
    }

    // 2. Modern Image Optimization CDNs (Next.js /_next/image, Vercel, Netlify, Nuxt IPX)
    if (
      pathname === "/_next/image" ||
      pathname.startsWith("/_next/image/") ||
      pathname === "/_vercel/image" ||
      pathname.startsWith("/_ipx/") ||
      pathname === "/.netlify/images"
    ) {
      return { format: "cdn-auto", isLegacy: false };
    }

    // 3. Cloudflare Image Resizing (/cdn-cgi/image/<options>/<origin-path>)
    const cfIdx = pathname.indexOf("/cdn-cgi/image/");
    if (cfIdx >= 0) {
      const rest = pathname.slice(cfIdx + "/cdn-cgi/image/".length);
      const opts = rest.split("/")[0] ?? "";
      if (/(?:^|,)f(?:ormat)?=avif(?:,|$)/.test(opts)) return { format: "avif", isLegacy: false };
      if (/(?:^|,)f(?:ormat)?=webp(?:,|$)/.test(opts)) return { format: "webp", isLegacy: false };
      if (/(?:^|,)f(?:ormat)?=png(?:,|$)/.test(opts)) return { format: "png", isLegacy: true };
      if (/(?:^|,)f(?:ormat)?=jpe?g(?:,|$)/.test(opts)) return { format: "jpeg", isLegacy: true };
      if (/(?:^|,)f(?:ormat)?=gif(?:,|$)/.test(opts)) return { format: "gif", isLegacy: true };
      if (/(?:^|,)f(?:ormat)?=auto(?:,|$)/.test(opts)) return { format: "cdn-auto", isLegacy: false };
    }

    // 4. Cloudinary path transforms (f_auto, f_webp, f_avif)
    if (/(?:\/|,)f_avif(?:\/|,|$)/.test(pathname)) return { format: "avif", isLegacy: false };
    if (/(?:\/|,)f_webp(?:\/|,|$)/.test(pathname)) return { format: "webp", isLegacy: false };
    if (/(?:\/|,)f_auto(?:\/|,|$)/.test(pathname)) return { format: "cdn-auto", isLegacy: false };

    // 5. Standard pathname extensions
    if (pathname.endsWith(".avif")) return { format: "avif", isLegacy: false };
    if (pathname.endsWith(".webp")) return { format: "webp", isLegacy: false };
    if (pathname.endsWith(".jxl")) return { format: "jxl", isLegacy: false };
    if (pathname.endsWith(".svg")) return { format: "svg", isLegacy: false };
    if (pathname.endsWith(".png")) return { format: "png", isLegacy: true };
    if (pathname.endsWith(".jpg") || pathname.endsWith(".jpeg")) return { format: "jpeg", isLegacy: true };
    if (pathname.endsWith(".gif")) return { format: "gif", isLegacy: true };
    if (pathname.endsWith(".bmp")) return { format: "bmp", isLegacy: true };
  } catch {
    // Ignore
  }
  return { format: "auto", isLegacy: false };
}

export function detectImageFormat(
  urlStr: string,
  imgEl?: Element | null
): { format: string; isLegacy: boolean } {
  const parent = imgEl?.parentElement;
  if (parent && parent.tagName?.toUpperCase() === "PICTURE") {
    const sources =
      typeof parent.querySelectorAll === "function"
        ? Array.from(parent.querySelectorAll("source"))
        : Array.from(parent.children ?? []).filter((c) => c.tagName?.toUpperCase() === "SOURCE");
    for (const srcEl of sources) {
      const typeAttr = (srcEl.getAttribute?.("type") ?? "").trim().toLowerCase();
      if (typeAttr.includes("image/avif")) return { format: "avif", isLegacy: false };
      if (typeAttr.includes("image/jxl")) return { format: "jxl", isLegacy: false };
      if (typeAttr.includes("image/webp")) return { format: "webp", isLegacy: false };
      if (typeAttr.includes("image/svg")) return { format: "svg", isLegacy: false };

      const srcsetAttr = (srcEl.getAttribute?.("srcset") ?? "").trim();
      if (srcsetAttr) {
        const firstToken = (srcsetAttr.split(/\s+/)[0] ?? "").replace(/,+$/, "");
        const firstCandidate = firstToken.split(/,(?=https?:\/\/|\/)/)[0] ?? "";
        if (firstCandidate) {
          const candidateFmt = detectImageUrlFormat(firstCandidate);
          if (!candidateFmt.isLegacy && candidateFmt.format !== "unknown") {
            return candidateFmt;
          }
        }
      }
    }
  }
  return detectImageUrlFormat(urlStr);
}

export function extractDomSeoSnapshot(
  doc: Document,
  pageUrl: string,
  cwv: CwvMetrics
): DomSeoSnapshot {
  let origin = "";
  try {
    origin = new URL(pageUrl).origin;
  } catch {
    origin = "";
  }

  const allDomTitleNodes =
    typeof doc.querySelectorAll === "function" ? Array.from(doc.querySelectorAll("title")) : [];
  const htmlTitleEls = getHtmlTitleElements(doc);
  const firstHtmlTitleText = (
    htmlTitleEls.find((el) => (el.textContent ?? "").trim().length > 0)?.textContent ??
    htmlTitleEls[0]?.textContent ??
    ""
  )
    .replace(/\s+/g, " ")
    .trim();

  const title = (
    htmlTitleEls.length > 0
      ? firstHtmlTitleText || doc.title || ""
      : allDomTitleNodes.length > 0
        ? "" // Exclude <svg><title> when <head> has zero HTML <title> elements
        : doc.title || ""
  )
    .replace(/\s+/g, " ")
    .trim();
  const titleCount =
    htmlTitleEls.length > 0 ? htmlTitleEls.length : allDomTitleNodes.length === 0 && title ? 1 : 0;
  const titleLength = Array.from(title).length;
  const titlePixelWidth = measureSerpPixelWidth(title, "title");

  const descNodes =
    typeof doc.querySelectorAll === "function"
      ? Array.from(doc.querySelectorAll('meta[name="description" i]'))
      : [];
  const metaDescriptionCount = descNodes.length;
  const firstNamedDesc =
    descNodes.map((el) => (el.getAttribute("content") ?? "").trim()).find(Boolean) ?? "";
  const metaDescription =
    firstNamedDesc ||
    getMetaContent(doc, 'meta[name="description" i]') ||
    getMetaContent(doc, 'meta[property="description" i]');
  const metaDescriptionLength = Array.from(metaDescription).length;
  const metaDescriptionPixelWidth = measureSerpPixelWidth(metaDescription, "description");

  const canonicalNodes = Array.from(doc.querySelectorAll('link[rel~="canonical" i], link[rel="canonical" i]'));
  const rawCanonical = (canonicalNodes[0]?.getAttribute("href") ?? "").trim();
  let canonical = rawCanonical;
  if (rawCanonical) {
    try {
      canonical = new URL(rawCanonical, pageUrl).href;
    } catch {
      canonical = rawCanonical;
    }
  }

  const metaRobots =
    collectAllMetaContent(doc, 'meta[name="robots" i]') ||
    getMetaContent(doc, 'meta[name="robots" i]');
  const metaGooglebot =
    collectAllMetaContent(doc, 'meta[name="googlebot" i]') ||
    getMetaContent(doc, 'meta[name="googlebot" i]');

  const rawMetaRefresh = getMetaContent(doc, 'meta[http-equiv="refresh" i]');
  let metaRefresh: MetaRefreshInfo | null = null;
  if (rawMetaRefresh) {
    const parsedRefresh = parseMetaRefreshContent(rawMetaRefresh, pageUrl);
    if (parsedRefresh) {
      metaRefresh = {
        raw: rawMetaRefresh,
        delaySec: parsedRefresh.delaySec,
        targetUrl: parsedRefresh.targetUrl,
      };
    }
  }

  const viewport = getMetaContent(doc, 'meta[name="viewport" i]');
  const charset =
    doc.querySelector("meta[charset]")?.getAttribute("charset")?.trim() ||
    doc.characterSet ||
    "UTF-8";
  const lang = (doc.documentElement?.getAttribute("lang") ?? "").trim();

  // Hreflang tags
  const hreflangs: HreflangItem[] = [];
  for (const linkEl of Array.from(
    doc.querySelectorAll('link[rel~="alternate" i][hreflang], link[rel="alternate" i][hreflang]')
  )) {
    const code = (linkEl.getAttribute("hreflang") ?? "").trim();
    const rawHref = (linkEl.getAttribute("href") ?? "").trim();
    let resolvedHref = rawHref;
    try {
      resolvedHref = rawHref ? new URL(rawHref, pageUrl).href : "";
    } catch {
      resolvedHref = rawHref;
    }
    hreflangs.push({
      hreflang: code,
      href: resolvedHref,
      validCode: isValidHreflangCode(code),
      isXDefault: code.toLowerCase() === "x-default",
      source: "html",
    });
  }

  // Headings H1-H6 with skipped-level detection
  const headings: HeadingItem[] = [];
  const headingCounts: Record<string, number> = { h1: 0, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0 };
  let prevLevel = 0;

  for (const hEl of Array.from(doc.querySelectorAll("h1, h2, h3, h4, h5, h6"))) {
    const levelNum = Number(hEl.tagName.slice(1)) as 1 | 2 | 3 | 4 | 5 | 6;
    const key = `h${levelNum}`;
    headingCounts[key] = (headingCounts[key] ?? 0) + 1;

    const text = (hEl.textContent ?? "").replace(/\s+/g, " ").trim();
    const hidden = isElementVisuallyHidden(hEl);
    let skippedFrom: number | undefined;

    if (prevLevel === 0 && levelNum > 1) {
      skippedFrom = 0;
    } else if (prevLevel > 0 && levelNum > prevLevel + 1) {
      skippedFrom = prevLevel;
    }
    prevLevel = levelNum;

    headings.push({
      level: levelNum,
      text,
      hidden,
      selector: buildUniqueSelector(hEl),
      skippedFrom,
    });
  }

  // Links analysis
  const allAnchors = Array.from(doc.querySelectorAll("a"));
  const links: LinkItem[] = [];
  const linkCounts = {
    total: allAnchors.length,
    internal: 0,
    external: 0,
    nofollow: 0,
    sponsored: 0,
    ugc: 0,
    emptyAnchor: 0,
    jsPseudo: 0,
  };

  const maxDetailedLinks = 1200;
  allAnchors.forEach((aEl, index) => {
    const rawHref = (aEl.getAttribute("href") ?? "").trim();
    const isJsPseudo =
      !rawHref ||
      rawHref === "#" ||
      /^javascript:/i.test(rawHref) ||
      /^void\(0\)/i.test(rawHref);

    let resolvedUrl = "";
    let isInternal = false;
    let isExternal = false;

    if (!isJsPseudo) {
      try {
        const parsed = new URL(rawHref, pageUrl);
        resolvedUrl = parsed.href;
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          if (parsed.origin === origin) {
            isInternal = true;
          } else {
            isExternal = true;
          }
        }
      } catch {
        resolvedUrl = rawHref;
      }
    }

    const relAttr = (aEl.getAttribute("rel") ?? "").toLowerCase();
    const relTokens = relAttr.split(/\s+/).filter(Boolean);
    const isNofollow = relTokens.includes("nofollow");
    const isSponsored = relTokens.includes("sponsored");
    const isUgc = relTokens.includes("ugc");

    const anchorText = (aEl.textContent ?? "").replace(/\s+/g, " ").trim();
    const ariaLabel = (aEl.getAttribute("aria-label") ?? aEl.getAttribute("title") ?? "").trim();
    const imgAlt = (aEl.querySelector("img[alt]")?.getAttribute("alt") ?? "").trim();
    const isEmptyAnchor = !anchorText && !ariaLabel && !imgAlt;

    if (isJsPseudo) linkCounts.jsPseudo++;
    if (isInternal) linkCounts.internal++;
    if (isExternal) linkCounts.external++;
    if (isNofollow) linkCounts.nofollow++;
    if (isSponsored) linkCounts.sponsored++;
    if (isUgc) linkCounts.ugc++;
    if (isEmptyAnchor) linkCounts.emptyAnchor++;

    if (index < maxDetailedLinks) {
      links.push({
        href: rawHref,
        resolvedUrl,
        anchorText,
        ariaLabel,
        imgAlt,
        rel: relTokens,
        isInternal,
        isExternal,
        isNofollow,
        isSponsored,
        isUgc,
        isEmptyAnchor,
        isJsPseudo,
        selector: buildUniqueSelector(aEl),
      });
    }
  });

  // Images & LCP Media analysis
  const allImgs = Array.from(doc.querySelectorAll("img"));
  const images: ImageItem[] = [];
  const imageCounts = {
    total: allImgs.length,
    missingAlt: 0,
    decorative: 0,
    oversized: 0,
    lazyAboveFold: 0,
    legacyFormat: 0,
  };

  const vpHeight = doc.defaultView?.innerHeight ?? 800;
  const vpWidth = doc.defaultView?.innerWidth ?? 1280;

  for (const img of allImgs.slice(0, 600)) {
    const rawSrc = (img.currentSrc || img.getAttribute("src") || "").trim();
    let resolvedUrl = rawSrc;
    try {
      resolvedUrl = rawSrc ? new URL(rawSrc, pageUrl).href : "";
    } catch {
      resolvedUrl = rawSrc;
    }

    const altAttr = img.getAttribute("alt");
    const isMissingAlt = altAttr === null;
    const isDecorative = altAttr === "";

    const rect = typeof img.getBoundingClientRect === "function"
      ? img.getBoundingClientRect()
      : { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };

    const renderedWidth = Math.round(rect.width);
    const renderedHeight = Math.round(rect.height);
    const naturalWidth = img.naturalWidth || 0;
    const naturalHeight = img.naturalHeight || 0;

    const isOversized =
      renderedWidth > 40 &&
      naturalWidth > renderedWidth * 2 &&
      naturalWidth - renderedWidth > 320;

    const loading = (img.getAttribute("loading") ?? "").trim().toLowerCase() || "eager";
    const fetchPriority = (img.getAttribute("fetchpriority") ?? "").trim().toLowerCase() || "auto";

    const inInitialViewport =
      renderedWidth >= 48 &&
      renderedHeight >= 48 &&
      rect.top < vpHeight &&
      rect.bottom > 0 &&
      rect.left < vpWidth &&
      rect.right > 0;

    const selector = buildUniqueSelector(img);
    const isLcpCandidate =
      (Boolean(cwv.lcpSelector) && selector === cwv.lcpSelector) ||
      (inInitialViewport && renderedWidth * renderedHeight >= 45000);

    const lazyAboveFoldWarning = inInitialViewport && loading === "lazy";
    const missingHighPriorityWarning = isLcpCandidate && fetchPriority !== "high";
    const fmt = detectImageFormat(resolvedUrl, img);

    if (isMissingAlt) imageCounts.missingAlt++;
    if (isDecorative) imageCounts.decorative++;
    if (isOversized) imageCounts.oversized++;
    if (lazyAboveFoldWarning) imageCounts.lazyAboveFold++;
    if (fmt.isLegacy) imageCounts.legacyFormat++;

    images.push({
      src: rawSrc,
      resolvedUrl,
      alt: altAttr,
      isMissingAlt,
      isDecorative,
      naturalWidth,
      naturalHeight,
      renderedWidth,
      renderedHeight,
      isOversized,
      loading,
      fetchPriority,
      inInitialViewport,
      isLcpCandidate,
      lazyAboveFoldWarning,
      missingHighPriorityWarning,
      isLegacyFormat: fmt.isLegacy,
      format: fmt.format,
      selector,
    });
  }

  // Social Open Graph & X / Twitter Card tags
  const social: SocialTags = { og: {}, twitter: {} };
  for (const meta of Array.from(doc.querySelectorAll("meta"))) {
    const prop = (meta.getAttribute("property") ?? "").trim().toLowerCase();
    const name = (meta.getAttribute("name") ?? "").trim().toLowerCase();
    const content = (meta.getAttribute("content") ?? "").trim();
    if (!content) continue;

    if (prop.startsWith("og:")) {
      social.og[prop] = content;
    } else if (name.startsWith("og:")) {
      social.og[name] = content;
    }

    if (name.startsWith("twitter:")) {
      social.twitter[name] = content;
    } else if (prop.startsWith("twitter:")) {
      social.twitter[prop] = content;
    }
  }

  // JSON-LD raw blocks
  const jsonLdBlocks: string[] = [];
  for (const script of Array.from(doc.querySelectorAll('script[type="application/ld+json" i]'))) {
    const txt = script.textContent ?? "";
    jsonLdBlocks.push(txt);
  }

  const visibleWordCount = extractBodyVisibleWordCount(doc);

  return {
    url: pageUrl,
    origin,
    capturedAt: Date.now(),
    title,
    titleCount,
    titleLength,
    titlePixelWidth,
    metaDescription,
    metaDescriptionCount,
    metaDescriptionLength,
    metaDescriptionPixelWidth,
    canonical,
    canonicalCount: canonicalNodes.length,
    metaRobots,
    metaGooglebot,
    metaRefresh,
    viewport,
    charset,
    lang,
    hreflangs,
    headings,
    headingCounts,
    links,
    linkCounts,
    images,
    imageCounts,
    social,
    jsonLdBlocks,
    visibleWordCount,
    cwv: structuredClone(cwv),
  };
}
