/**
 * `/llms.txt`, `/llms-full.txt` & Primary `sitemap.xml` specification validators
 * with strict SPA HTML Soft-404 rejection.
 */
import type { LlmsValidationResult, SitemapValidationResult } from "../shared/types.js";

const HTML_SHELL_PATTERN =
  /^\s*(?:<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|<meta[\s>]|<script[\s>])/i;

export function validateLlmsDocument(params: {
  kind: "llms.txt" | "llms-full.txt";
  fetchedUrl: string;
  httpStatus: number;
  contentType: string;
  body: string;
  truncatedBytes?: boolean;
}): LlmsValidationResult {
  const { kind, fetchedUrl, httpStatus, contentType, body, truncatedBytes } = params;
  const normalizedCt = (contentType || "").toLowerCase();
  const cleanedBody = (body || "").replace(/^\uFEFF/, "");
  const byteSize = new TextEncoder().encode(cleanedBody).length;

  if (httpStatus === 404 || httpStatus === 410) {
    return {
      kind,
      fetchedUrl,
      httpStatus,
      contentType,
      status: "MISSING",
      h1Title: null,
      summaryQuote: null,
      sectionCount: 0,
      markdownLinkCount: 0,
      byteSize: 0,
      reasonEn: `/${kind} not published (HTTP ${httpStatus})`,
      reasonZh: `站点未发布 /${kind}（HTTP ${httpStatus}）`,
    };
  }

  if (httpStatus !== 200) {
    return {
      kind,
      fetchedUrl,
      httpStatus,
      contentType,
      status: "HTTP_ERROR",
      h1Title: null,
      summaryQuote: null,
      sectionCount: 0,
      markdownLinkCount: 0,
      byteSize,
      reasonEn: `Unexpected HTTP status ${httpStatus || "network error"}`,
      reasonZh: `请求异常，HTTP 状态码 ${httpStatus || "网络错误"}`,
    };
  }

  // Reject SPA HTML Soft-404 shells returning 200 OK with index.html
  if (
    normalizedCt.includes("text/html") ||
    normalizedCt.includes("application/xhtml+xml") ||
    HTML_SHELL_PATTERN.test(cleanedBody) ||
    (/<(?:div|main)\s+id=["'](?:app|root|__next)["']/i.test(cleanedBody) && !/^#\s+\S+/m.test(cleanedBody))
  ) {
    return {
      kind,
      fetchedUrl,
      httpStatus,
      contentType,
      status: "INVALID_SOFT_404",
      h1Title: null,
      summaryQuote: null,
      sectionCount: 0,
      markdownLinkCount: 0,
      byteSize,
      reasonEn: `SPA Soft-404 detected: HTTP 200 returned HTML shell instead of Markdown/plain text`,
      reasonZh: `检出 SPA 软 404 假阳性：HTTP 200 返回了 HTML 页面壳而非 Markdown 文本`,
    };
  }

  const trimmed = cleanedBody.trim();
  if (!trimmed) {
    return {
      kind,
      fetchedUrl,
      httpStatus,
      contentType,
      status: "INVALID_EMPTY",
      h1Title: null,
      summaryQuote: null,
      sectionCount: 0,
      markdownLinkCount: 0,
      byteSize,
      reasonEn: `/${kind} is empty (0 characters)`,
      reasonZh: `/${kind} 文件内容为空`,
    };
  }

  const lines = trimmed.split(/\r?\n/);
  const firstNonEmpty = lines.find((l) => l.trim().length > 0)?.trim() ?? "";
  if (!firstNonEmpty.startsWith("# ")) {
    return {
      kind,
      fetchedUrl,
      httpStatus,
      contentType,
      status: "INVALID_FORMAT",
      h1Title: null,
      summaryQuote: null,
      sectionCount: 0,
      markdownLinkCount: 0,
      byteSize,
      reasonEn: `Missing required leading Markdown "# Title" heading per llmstxt.org spec`,
      reasonZh: `不符合 llmstxt.org 规范：首行缺少 "# 站点标题" 一级 Markdown 标题`,
    };
  }

  const h1Title = firstNonEmpty.slice(2).trim();
  let summaryQuote: string | null = null;
  let sectionCount = 0;

  for (const line of lines) {
    const tLine = line.trim();
    if (!summaryQuote && tLine.startsWith(">")) {
      summaryQuote = tLine.replace(/^>\s*/, "").trim();
    }
    if (/^##\s+\S+/.test(tLine)) {
      sectionCount++;
    }
  }

  const mdLinks = trimmed.match(/\[[^\]]+\]\((?:https?:\/\/|\/)[^)\s]+\)/g);
  const markdownLinkCount = mdLinks ? mdLinks.length : 0;

  const capSuffixEn = truncatedBytes ? ", 2MB stream cap" : "";
  const capSuffixZh = truncatedBytes ? "，已按 2MB 流式上限截断" : "";

  return {
    kind,
    fetchedUrl,
    httpStatus,
    contentType,
    status: "VALID",
    h1Title,
    summaryQuote,
    sectionCount,
    markdownLinkCount,
    byteSize,
    reasonEn: `Valid Markdown (${markdownLinkCount} links, ${sectionCount} sections, ${byteSize} B${capSuffixEn})`,
    reasonZh: `合规 Markdown（收录 ${markdownLinkCount} 条链接，${sectionCount} 个章节，${byteSize} 字节${capSuffixZh}）`,
  };
}

