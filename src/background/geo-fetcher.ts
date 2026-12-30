/**
 * Zero-Telemetry Target-Site Resource Fetcher for 2026 GEO Audits, Primary Sitemap XML Probes,
 * Clean Crawler SSR Diff, and User-Triggered Broken Link Probes.
 * Uses streaming chunk accumulation capped at 2 MB so large endpoints can never spike SW/Event Page memory.
 * NEVER contacts any external analytics, telemetry, or third-party endpoints.
 */
import { parseRobotsTxt } from "../analyzers/robots-parser.js";
import { isHttpUrl } from "../shared/browser-api.js";
import { MAX_FETCH_BODY_BYTES } from "../shared/constants.js";
import type { GeoResourceBundle, RawFetchedResource } from "../shared/types.js";

/**
 * Reads a fetch Response body via streaming chunks up to `maxBytes` (default 2 MB).
 * If exceeded, cancels the underlying stream immediately and returns `truncatedBytes: true`.
 */
export async function readResponseTextWithCap(
  res: Response,
  maxBytes = MAX_FETCH_BODY_BYTES
): Promise<{ body: string; byteLength: number; truncatedBytes: boolean }> {
  const stream = res.body;
  if (stream && typeof stream.getReader === "function") {
    const reader = stream.getReader();
    const decoder = new TextDecoder("utf-8");
    const textParts: string[] = [];
    let totalBytes = 0;
    let truncatedBytes = false;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        const remaining = maxBytes - totalBytes;
        if (value.byteLength > remaining) {
          if (remaining > 0) {
            const slice = value.subarray(0, remaining);
            textParts.push(decoder.decode(slice, { stream: true }));
            totalBytes += remaining;
          }
          truncatedBytes = true;
          await reader.cancel().catch(() => {});
          break;
        }

        textParts.push(decoder.decode(value, { stream: true }));
        totalBytes += value.byteLength;
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // Ignore
      }
    }

    textParts.push(decoder.decode());
    return {
      body: textParts.join(""),
      byteLength: totalBytes,
      truncatedBytes,
    };
  }

  // Fallback for mocked Response objects in unit tests without ReadableStream
  const rawText = await res.text();
  const encoded = new TextEncoder().encode(rawText);
  if (encoded.byteLength > maxBytes) {
    const sliced = encoded.subarray(0, maxBytes);
    return {
      body: new TextDecoder("utf-8").decode(sliced),
      byteLength: maxBytes,
      truncatedBytes: true,
    };
  }
  return {
    body: rawText,
    byteLength: encoded.byteLength,
    truncatedBytes: false,
  };
}

