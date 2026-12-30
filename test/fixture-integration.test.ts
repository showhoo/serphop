import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { detectHeaderConflicts } from "../src/analyzers/header-conflicts.js";
import { validateLlmsDocument } from "../src/analyzers/llms-validator.js";
import {
  buildCurlSnippet,
  exportCsvRedirects,
  exportJsonReport,
  exportMarkdownReport,
} from "../src/analyzers/report-exporter.js";
import { evaluateRobotsForUrl } from "../src/analyzers/robots-parser.js";
import { auditJsonLdBlocks } from "../src/analyzers/schema-auditor.js";
import { computeGeoAuditScore, computeOverallHealthScore } from "../src/analyzers/scoring.js";
import {
  checkSingleLinkStatus,
  fetchCleanCrawlerHtml,
  fetchSiteGeoResources,
} from "../src/background/geo-fetcher.js";
import { HopTracer } from "../src/background/hop-tracer.js";
import { SessionStore } from "../src/background/session-store.js";
import { computeSsrCsrDiff } from "../src/content/ssr-differ.js";
import type { DomSeoSnapshot } from "../src/shared/types.js";

const TEMP_E2E_DIR = "E:\\agent\\Temp\\serphop-e2e";

describe("Local HTTP Fixture Server End-to-End Pipeline Integration", () => {
  let server: http.Server;
  let baseUrl = "";

  before(async () => {
    fs.mkdirSync(TEMP_E2E_DIR, { recursive: true });

    server = http.createServer((req, res) => {
      const reqUrl = req.url ?? "/";

      if (reqUrl === "/hop-chain") {
        res.writeHead(301, { Location: `${baseUrl}/hop-2` });
        res.end();
        return;
      }
      if (reqUrl === "/hop-2") {
        res.writeHead(302, {
          Location: `${baseUrl}/csr-trap`,
          "X-Robots-Tag": "noarchive",
        });
        res.end();
        return;
      }
      if (reqUrl === "/robots.txt") {
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(
          [
            "User-agent: *",
            "Allow: /",
            "",
            "User-agent: GPTBot",
            "Disallow: /",
            "",
            "User-agent: OAI-SearchBot",
            "Allow: /",
            `Sitemap: ${baseUrl}/sitemap.xml`,
          ].join("\n")
        );
        return;
      }
      if (reqUrl === "/llms.txt") {
        res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8" });
        res.end(
          `# Fixture Test Site\n\n> Local E2E target for SerpHop.\n\n## Docs\n- [Guide](${baseUrl}/guide.md)\n`
        );
        return;
      }
      if (reqUrl === "/llms-full.txt" || reqUrl === "/soft-404-llms") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end("<!DOCTYPE html><html><body><div id='app'>Not found SPA shell</div></body></html>");
        return;
      }
      if (reqUrl === "/csr-trap") {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          Link: `<${baseUrl}/canonical-header>; rel="canonical"`,
        });
        res.end(
          `<!DOCTYPE html><html><head><title>Loading...</title></head><body><div id="app"></div></body></html>`
        );
        return;
      }
      if (reqUrl === "/dead-link") {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("404 Dead Link");
        return;
      }

      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("OK");
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(TEMP_E2E_DIR, { recursive: true, force: true });
  });

  it("exercises redirect hop chain, geo-fetcher, soft-404 llms rejection, SSR vs CSR trap, link probe, and exporters", async () => {
    // 1. Follow /hop-chain (301 -> 302 -> 200 /csr-trap) and feed events into HopTracer
    const cleanHtmlRes = await fetchCleanCrawlerHtml(`${baseUrl}/hop-chain`);
    assert.equal(cleanHtmlRes.status, 200);
    assert.equal(cleanHtmlRes.finalUrl, `${baseUrl}/csr-trap`);
    assert.ok(cleanHtmlRes.rawHtml.includes("<title>Loading...</title>"));

    const store = new SessionStore();
    const tracer = new HopTracer(store);
    await tracer.handleBeforeRequest({
      requestId: "e2e-1",
      url: `${baseUrl}/hop-chain`,
      method: "GET",
      tabId: 1,
      frameId: 0,
      timeStamp: 100,
    });
    await tracer.handleBeforeRedirect({
      requestId: "e2e-1",
      url: `${baseUrl}/hop-chain`,
      redirectUrl: `${baseUrl}/hop-2`,
      statusCode: 301,
      tabId: 1,
      frameId: 0,
      fromCache: false,
      timeStamp: 112,
    });
    await tracer.handleBeforeRedirect({
      requestId: "e2e-1",
      url: `${baseUrl}/hop-2`,
      redirectUrl: `${baseUrl}/csr-trap`,
      statusCode: 302,
      tabId: 1,
      frameId: 0,
      fromCache: false,
      timeStamp: 125,
      responseHeaders: [{ name: "X-Robots-Tag", value: "noarchive" }],
    });
    await tracer.handleCompleted({
      requestId: "e2e-1",
      url: `${baseUrl}/csr-trap`,
      statusCode: 200,
      tabId: 1,
      frameId: 0,
      fromCache: false,
      timeStamp: 140,
      responseHeaders: [{ name: "Link", value: `<${baseUrl}/canonical-header>; rel="canonical"` }],
    });

    const session = await store.getTabSession(1);
    assert.ok(session);
    assert.equal(session.hops.length, 3);

    // 2. Fetch /robots.txt, /llms.txt, and /llms-full.txt (which returns an SPA HTML soft-404)
    const geoBundle = await fetchSiteGeoResources(`${baseUrl}/csr-trap`);
    assert.equal(geoBundle.robotsTxt.status, 200);
    assert.equal(geoBundle.llmsTxt.status, 200);
    assert.equal(geoBundle.llmsFullTxt.status, 200);

    const robotsEval = evaluateRobotsForUrl({
      pageUrl: `${baseUrl}/csr-trap`,
      robotsStatus: geoBundle.robotsTxt.status,
      robotsBody: geoBundle.robotsTxt.body,
      robotsContentType: geoBundle.robotsTxt.contentType,
    });
    assert.equal(
      robotsEval.retrievalBots.find((b) => b.token === "OAI-SearchBot")?.allowed,
      true
    );
    assert.equal(
      robotsEval.trainingBots.find((b) => b.token === "GPTBot")?.allowed,
      false
    );

    const llmsValid = validateLlmsDocument({
      kind: "llms.txt",
      fetchedUrl: geoBundle.llmsTxt.fetchedUrl,
      httpStatus: geoBundle.llmsTxt.status,
      contentType: geoBundle.llmsTxt.contentType,
      body: geoBundle.llmsTxt.body,
    });
    assert.equal(llmsValid.status, "VALID");

    const llmsSoft404 = validateLlmsDocument({
      kind: "llms-full.txt",
      fetchedUrl: geoBundle.llmsFullTxt.fetchedUrl,
      httpStatus: geoBundle.llmsFullTxt.status,
      contentType: geoBundle.llmsFullTxt.contentType,
      body: geoBundle.llmsFullTxt.body,
    });
    assert.equal(llmsSoft404.status, "INVALID_SOFT_404");

    // 3. Broken link checker probe against /dead-link and /
    const deadProbe = await checkSingleLinkStatus(`${baseUrl}/dead-link`);
    assert.equal(deadProbe.status, 404);
    assert.equal(deadProbe.ok, false);

    const aliveProbe = await checkSingleLinkStatus(`${baseUrl}/`);
    assert.equal(aliveProbe.status, 200);
    assert.equal(aliveProbe.ok, true);

    // 4. SSR vs CSR Diff + Full Report Export written to TEMP_E2E_DIR and verified
    const hydratedSnapshot: DomSeoSnapshot = {
      url: `${baseUrl}/csr-trap`,
      origin: baseUrl,
      capturedAt: Date.now(),
      title: "Hydrated App Title",
      titleLength: 18,
      titlePixelWidth: 165,
      metaDescription: "Hydrated description",
      metaDescriptionLength: 20,
      metaDescriptionPixelWidth: 130,
      canonical: `${baseUrl}/csr-trap`,
      canonicalCount: 1,
      metaRobots: "index, follow",
      metaGooglebot: "",
      viewport: "width=device-width",
      charset: "UTF-8",
      lang: "en",
      hreflangs: [],
      headings: [{ level: 1, text: "Hydrated H1", hidden: false, selector: "h1" }],
      headingCounts: { h1: 1 },
      links: [],
      linkCounts: { total: 4, internal: 4, external: 0, nofollow: 0, sponsored: 0, ugc: 0, emptyAnchor: 0, jsPseudo: 0 },
      images: [],
      imageCounts: { total: 0, missingAlt: 0, decorative: 0, oversized: 0, lazyAboveFold: 0, legacyFormat: 0 },
      social: { og: {}, twitter: {} },
      jsonLdBlocks: [JSON.stringify({ "@context": "https://schema.org", "@type": "WebSite", name: "Fixture", url: baseUrl })],
      visibleWordCount: 120,
      cwv: { ttfbMs: 14, lcpMs: 320, lcpSelector: "h1", clsScore: 0, clsSelector: null, inpMs: null, inpSelector: null, collectedAt: Date.now() },
    };

    const ssrDiff = computeSsrCsrDiff({
      rawHtml: cleanHtmlRes.rawHtml,
      httpStatus: 200,
      mode: "clean-crawler",
      csrSnapshot: hydratedSnapshot,
    });
    assert.equal(ssrDiff.csrReliancePct, 100);

    const headerIssues = detectHeaderConflicts(session, hydratedSnapshot);
    assert.ok(headerIssues.some((i) => i.id === "dual-canonical-mismatch"));

    const schema = auditJsonLdBlocks(hydratedSnapshot.jsonLdBlocks);
    const geo = computeGeoAuditScore({
      robots: robotsEval,
      llmsTxt: llmsValid,
      llmsFullTxt: llmsSoft404,
      schema,
      ssrDiff,
    });
    const health = computeOverallHealthScore({
      session,
      snapshot: hydratedSnapshot,
      headerIssues,
      ssrDiff,
      geo,
    });

    const bundle = {
      generatedAt: new Date().toISOString(),
      version: "0.1.0",
      url: hydratedSnapshot.url,
      health,
      session,
      headerIssues,
      snapshot: hydratedSnapshot,
      ssrDiff,
      geo,
    };

    const mdOut = path.join(TEMP_E2E_DIR, "report.md");
    const jsonOut = path.join(TEMP_E2E_DIR, "report.json");
    const csvOut = path.join(TEMP_E2E_DIR, "hops.csv");

    fs.writeFileSync(mdOut, exportMarkdownReport(bundle), "utf8");
    fs.writeFileSync(jsonOut, exportJsonReport(bundle), "utf8");
    fs.writeFileSync(csvOut, exportCsvRedirects(session.hops), "utf8");

    assert.ok(fs.readFileSync(mdOut, "utf8").includes("dual-canonical-mismatch") || fs.readFileSync(mdOut, "utf8").includes("Dual Canonical Mismatch"));
    assert.equal(JSON.parse(fs.readFileSync(jsonOut, "utf8")).session.hops.length, 3);
    assert.ok(buildCurlSnippet( `${baseUrl}/hop-chain`).startsWith("curl -IL"));
  });
});