/**
 * Validates XML Sitemap (`<urlset>` or `<sitemapindex>`) while rejecting SPA HTML Soft-404 pages.
 */
export function validateSitemapDocument(params: {
  fetchedUrl: string;
  source: "robots.txt" | "default";
  httpStatus: number;
  contentType: string;
  body: string;
  truncatedBytes?: boolean;
}): SitemapValidationResult {
  const { fetchedUrl, source, httpStatus, contentType, body, truncatedBytes } = params;
  const normalizedCt = (contentType || "").toLowerCase();
  const cleanedBody = (body || "").replace(/^\uFEFF/, "");
  const byteSize = new TextEncoder().encode(cleanedBody).length;
  const srcNoteEn = source === "robots.txt" ? "declared in robots.txt" : "default /sitemap.xml";
  const srcNoteZh = source === "robots.txt" ? "robots.txt 声明" : "默认 /sitemap.xml";

  if (httpStatus === 404 || httpStatus === 410) {
    return {
      fetchedUrl,
      source,
      httpStatus,
      contentType,
      status: "MISSING",
      urlCount: 0,
      childSitemapCount: 0,
      byteSize: 0,
      truncatedBytes,
      reasonEn: `Sitemap not found (HTTP ${httpStatus}, ${srcNoteEn})`,
      reasonZh: `未找到 Sitemap 站点地图（HTTP ${httpStatus}，${srcNoteZh}）`,
    };
  }

  if (httpStatus !== 200) {
    return {
      fetchedUrl,
      source,
      httpStatus,
      contentType,
      status: "HTTP_ERROR",
      urlCount: 0,
      childSitemapCount: 0,
      byteSize,
      truncatedBytes,
      reasonEn: `Sitemap probe failed with HTTP ${httpStatus || "network error"} (${srcNoteEn})`,
      reasonZh: `Sitemap 请求异常，HTTP 状态码 ${httpStatus || "网络错误"}（${srcNoteZh}）`,
    };
  }

  if (
    normalizedCt.includes("text/html") ||
    normalizedCt.includes("application/xhtml+xml") ||
    HTML_SHELL_PATTERN.test(cleanedBody)
  ) {
    return {
      fetchedUrl,
      source,
      httpStatus,
      contentType,
      status: "INVALID_SOFT_404",
      urlCount: 0,
      childSitemapCount: 0,
      byteSize,
      truncatedBytes,
      reasonEn: `SPA Soft-404 detected: HTTP 200 returned HTML shell instead of XML Sitemap`,
      reasonZh: `检出 SPA 软 404 假阳性：HTTP 200 返回了 HTML 网页壳而非 XML Sitemap`,
    };
  }

  // Strip XML prolog, processing instructions (e.g. xml-stylesheet), and XML comments to inspect root element
  const xmlStripped = cleanedBody
    .replace(/^\s*(?:<\?[\s\S]*?\?>\s*|<!--[\s\S]*?-->\s*)*/g, "")
    .trimStart();

  const capNoteEn = truncatedBytes ? "+ (2MB stream sample)" : "";
  const capNoteZh = truncatedBytes ? "+（2MB 流式采样）" : "";

  if (/^<(?:[a-z0-9_-]+:)?urlset\b/i.test(xmlStripped)) {
    if (!truncatedBytes && !/<\/(?:[a-z0-9_-]+:)?urlset\s*>/i.test(cleanedBody)) {
      return {
        fetchedUrl,
        source,
        httpStatus,
        contentType,
        status: "INVALID_XML",
        urlCount: 0,
        childSitemapCount: 0,
        byteSize,
        truncatedBytes,
        reasonEn: `Malformed XML Sitemap: unclosed <urlset> root element`,
        reasonZh: `Sitemap XML 结构损坏：缺少闭合的 </urlset> 根节点`,
      };
    }
    const urlMatches = cleanedBody.match(/<(?:[a-z0-9_-]+:)?url(?:\s|>)/gi);
    const urlCount = urlMatches ? urlMatches.length : 0;
    return {
      fetchedUrl,
      source,
      httpStatus,
      contentType,
      status: "VALID_URLSET",
      urlCount,
      childSitemapCount: 0,
      byteSize,
      truncatedBytes,
      reasonEn: `Valid XML <urlset> (${urlCount}${capNoteEn} URLs, ${srcNoteEn})`,
      reasonZh: `合规 XML <urlset>（收录 ${urlCount}${capNoteZh} 条 URL，${srcNoteZh}）`,
    };
  }

  if (/^<(?:[a-z0-9_-]+:)?sitemapindex\b/i.test(xmlStripped)) {
    if (!truncatedBytes && !/<\/(?:[a-z0-9_-]+:)?sitemapindex\s*>/i.test(cleanedBody)) {
      return {
        fetchedUrl,
        source,
        httpStatus,
        contentType,
        status: "INVALID_XML",
        urlCount: 0,
        childSitemapCount: 0,
        byteSize,
        truncatedBytes,
        reasonEn: `Malformed XML Sitemap Index: unclosed <sitemapindex> root element`,
        reasonZh: `Sitemap 索引结构损坏：缺少闭合的 </sitemapindex> 根节点`,
      };
    }
    const smMatches = cleanedBody.match(/<(?:[a-z0-9_-]+:)?sitemap(?:\s|>)/gi);
    const childSitemapCount = smMatches ? smMatches.length : 0;
    return {
      fetchedUrl,
      source,
      httpStatus,
      contentType,
      status: "VALID_INDEX",
      urlCount: 0,
      childSitemapCount,
      byteSize,
      truncatedBytes,
      reasonEn: `Valid XML <sitemapindex> (${childSitemapCount}${capNoteEn} child sitemaps, ${srcNoteEn})`,
      reasonZh: `合规 XML <sitemapindex> 索引（包含 ${childSitemapCount}${capNoteZh} 个子站点地图，${srcNoteZh}）`,
    };
  }

  return {
    fetchedUrl,
    source,
    httpStatus,
    contentType,
    status: "INVALID_XML",
    urlCount: 0,
    childSitemapCount: 0,
    byteSize,
    truncatedBytes,
    reasonEn: `Invalid Sitemap format: expected XML <urlset> or <sitemapindex> root tag`,
    reasonZh: `非标准 Sitemap 格式：根节点缺少 XML <urlset> 或 <sitemapindex>`,
  };
}