async function fetchTextResource(
  targetUrl: string,
  fetchImpl: typeof fetch,
  options?: { timeoutMs?: number; accept?: string; maxBytes?: number }
): Promise<RawFetchedResource> {
  const timeoutMs = options?.timeoutMs ?? 7000;
  const maxBytes = options?.maxBytes ?? MAX_FETCH_BODY_BYTES;
  const accept = options?.accept ?? "text/plain, text/markdown, text/*;q=0.9, */*;q=0.5";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(targetUrl, {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        Accept: accept,
      },
    });
    const contentType = res.headers.get("content-type") ?? "";
    const { body, byteLength, truncatedBytes } = await readResponseTextWithCap(res, maxBytes);
    return {
      fetchedUrl: res.url || targetUrl,
      status: res.status,
      contentType,
      body,
      byteLength,
      truncatedBytes: truncatedBytes || undefined,
    };
  } catch (err) {
    return {
      fetchedUrl: targetUrl,
      status: 0,
      contentType: "",
      body: "",
      byteLength: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

function resolvePrimarySitemapTarget(
  robotsTxt: RawFetchedResource,
  origin: string
): { url: string; source: "robots.txt" | "default" } {
  const isHtmlSoft404 =
    robotsTxt.contentType.toLowerCase().includes("text/html") ||
    /^\s*<!doctype\s+html/i.test(robotsTxt.body) ||
    /^\s*<html[\s>]/i.test(robotsTxt.body);

  if (robotsTxt.status === 200 && !isHtmlSoft404 && robotsTxt.body) {
    const parsed = parseRobotsTxt(robotsTxt.body);
    for (const rawSitemap of parsed.sitemaps) {
      try {
        const resolved = new URL(rawSitemap, origin);
        if (resolved.protocol === "http:" || resolved.protocol === "https:") {
          return { url: resolved.href, source: "robots.txt" };
        }
      } catch {
        // Ignore malformed Sitemap directive
      }
    }
  }

  return { url: `${origin}/sitemap.xml`, source: "default" };
}

export async function fetchSiteGeoResources(
  pageUrl: string,
  fetchImpl: typeof fetch = fetch,
  maxBytes = MAX_FETCH_BODY_BYTES
): Promise<GeoResourceBundle> {
  if (!isHttpUrl(pageUrl)) {
    throw new Error(`Invalid HTTP(S) URL for GEO audit: ${pageUrl}`);
  }
  const origin = new URL(pageUrl).origin;

  const robotsPromise = fetchTextResource(`${origin}/robots.txt`, fetchImpl, { maxBytes });
  const llmsPromise = fetchTextResource(`${origin}/llms.txt`, fetchImpl, { maxBytes });
  const llmsFullPromise = fetchTextResource(`${origin}/llms-full.txt`, fetchImpl, { maxBytes });

  const sitemapPromise = robotsPromise.then(async (robotsRes) => {
    const target = resolvePrimarySitemapTarget(robotsRes, origin);
    const sitemapXml = await fetchTextResource(target.url, fetchImpl, {
      maxBytes,
      accept: "application/xml, text/xml, text/plain;q=0.8, */*;q=0.5",
    });
    return { sitemapXml, sitemapSource: target.source };
  });

  const [robotsTxt, llmsTxt, llmsFullTxt, sitemapData] = await Promise.all([
    robotsPromise,
    llmsPromise,
    llmsFullPromise,
    sitemapPromise,
  ]);

  return {
    origin,
    robotsTxt,
    llmsTxt,
    llmsFullTxt,
    sitemapXml: sitemapData.sitemapXml,
    sitemapSource: sitemapData.sitemapSource,
  };
}

export async function fetchCleanCrawlerHtml(
  pageUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 8000,
  maxBytes = MAX_FETCH_BODY_BYTES
): Promise<{
  status: number;
  finalUrl: string;
  contentType: string;
  rawHtml: string;
  truncatedBytes?: boolean;
  error?: string;
}> {
  if (!isHttpUrl(pageUrl)) {
    return { status: 0, finalUrl: pageUrl, contentType: "", rawHtml: "", error: "Non-HTTP URL" };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(pageUrl, {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });
    const { body: rawHtml, truncatedBytes } = await readResponseTextWithCap(res, maxBytes);
    return {
      status: res.status,
      finalUrl: res.url || pageUrl,
      contentType: res.headers.get("content-type") ?? "",
      rawHtml,
      truncatedBytes: truncatedBytes || undefined,
    };
  } catch (err) {
    return {
      status: 0,
      finalUrl: pageUrl,
      contentType: "",
      rawHtml: "",
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkSingleLinkStatus(
  targetUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 6000
): Promise<{ status: number; ok: boolean; finalUrl: string; error?: string }> {
  if (!isHttpUrl(targetUrl)) {
    return { status: 0, ok: false, finalUrl: targetUrl, error: "Non-HTTP scheme" };
  }

  const runProbe = async (method: "HEAD" | "GET") => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(targetUrl, {
        method,
        credentials: "omit",
        cache: "no-store",
        redirect: "follow",
        signal: controller.signal,
      });
      if (method === "GET") {
        // Cancel streaming body immediately after reading headers
        void res.body?.cancel().catch(() => {});
      }
      return {
        status: res.status,
        ok: res.status >= 200 && res.status < 400,
        finalUrl: res.url || targetUrl,
      };
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    const headRes = await runProbe("HEAD");
    if (headRes.status === 405 || headRes.status === 501 || headRes.status === 403) {
      return await runProbe("GET");
    }
    return headRes;
  } catch (err) {
    try {
      return await runProbe("GET");
    } catch (fallbackErr) {
      return {
        status: 0,
        ok: false,
        finalUrl: targetUrl,
        error: fallbackErr instanceof Error ? fallbackErr.message : String(err),
      };
    }
  }
}
