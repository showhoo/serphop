/**
 * Zero-Telemetry Target-Site Resource Fetcher for 2026 GEO Audits, Clean Crawler SSR Diff,
 * and User-Triggered Broken Link Probes.
 * NEVER contacts any external analytics, telemetry, or third-party endpoints.
 */
import { isHttpUrl } from "../shared/browser-api.js";
import type { GeoResourceBundle, RawFetchedResource } from "../shared/types.js";

async function fetchTextResource(
  targetUrl: string,
  fetchImpl: typeof fetch,
  timeoutMs = 7000
): Promise<RawFetchedResource> {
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
        Accept: "text/plain, text/markdown, text/*;q=0.9, */*;q=0.5",
      },
    });
    const contentType = res.headers.get("content-type") ?? "";
    const body = await res.text();
    const byteLength = new TextEncoder().encode(body).length;
    return {
      fetchedUrl: res.url || targetUrl,
      status: res.status,
      contentType,
      body,
      byteLength,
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

export async function fetchSiteGeoResources(
  pageUrl: string,
  fetchImpl: typeof fetch = fetch
): Promise<GeoResourceBundle> {
  if (!isHttpUrl(pageUrl)) {
    throw new Error(`Invalid HTTP(S) URL for GEO audit: ${pageUrl}`);
  }
  const origin = new URL(pageUrl).origin;

  const [robotsTxt, llmsTxt, llmsFullTxt] = await Promise.all([
    fetchTextResource(`${origin}/robots.txt`, fetchImpl),
    fetchTextResource(`${origin}/llms.txt`, fetchImpl),
    fetchTextResource(`${origin}/llms-full.txt`, fetchImpl),
  ]);

  return {
    origin,
    robotsTxt,
    llmsTxt,
    llmsFullTxt,
  };
}

export async function fetchCleanCrawlerHtml(
  pageUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 8000
): Promise<{ status: number; finalUrl: string; contentType: string; rawHtml: string; error?: string }> {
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
    const rawHtml = await res.text();
    return {
      status: res.status,
      finalUrl: res.url || pageUrl,
      contentType: res.headers.get("content-type") ?? "",
      rawHtml,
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
