/**
 * `/llms.txt` & `/llms-full.txt` specification validator with strict SPA HTML Soft-404 rejection.
 */
import type { LlmsValidationResult } from "../shared/types.js";

const HTML_SHELL_PATTERN =
  /^\s*(?:<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|<meta[\s>]|<script[\s>])/i;

export function validateLlmsDocument(params: {
  kind: "llms.txt" | "llms-full.txt";
  fetchedUrl: string;
  httpStatus: number;
  contentType: string;
  body: string;
}): LlmsValidationResult {
  const { kind, fetchedUrl, httpStatus, contentType, body } = params;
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
    reasonEn: `Valid Markdown (${markdownLinkCount} links, ${sectionCount} sections, ${byteSize} B)`,
    reasonZh: `合规 Markdown（收录 ${markdownLinkCount} 条链接，${sectionCount} 个章节，${byteSize} 字节）`,
  };
}
