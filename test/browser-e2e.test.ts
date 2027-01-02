/**
 * Real Headless Chromium CDP End-to-End Verification (`test/browser-e2e.test.ts`).
 * - Locates local Chrome / Edge binary (skips gracefully ONLY if no Chromium binary exists on CI)
 * - Launches `--headless=new --remote-debugging-port=0` with temporary profile in `E:\agent\Temp\serphop-e2e\`
 * - Connects via Node 22 built-in `WebSocket` (CDP) against a local Node `http` fixture server
 * - Injects real built `dist-chromium/content-probe.js` into live Blink DOM and verifies:
 *     * `SERPHOP_EXTRACT_DOM` (multi-tag robots, `<svg><title>` exclusion, duplicate title/desc, `<picture>` + `/_next/image`, real Canvas 2D pixel width)
 *     * `SERPHOP_RUN_SSR_DIFF` (real Blink `DOMParser` 9-signal SSR vs CSR semantic diff)
 *     * `SERPHOP_HIGHLIGHT_ELEMENT` (real Blink DOM banner & element outline)
 * - Loads real `dist-chromium/popup.html` + `app.js` + `styles.css` in Blink with zero runtime exceptions,
 *   verifying Zero-Reload Live Header Fallback, SERP Visual Preview Desktop/Mobile toggle,
 *   3-state Theme Toggle (`Auto` / `Light` / `Dark`), and modal `<dialog>` scroll containment
 * - Unconditionally deletes `E:\agent\Temp\serphop-e2e` in `finally`!
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  fetchSiteGeoResources,
  probeLiveUrlHeaders,
} from "../src/background/geo-fetcher.js";
import type { DomSeoSnapshot, SsrDiffResult } from "../src/shared/types.js";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = fs.existsSync(path.join(testDir, "..", "package.json"))
  ? path.resolve(testDir, "..")
  : path.resolve(testDir, "..", "..");

const distChromiumDir = path.join(rootDir, "dist-chromium");

const TEMP_E2E_ROOT =
  process.platform === "win32" && fs.existsSync("E:\\agent")
    ? "E:\\agent\\Temp\\serphop-e2e"
    : path.join(os.tmpdir(), "serphop-e2e");

function findLocalChromiumBinary(): string | null {
  const candidates = [
    process.env.CHROME_BIN,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".html":
      return "text/html; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".js":
      return "text/javascript; charset=utf-8";
    case ".json":
      return "application/json; charset=utf-8";
    case ".png":
      return "image/png";
    case ".svg":
      return "image/svg+xml";
    default:
      return "application/octet-stream";
  }
}

// Minimal 1x1 transparent PNG for fixture images
const TINY_PNG_BUF = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);

class CdpSession {
  private readonly ws: WebSocket;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (val: unknown) => void; reject: (err: Error) => void }
  >();
  private readonly listeners = new Map<string, Array<(params: Record<string, unknown>) => void>>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (ev) => {
      const raw = typeof ev.data === "string" ? ev.data : String(ev.data);
      const msg = JSON.parse(raw) as {
        id?: number;
        method?: string;
        params?: Record<string, unknown>;
        result?: unknown;
        error?: { message?: string };
      };
      if (typeof msg.id === "number") {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) {
            entry.reject(new Error(msg.error.message ?? JSON.stringify(msg.error)));
          } else {
            entry.resolve(msg.result);
          }
        }
      } else if (msg.method) {
        const handlers = this.listeners.get(msg.method) ?? [];
        for (const fn of handlers) {
          fn(msg.params ?? {});
        }
      }
    });
  }

  public static async connect(wsUrl: string, timeoutMs = 8000): Promise<CdpSession> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`CDP WebSocket connection timeout: ${wsUrl}`));
      }, timeoutMs);
      ws.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
      ws.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          reject(new Error(`CDP WebSocket error connecting to ${wsUrl}`));
        },
        { once: true }
      );
    });
    return new CdpSession(ws);
  }

  public on(method: string, handler: (params: Record<string, unknown>) => void): void {
    const list = this.listeners.get(method) ?? [];
    list.push(handler);
    this.listeners.set(method, list);
  }

  public async send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 10000
  ): Promise<T> {
    const id = this.nextId++;
    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command timed out (${method})`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val as T);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  public async evalValue<T = unknown>(expression: string): Promise<T> {
    const res = await this.send<{
      result?: { value?: T; description?: string };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      const detail =
        res.exceptionDetails.exception?.description ??
        res.exceptionDetails.text ??
        "Runtime.evaluate exception";
      throw new Error(detail);
    }
    return res.result?.value as T;
  }

  public close(): void {
    try {
      this.ws.close();
    } catch {
      // Ignore
    }
  }
}

async function waitForCondition(
  predicate: () => Promise<boolean>,
  timeoutMs = 8000,
  intervalMs = 60
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for browser condition`);
}

async function launchHeadlessChrome(
  chromeBin: string,
  profileDir: string
): Promise<{ proc: ChildProcess; browserWsUrl: string; port: number }> {
  fs.mkdirSync(profileDir, { recursive: true });

  const proc = spawn(
    chromeBin,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "--no-proxy-server",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-sync",
      "--mute-audio",
      "about:blank",
    ],
    {
      stdio: ["ignore", "pipe", "pipe"],
    }
  );

  const browserWsUrl = await new Promise<string>((resolve, reject) => {
    let stderrAcc = "";
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for Chrome DevTools WS URL. stderr=${stderrAcc}`));
    }, 12000);

    const onChunk = (chunk: Buffer) => {
      stderrAcc += chunk.toString("utf8");
      const match = stderrAcc.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s\r\n]+)/);
      if (match?.[1]) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    };

    proc.stderr?.on("data", onChunk);
    proc.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited prematurely with code ${code}. stderr=${stderrAcc}`));
    });
  });

  const parsed = new URL(browserWsUrl);
  return { proc, browserWsUrl, port: Number(parsed.port) };
}

describe("Real Headless Chrome CDP End-to-End Browser Verification", () => {
  it("executes dist-chromium/content-probe.js (DOM extract, Blink DOMParser SSR diff, highlight) and popup.html UI in live Blink", async (t) => {
    const chromeBin = findLocalChromiumBinary();
    if (!chromeBin) {
      t.skip("No local Chrome/Edge binary detected on this machine");
      return;
    }

    assert.ok(
      fs.existsSync(path.join(distChromiumDir, "content-probe.js")),
      "dist-chromium/content-probe.js must exist prior to running E2E"
    );

    const profileDir = path.join(TEMP_E2E_ROOT, "chrome-profile");
    let server: http.Server | null = null;
    let chromeProc: ChildProcess | null = null;
    let browserCdp: CdpSession | null = null;
    let pageCdp: CdpSession | null = null;

    try {
      fs.rmSync(profileDir, { recursive: true, force: true });
      fs.mkdirSync(profileDir, { recursive: true });

      let baseUrl = "";
      server = http.createServer((req, res) => {
        const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
        const pathname = parsedUrl.pathname;

        // 1. Serve real unpacked dist-chromium/* assets under /__ext__/
        if (pathname.startsWith("/__ext__/")) {
          const rel = pathname.slice("/__ext__/".length);
          const resolvedPath = path.resolve(distChromiumDir, rel);
          if (
            !resolvedPath.startsWith(distChromiumDir) ||
            !fs.existsSync(resolvedPath) ||
            fs.statSync(resolvedPath).isDirectory()
          ) {
            res.writeHead(404);
            res.end("Not Found");
            return;
          }
          res.writeHead(200, {
            "Content-Type": getMimeType(resolvedPath),
            "Cache-Control": "no-store",
          });
          res.end(fs.readFileSync(resolvedPath));
          return;
        }

        // 2. Fixture route: /svg-only-title (<head> has NO <title>, body has <svg><title>)
        if (pathname === "/svg-only-title") {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"></head>
<body>
  <svg viewBox="0 0 24 24"><title>SvgOnlyIconTitle</title><circle cx="12" cy="12" r="10"/></svg>
  <h1>Heading Without Document Title</h1>
</body>
</html>`);
          return;
        }

        // 3. Fixture route: /hydrate.js (client hydration mutation script on audited site)
        if (pathname === "/hydrate.js") {
          res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
          res.end(`
            document.title = "Enterprise Technical SEO Audit, Redirect Path Tracer & 2026 GEO Readiness Inspector | SerpHop";
            const dupTitle = document.createElement("title");
            dupTitle.textContent = "Duplicate Secondary Template Title";
            document.head.appendChild(dupTitle);

            const desc1 = document.createElement("meta");
            desc1.setAttribute("name", "description");
            desc1.setAttribute("content", "First hydrated meta description for enterprise technical SEO and live Core Web Vitals.");
            document.head.appendChild(desc1);

            const desc2 = document.createElement("meta");
            desc2.setAttribute("name", "description");
            desc2.setAttribute("content", "Duplicate second meta description injected by widget.");
            document.head.appendChild(desc2);

            const robots2 = document.createElement("meta");
            robots2.setAttribute("name", "robots");
            robots2.setAttribute("content", "noindex");
            document.head.appendChild(robots2);

            const canon = document.createElement("link");
            canon.setAttribute("rel", "canonical");
            canon.setAttribute("href", location.origin + "/seo-audit-page");
            document.head.appendChild(canon);

            const app = document.getElementById("app");
            if (app) {
              const h1 = document.createElement("h1");
              h1.textContent = "Enterprise Technical SEO Platform";
              const h3 = document.createElement("h3");
              h3.textContent = "Skipped Level H3 Architecture";
              const p = document.createElement("p");
              p.textContent = "${"Hydrated semantic copy explaining redirect chains, server-side rendering, structured entities, and AI search citation readiness. ".repeat(5)}";
              const a = document.createElement("a");
              a.href = "/docs/getting-started";
              a.textContent = "Read Documentation";
              app.replaceChildren(h1, h3, p, a);
            }
            window.__HYDRATION_READY__ = true;
          `);
          return;
        }

        // 4. Fixture route: /seo-audit-page (Raw SSR shell + headers + client hydration)
        if (pathname === "/seo-audit-page") {
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "X-Robots-Tag": "noarchive",
            "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
            "Cache-Control": "no-store",
            Link: `<${baseUrl}/seo-audit-page>; rel="canonical", <${baseUrl}/seo-audit-page>; rel="alternate"; hreflang="en"`,
          });
          if (req.method === "HEAD") {
            res.end();
            return;
          }
          res.end(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Loading...</title>
  <meta name="robots" content="index, follow">
  <meta name="robots" content="max-image-preview:large">
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": "${baseUrl}/#org",
        "name": "SerpHop E2E Fixture",
        "url": "${baseUrl}/",
        "logo": "${baseUrl}/logo.png",
        "sameAs": ["https://github.com/showhoo"]
      }
    ]
  }
  </script>
</head>
<body>
  <svg viewBox="0 0 16 16"><title>InlineSvgLogo</title><rect width="16" height="16"/></svg>
  <main id="app"><p>Loading shell</p></main>
  <picture>
    <source type="image/avif" srcset="/hero.avif">
    <img id="hero-pic" src="/hero-fallback.png" alt="Hero Architecture Diagram" width="480" height="260">
  </picture>
  <img id="nextjs-img" src="/_next/image?url=%2Fcard.png&amp;w=640&amp;q=75" alt="NextJS Optimized Card" width="320" height="180">
  <img id="legacy-img" src="/legacy-banner.png" width="160" height="90">
  <script src="/hydrate.js"></script>
</body>
</html>`);
          return;
        }

        // 5. GEO endpoints (/robots.txt, /llms.txt, /llms-full.txt, /sitemap.xml) & image stubs
        if (pathname === "/robots.txt") {
          res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
          res.end(`User-agent: *\nAllow: /\nSitemap: ${baseUrl}/sitemap.xml\n`);
          return;
        }
        if (pathname === "/llms.txt") {
          res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8" });
          res.end(`# SerpHop Fixture\n\n> Live E2E test target.\n\n## Guides\n- [Docs](${baseUrl}/docs)\n`);
          return;
        }
        if (pathname === "/llms-full.txt") {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Not Found");
          return;
        }
        if (pathname === "/sitemap.xml") {
          res.writeHead(200, { "Content-Type": "application/xml; charset=utf-8" });
          res.end(
            `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${baseUrl}/seo-audit-page</loc></url></urlset>`
          );
          return;
        }
        if (
          pathname.endsWith(".png") ||
          pathname.endsWith(".avif") ||
          pathname === "/_next/image"
        ) {
          res.writeHead(200, { "Content-Type": "image/png" });
          res.end(TINY_PNG_BUF);
          return;
        }

        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("OK");
      });

      await new Promise<void>((resolve) => {
        server!.listen(0, "127.0.0.1", () => resolve());
      });
      const srvAddr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${srvAddr.port}`;

      const launched = await launchHeadlessChrome(chromeBin, profileDir);
      chromeProc = launched.proc;
      browserCdp = await CdpSession.connect(launched.browserWsUrl);

      // Poll /json/list briefly for initial about:blank page target (newer Chromium registers it slightly after DevTools WS opens)
      let pageTarget:
        | { type: string; url?: string; webSocketDebuggerUrl?: string }
        | undefined;
      for (let attempt = 0; attempt < 50; attempt++) {
        try {
          const targetsRes = await fetch(`http://127.0.0.1:${launched.port}/json/list`);
          const targets = (await targetsRes.json()) as Array<{
            type: string;
            url?: string;
            webSocketDebuggerUrl?: string;
          }>;
          pageTarget =
            targets.find(
              (item) =>
                item.type === "page" && item.url === "about:blank" && item.webSocketDebuggerUrl
            ) ?? targets.find((item) => item.type === "page" && item.webSocketDebuggerUrl);
          if (pageTarget?.webSocketDebuggerUrl) break;
        } catch {
          // Retry until target registers
        }
        await new Promise((r) => setTimeout(r, 80));
      }
      assert.ok(pageTarget?.webSocketDebuggerUrl, "Expected a debuggable page target in headless Chrome");

      pageCdp = await CdpSession.connect(pageTarget.webSocketDebuggerUrl);
      await pageCdp.send("Page.enable");
      await pageCdp.send("Runtime.enable");

      const runtimeExceptions: string[] = [];
      pageCdp.on("Runtime.exceptionThrown", (params) => {
        const details = params.exceptionDetails as
          | { text?: string; exception?: { description?: string } }
          | undefined;
        runtimeExceptions.push(
          details?.exception?.description ?? details?.text ?? JSON.stringify(params)
        );
      });

      const contentProbeCode = fs.readFileSync(
        path.join(distChromiumDir, "content-probe.js"),
        "utf8"
      );

      const installProbeHarnessJs = `
        (() => {
          const listeners = [];
          const bgSent = [];
          window.__PROBE_BG_SENT__ = bgSent;
          window.chrome = {
            runtime: {
              sendMessage(msg) {
                bgSent.push(msg);
                return Promise.resolve({ ok: true });
              },
              onMessage: {
                addListener(fn) {
                  listeners.push(fn);
                }
              }
            }
          };
          window.__DISPATCH_TO_PROBE__ = (msg) => new Promise((resolve) => {
            for (const fn of listeners) {
              fn(msg, {}, (resp) => resolve(resp));
            }
          });
        })();
      `;

      // =========================================================================
      // STEP 1: Verify <svg><title> exclusion in real Blink when <head> has no <title>
      // =========================================================================
      await pageCdp.send("Page.navigate", { url: `${baseUrl}/svg-only-title` });
      await waitForCondition(
        async () => (await pageCdp!.evalValue<string>("document.readyState")) === "complete"
      );
      await pageCdp.evalValue(installProbeHarnessJs);
      await pageCdp.evalValue(contentProbeCode);

      const svgOnlyRes = await pageCdp.evalValue<{ ok: boolean; snapshot: DomSeoSnapshot }>(
        `window.__DISPATCH_TO_PROBE__({ type: "SERPHOP_EXTRACT_DOM" })`
      );
      assert.equal(svgOnlyRes.ok, true);
      assert.equal(
        svgOnlyRes.snapshot.title,
        "",
        "Real Blink DOM extractor must NOT grab <svg><title> when <head> has no <title>"
      );
      assert.equal(svgOnlyRes.snapshot.titleCount, 0);

      // =========================================================================
      // STEP 2: Verify real Blink SERPHOP_EXTRACT_DOM + SERPHOP_RUN_SSR_DIFF + SERPHOP_HIGHLIGHT_ELEMENT
      // =========================================================================
      await pageCdp.send("Page.navigate", { url: `${baseUrl}/seo-audit-page` });
      await waitForCondition(async () =>
        Boolean(
          await pageCdp!.evalValue<boolean>(
            "document.readyState === 'complete' && window.__HYDRATION_READY__ === true"
          )
        )
      );
      await pageCdp.evalValue(installProbeHarnessJs);
      await pageCdp.evalValue(contentProbeCode);

      const extractRes = await pageCdp.evalValue<{ ok: boolean; snapshot: DomSeoSnapshot }>(
        `window.__DISPATCH_TO_PROBE__({ type: "SERPHOP_EXTRACT_DOM" })`
      );
      assert.equal(extractRes.ok, true);
      const liveSnapshot = extractRes.snapshot;

      // Multi-tag robots, SVG title exclusion + duplicate title/description counts, Canvas 2D pixel width
      assert.equal(liveSnapshot.titleCount, 2);
      assert.equal(liveSnapshot.metaDescriptionCount, 2);
      assert.equal(liveSnapshot.metaRobots, "index, follow, max-image-preview:large, noindex");
      assert.ok(liveSnapshot.titlePixelWidth > 540, "Real Blink Canvas 2D must measure pixel width");

      const bgMessages = await pageCdp.evalValue<Array<{ type: string; htmlNoindex?: boolean }>>(
        `window.__PROBE_BG_SENT__`
      );
      const indexMsg = bgMessages.find((m) => m.type === "SERPHOP_HTML_INDEXABILITY");
      assert.ok(indexMsg);
      assert.equal(
        indexMsg.htmlNoindex,
        true,
        "content-probe must detect 'noindex' in 3rd <meta name='robots'> tag"
      );

      // Modern image format checks (<picture><source type="image/avif"> & /_next/image vs legacy PNG)
      const heroImg = liveSnapshot.images.find((i) => i.src.includes("hero"));
      const nextImg = liveSnapshot.images.find((i) => i.src.includes("/_next/image"));
      const legacyImg = liveSnapshot.images.find((i) => i.src.includes("legacy-banner.png"));
      assert.ok(heroImg && !heroImg.isLegacyFormat, "<picture> AVIF source must not be marked legacy");
      assert.ok(
        nextImg && nextImg.format === "cdn-auto" && !nextImg.isLegacyFormat,
        "Next.js /_next/image must be recognized as modern CDN format"
      );
      assert.ok(
        legacyImg && legacyImg.isLegacyFormat && legacyImg.isMissingAlt,
        "Unoptimized PNG without alt must be flagged"
      );

      // Real Blink DOMParser SSR vs CSR Semantic Diff
      const ssrDiffRes = await pageCdp.evalValue<{ ok: boolean; ssrDiff: SsrDiffResult }>(
        `window.__DISPATCH_TO_PROBE__({ type: "SERPHOP_RUN_SSR_DIFF", mode: "same-origin" })`
      );
      assert.equal(ssrDiffRes.ok, true);
      const liveSsrDiff = ssrDiffRes.ssrDiff;
      assert.equal(liveSsrDiff.items.length, 9);
      assert.ok(liveSsrDiff.csrReliancePct >= 75);
      const diffById = Object.fromEntries(liveSsrDiff.items.map((item) => [item.id, item]));
      assert.equal(diffById.title?.verdict, "CSR_ONLY");
      assert.equal(diffById.canonical?.verdict, "CSR_ONLY");
      assert.equal(
        diffById.metaRobots?.verdict,
        "CRITICAL",
        "Blink DOMParser SSR diff must detect CSR-injected noindex across multiple meta tags"
      );

      // Real Blink Element Highlighter
      const highlightRes = await pageCdp.evalValue<{ ok: boolean; found: boolean }>(
        `window.__DISPATCH_TO_PROBE__({ type: "SERPHOP_HIGHLIGHT_ELEMENT", selector: "#legacy-img", label: "Missing Alt" })`
      );
      assert.equal(highlightRes.ok, true);
      assert.equal(highlightRes.found, true);
      const bannerPresent = await pageCdp.evalValue<boolean>(
        `Boolean(document.querySelector('[data-serphop-highlight-banner="true"]'))`
      );
      assert.equal(bannerPresent, true);
      assert.deepEqual(runtimeExceptions, [], "Zero runtime exceptions allowed in content-probe.js");

      // =========================================================================
      // STEP 3: Load real dist-chromium/popup.html + app.js + styles.css in live Blink
      // =========================================================================
      const liveProbedSession = await probeLiveUrlHeaders(`${baseUrl}/seo-audit-page`, 77);
      assert.ok(liveProbedSession?.isLiveProbed);
      const geoBundle = await fetchSiteGeoResources(`${baseUrl}/seo-audit-page`);

      const popupMockInitScript = `
        (() => {
          const store = {};
          const runtimeCalls = [];
          let reloadCount = 0;
          window.__E2E_STORE__ = store;
          window.__E2E_RUNTIME_CALLS__ = runtimeCalls;
          window.__E2E_GET_RELOAD_COUNT__ = () => reloadCount;

          Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: {
              writeText(txt) {
                window.__LAST_CLIPBOARD__ = txt;
                return Promise.resolve();
              }
            }
          });

          const mockSnapshot = ${JSON.stringify(liveSnapshot)};
          const mockSsrDiff = ${JSON.stringify(liveSsrDiff)};
          const mockLiveSession = ${JSON.stringify(liveProbedSession)};
          const mockGeoBundle = ${JSON.stringify(geoBundle)};

          window.chrome = {
            i18n: {
              getUILanguage() { return "en-US"; }
            },
            windows: {
              WINDOW_ID_NONE: -1,
              getCurrent() { return Promise.resolve({ id: 1 }); },
              onFocusChanged: { addListener() {} }
            },
            sidePanel: {
              open() { return Promise.resolve(); }
            },
            storage: {
              local: {
                get(keys) {
                  if (!keys) return Promise.resolve({ ...store });
                  if (typeof keys === "string") return Promise.resolve({ [keys]: store[keys] });
                  if (Array.isArray(keys)) {
                    const out = {};
                    for (const k of keys) out[k] = store[k];
                    return Promise.resolve(out);
                  }
                  return Promise.resolve({ ...keys, ...store });
                },
                set(items) {
                  Object.assign(store, items);
                  return Promise.resolve();
                },
                remove(keys) {
                  const arr = Array.isArray(keys) ? keys : [keys];
                  for (const k of arr) delete store[k];
                  return Promise.resolve();
                }
              }
            },
            tabs: {
              query() {
                return Promise.resolve([{ id: 77, windowId: 1, url: ${JSON.stringify(`${baseUrl}/seo-audit-page`)} }]);
              },
              reload(tabId) {
                if (tabId === 77) reloadCount++;
                return Promise.resolve();
              },
              sendMessage(_tabId, msg) {
                if (msg?.type === "SERPHOP_EXTRACT_DOM") {
                  return Promise.resolve({ ok: true, snapshot: mockSnapshot });
                }
                if (msg?.type === "SERPHOP_RUN_SSR_DIFF") {
                  return Promise.resolve({ ok: true, ssrDiff: mockSsrDiff });
                }
                if (msg?.type === "SERPHOP_HIGHLIGHT_ELEMENT") {
                  return Promise.resolve({ ok: true, found: true });
                }
                return Promise.resolve({ ok: false });
              },
              onActivated: { addListener() {} },
              onUpdated: { addListener() {} }
            },
            runtime: {
              onMessage: { addListener() {} },
              sendMessage(msg, cb) {
                runtimeCalls.push(msg?.type);
                let resp = { ok: false };
                if (msg?.type === "SERPHOP_GET_TAB_SESSION") {
                  // Simulate pre-opened / session-restored tab with no prior session!
                  resp = { ok: true, session: null };
                } else if (msg?.type === "SERPHOP_PROBE_LIVE_HEADERS") {
                  resp = { ok: true, session: mockLiveSession };
                } else if (msg?.type === "SERPHOP_FETCH_GEO_RESOURCES") {
                  resp = { ok: true, bundle: mockGeoBundle };
                }
                if (typeof cb === "function") cb(resp);
                return Promise.resolve(resp);
              }
            }
          };
        })();
      `;

      await pageCdp.send("Page.addScriptToEvaluateOnNewDocument", {
        source: popupMockInitScript,
      });
      await pageCdp.send("Page.navigate", { url: `${baseUrl}/__ext__/popup.html` });

      // Wait for full async audit (including SERPHOP_PROBE_LIVE_HEADERS & GEO) to render in popup.html
      await waitForCondition(async () =>
        Boolean(
          await pageCdp!.evalValue<boolean>(`
            Boolean(
              document.getElementById("header-score-pill") &&
              !document.getElementById("header-score-pill").hidden &&
              Array.isArray(window.__E2E_RUNTIME_CALLS__) &&
              window.__E2E_RUNTIME_CALLS__.includes("SERPHOP_PROBE_LIVE_HEADERS") &&
              document.getElementById("btn-reload-trace-hops")
            )
          `)
        )
      );

      assert.deepEqual(runtimeExceptions, [], "Zero runtime exceptions allowed in popup.html / app.js");

      // 3a. Verify Live Header Fallback banner, Reload button, and Duplicate Title/Desc diagnostics
      const popupVerify = await pageCdp.evalValue<{
        hopsText: string;
        overviewText: string;
        reloadCountAfterClick: number;
        serpMobileActive: boolean;
        serpDesktopTitleLen: number;
        serpMobileTitleLen: number;
      }>(`
        (async () => {
          const desktopTitle = document.querySelector(".serp-title-link")?.textContent ?? "";
          document.getElementById("btn-serp-mobile")?.click();
          const mobileTitle = document.querySelector(".serp-title-link")?.textContent ?? "";
          const serpMobileActive = Boolean(document.querySelector(".serp-preview-mobile"));

          document.getElementById("btn-reload-trace-hops")?.click();
          await new Promise((r) => setTimeout(r, 20));

          return {
            hopsText: document.getElementById("panel-hops")?.textContent ?? "",
            overviewText: document.getElementById("panel-overview")?.textContent ?? "",
            reloadCountAfterClick: window.__E2E_GET_RELOAD_COUNT__(),
            serpMobileActive,
            serpDesktopTitleLen: desktopTitle.length,
            serpMobileTitleLen: mobileTitle.length,
          };
        })()
      `);

      assert.ok(
        popupVerify.hopsText.includes("Tab loaded prior to session tracking — showing live-probed final headers"),
        "Hops tab must display live-probed headers notice for pre-opened tab"
      );
      assert.ok(
        popupVerify.hopsText.includes("Strict-Transport-Security") ||
          popupVerify.hopsText.includes("strict-transport-security"),
        "Live-probed response headers must be rendered without reloading the tab"
      );
      assert.equal(popupVerify.reloadCountAfterClick, 1, "1-click Reload button must call tabs.reload");
      assert.ok(popupVerify.overviewText.includes("Duplicate <title> Tags Detected (2)"));
      assert.ok(popupVerify.overviewText.includes("Duplicate Meta Description Tags Detected (2)"));
      assert.ok(popupVerify.overviewText.includes("MULTI (2)"));
      assert.equal(popupVerify.serpMobileActive, true);
      assert.ok(
        popupVerify.serpMobileTitleLen > 0 &&
          popupVerify.serpMobileTitleLen <= popupVerify.serpDesktopTitleLen,
        "Mobile 540px SERP title budget must clamp tighter than or equal to Desktop 600px budget"
      );

      // 3b. Verify 3-State Theme Toggle (Auto -> Light -> Dark -> Auto), Dialog <h1> + overscroll-behavior, and aria-labels
      const a11yAndTheme = await pageCdp.evalValue<{
        ariaRescan: string | null;
        ariaLang: string | null;
        ariaThemeInitial: string | null;
        lightDataset: string | undefined;
        lightColorScheme: string;
        lightStored: string;
        darkDataset: string | undefined;
        darkColorScheme: string;
        darkStored: string;
        autoDataset: string | undefined;
        autoStored: string;
        dialogTitleTag: string;
        dialogOpen: boolean;
        dialogOverscroll: string;
        statusClick1: string;
        statusClick2: string;
      }>(`
        (async () => {
          const btnTheme = document.getElementById("btn-theme");
          const ariaRescan = document.getElementById("btn-rescan")?.getAttribute("aria-label") ?? null;
          const ariaLang = document.getElementById("btn-lang")?.getAttribute("aria-label") ?? null;
          const ariaThemeInitial = btnTheme?.getAttribute("aria-label") ?? null;

          // Consecutive Copy button clicks -> live-status must append "\\u00A0" on repeated message
          const copyBtn = document.querySelector('#panel-overview button[aria-label^="Copy "]');
          copyBtn?.click();
          await new Promise((r) => setTimeout(r, 25));
          const statusClick1 = document.getElementById("live-status")?.textContent ?? "";
          copyBtn?.click();
          await new Promise((r) => setTimeout(r, 25));
          const statusClick2 = document.getElementById("live-status")?.textContent ?? "";

          // Cycle 1: Auto -> Light
          btnTheme?.click();
          const lightDataset = document.documentElement.dataset.theme;
          const lightColorScheme = getComputedStyle(document.documentElement).colorScheme;
          const lightStored = window.__E2E_STORE__.serphop_ui_theme;

          // Cycle 2: Light -> Dark
          btnTheme?.click();
          const darkDataset = document.documentElement.dataset.theme;
          const darkColorScheme = getComputedStyle(document.documentElement).colorScheme;
          const darkStored = window.__E2E_STORE__.serphop_ui_theme;

          // Cycle 3: Dark -> Auto
          btnTheme?.click();
          const autoDataset = document.documentElement.dataset.theme;
          const autoStored = window.__E2E_STORE__.serphop_ui_theme;

          // Open modal export dialog
          document.getElementById("btn-open-export")?.click();
          const dlg = document.getElementById("export-dialog");
          const dialogTitleTag = document.getElementById("export-dialog-title")?.tagName ?? "";
          const dialogOpen = Boolean(dlg?.open && dlg?.matches(":modal"));
          const dialogOverscroll = dlg ? getComputedStyle(dlg).overscrollBehavior : "";
          dlg?.close();

          return {
            ariaRescan,
            ariaLang,
            ariaThemeInitial,
            lightDataset,
            lightColorScheme,
            lightStored,
            darkDataset,
            darkColorScheme,
            darkStored,
            autoDataset,
            autoStored,
            dialogTitleTag,
            dialogOpen,
            dialogOverscroll,
            statusClick1,
            statusClick2,
          };
        })()
      `);

      assert.equal(a11yAndTheme.ariaRescan, "Rescan active tab");
      assert.ok(a11yAndTheme.ariaLang && a11yAndTheme.ariaLang.includes("Switch Language"));
      assert.equal(a11yAndTheme.ariaThemeInitial, "Theme: Auto");

      assert.equal(a11yAndTheme.lightDataset, "light");
      assert.equal(a11yAndTheme.lightColorScheme, "light");
      assert.equal(a11yAndTheme.lightStored, "light");

      assert.equal(a11yAndTheme.darkDataset, "dark");
      assert.equal(a11yAndTheme.darkColorScheme, "dark");
      assert.equal(a11yAndTheme.darkStored, "dark");

      assert.equal(a11yAndTheme.autoDataset, undefined);
      assert.equal(a11yAndTheme.autoStored, "auto");

      assert.equal(a11yAndTheme.dialogTitleTag, "H1");
      assert.equal(a11yAndTheme.dialogOpen, true);
      assert.equal(a11yAndTheme.dialogOverscroll, "contain");
      assert.ok(a11yAndTheme.statusClick1.length > 0, "First copy click must announce toast");
      assert.equal(
        a11yAndTheme.statusClick2,
        `${a11yAndTheme.statusClick1}\u00A0`,
        "Consecutive identical status messages must append NBSP so screen readers re-announce"
      );

      // 3c. Verify Chrome Side Panel terminology & bilingual isot.si footer links (EN <-> zh-CN)
      const chromeLinksAudit = await pageCdp.evalValue<{
        enPinText: string;
        enHomeHref: string;
        enPrivacyHref: string;
        enPrivacyText: string;
        enRelOk: boolean;
        zhPinText: string;
        zhHomeHref: string;
        zhPrivacyHref: string;
        zhPrivacyText: string;
      }>(`
        (() => {
          const pin = document.getElementById("btn-pin-sidebar");
          const home = document.getElementById("footer-home-link");
          const privacy = document.getElementById("footer-privacy-link");
          const enPinText = pin?.textContent ?? "";
          const enHomeHref = home?.getAttribute("href") ?? "";
          const enPrivacyHref = privacy?.getAttribute("href") ?? "";
          const enPrivacyText = privacy?.textContent ?? "";
          const enRelOk =
            home?.getAttribute("target") === "_blank" &&
            home?.getAttribute("rel") === "noopener noreferrer" &&
            privacy?.getAttribute("target") === "_blank" &&
            privacy?.getAttribute("rel") === "noopener noreferrer";

          document.getElementById("btn-lang")?.click();
          const zhPinText = pin?.textContent ?? "";
          const zhHomeHref = home?.getAttribute("href") ?? "";
          const zhPrivacyHref = privacy?.getAttribute("href") ?? "";
          const zhPrivacyText = privacy?.textContent ?? "";

          document.getElementById("btn-lang")?.click();
          return {
            enPinText,
            enHomeHref,
            enPrivacyHref,
            enPrivacyText,
            enRelOk,
            zhPinText,
            zhHomeHref,
            zhPrivacyHref,
            zhPrivacyText,
          };
        })()
      `);
      assert.equal(chromeLinksAudit.enPinText, "Side Panel");
      assert.equal(chromeLinksAudit.enHomeHref, "https://isot.si/serphop/");
      assert.equal(chromeLinksAudit.enPrivacyHref, "https://isot.si/serphop/privacy/");
      assert.equal(chromeLinksAudit.enPrivacyText, "Privacy");
      assert.equal(chromeLinksAudit.enRelOk, true);
      assert.equal(chromeLinksAudit.zhPinText, "固定侧栏");
      assert.equal(chromeLinksAudit.zhHomeHref, "https://isot.si/zh/serphop/");
      assert.equal(chromeLinksAudit.zhPrivacyHref, "https://isot.si/zh/serphop/privacy/");
      assert.equal(chromeLinksAudit.zhPrivacyText, "隐私");

      assert.deepEqual(runtimeExceptions, [], "Zero runtime exceptions after UI interactions");
    } finally {
      if (pageCdp) {
        pageCdp.close();
      }
      if (browserCdp) {
        try {
          await browserCdp.send("Browser.close", {}, 2500);
        } catch {
          // Ignore if already closing
        }
        browserCdp.close();
      }
      if (chromeProc) {
        const proc = chromeProc;
        if (proc.exitCode === null) {
          await Promise.race([
            new Promise<void>((resolve) => proc.once("exit", () => resolve())),
            new Promise<void>((resolve) =>
              setTimeout(() => {
                try {
                  proc.kill();
                } catch {
                  // Ignore
                }
                resolve();
              }, 2500)
            ),
          ]);
          if (proc.exitCode === null) {
            await new Promise<void>((resolve) => proc.once("exit", () => resolve()));
          }
        }
      }
      if (server) {
        await new Promise<void>((resolve) => server!.close(() => resolve()));
      }
      fs.rmSync(TEMP_E2E_ROOT, {
        recursive: true,
        force: true,
        maxRetries: 15,
        retryDelay: 150,
      });
      assert.equal(
        fs.existsSync(TEMP_E2E_ROOT),
        false,
        `${TEMP_E2E_ROOT} must be unconditionally removed in finally`
      );
    }
  });
});
