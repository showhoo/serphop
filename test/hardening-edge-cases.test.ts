import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  auditHreflangCluster,
  extractHreflangsFromLinkHeader,
  getMergedHreflangs,
} from "../src/analyzers/header-conflicts.js";
import { exportMarkdownReport } from "../src/analyzers/report-exporter.js";
import {
  extractApplicableXRobotsDirectives,
  parsePageAiDirectives,
} from "../src/analyzers/robots-parser.js";
import { computeOverallHealthScore } from "../src/analyzers/scoring.js";
import { readResponseTextWithCap } from "../src/background/geo-fetcher.js";
import { parseMetaRefreshContent } from "../src/content/dom-extractor.js";
import { buildUniqueSelector } from "../src/content/element-highlighter.js";
import type { DomSeoSnapshot, TabHopSession } from "../src/shared/types.js";

function createSnapshot(overrides: Partial<DomSeoSnapshot> = {}): DomSeoSnapshot {
  return {
    url: "https://global.example.com/en/pricing",
    origin: "https://global.example.com",
    capturedAt: Date.now(),
    title: "Global Enterprise Pricing | Example",
    titleCount: 1,
    titleLength: 35,
    titlePixelWidth: 310,
    metaDescription: "Transparent global enterprise pricing with full technical SEO guarantees.",
    metaDescriptionCount: 1,
    metaDescriptionLength: 73,
    metaDescriptionPixelWidth: 460,
    canonical: "https://global.example.com/en/pricing",
    canonicalCount: 1,
    metaRobots: "index, follow",
    metaGooglebot: "",
    metaRefresh: null,
    viewport: "width=device-width, initial-scale=1",
    charset: "UTF-8",
    lang: "en",
    hreflangs: [],
    headings: [{ level: 1, text: "Enterprise Pricing", hidden: false, selector: "h1" }],
    headingCounts: { h1: 1, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0 },
    links: [],
    linkCounts: {
      total: 5,
      internal: 5,
      external: 0,
      nofollow: 0,
      sponsored: 0,
      ugc: 0,
      emptyAnchor: 0,
      jsPseudo: 0,
    },
    images: [],
    imageCounts: {
      total: 0,
      missingAlt: 0,
      decorative: 0,
      oversized: 0,
      lazyAboveFold: 0,
      legacyFormat: 0,
    },
    social: { og: {}, twitter: {} },
    jsonLdBlocks: [],
    visibleWordCount: 180,
    cwv: {
      ttfbMs: 90,
      lcpMs: 950,
      lcpSelector: "h1",
      clsScore: 0.0,
      clsSelector: null,
      inpMs: 32,
      inpSelector: null,
      collectedAt: Date.now(),
    },
    ...overrides,
  };
}

describe("Audit Hardening: Hreflang RFC 8288 + Cluster Defects, Delayed Meta Refresh, 2MB Stream Cap & Scoped X-Robots", () => {
  it("parses RFC 8288 HTTP Link hreflang alternates, merges with HTML <link>, and flags missing self-ref & conflicting codes", () => {
    const linkHeader = [
      '<https://global.example.com/en/pricing>; rel="canonical"',
      '</de/pricing>; rel="alternate"; hreflang="de-DE"',
      '<https://global.example.com/zh/pricing>; title="Chinese, Simplified"; rel="alternate"; hreflang="zh-CN"',
      '<https://global.example.com/>; rel="alternate"; hreflang="x-default"',
    ].join(", ");

    const httpHreflangs = extractHreflangsFromLinkHeader(
      linkHeader,
      "https://global.example.com/en/pricing"
    );
    assert.equal(httpHreflangs.length, 3);
    assert.equal(httpHreflangs[0]!.source, "http");
    assert.equal(httpHreflangs[0]!.hreflang, "de-DE");
    assert.equal(httpHreflangs[0]!.href, "https://global.example.com/de/pricing");
    assert.equal(httpHreflangs[2]!.isXDefault, true);

    const session: TabHopSession = {
      tabId: 1,
      initialUrl: "https://global.example.com/en/pricing",
      currentUrl: "https://global.example.com/en/pricing",
      truncated: false,
      totalLatencyMs: 35,
      updatedAt: Date.now(),
      spaNavCount: 1,
      hops: [
        {
          index: 0,
          requestId: "r1",
          kind: "final",
          url: "https://global.example.com/en/pricing",
          method: "GET",
          statusCode: 200,
          fromCache: false,
          isHstsUpgrade: false,
          startedAt: 10,
          endedAt: 45,
          latencyMs: 35,
          responseHeaders: [{ name: "Link", value: linkHeader }],
          importantHeaders: { link: linkHeader },
        },
        {
          index: 1,
          requestId: "spa-1",
          kind: "spa_pushstate",
          url: "https://global.example.com/en/pricing",
          targetUrl: "https://global.example.com/en/pricing?plan=pro",
          method: "SPA",
          statusCode: 0,
          fromCache: false,
          isHstsUpgrade: false,
          startedAt: 200,
          endedAt: 200,
          latencyMs: 0,
          responseHeaders: [],
          importantHeaders: {},
        },
      ],
    };

    // Case A: HTML declares conflicting zh-CN URL + invalid underscore code, and neither HTML nor HTTP declares self-referencing /en/pricing!
    const badSnapshot = createSnapshot({
      hreflangs: [
        {
          hreflang: "zh-CN",
          href: "https://global.example.com/cn-conflict/pricing",
          validCode: true,
          isXDefault: false,
          source: "html",
        },
        {
          hreflang: "en_US",
          href: "https://global.example.com/us/pricing",
          validCode: false,
          isXDefault: false,
          source: "html",
        },
      ],
    });

    const merged = getMergedHreflangs(session, badSnapshot);
    assert.equal(merged.length, 5, "HTTP Link hreflangs must be preserved even after SPA pushState");

    const cluster = auditHreflangCluster({
      hreflangs: merged,
      pageUrl: badSnapshot.url,
      canonicalUrl: badSnapshot.canonical,
    });
    assert.equal(cluster.hasSelfReference, false);
    assert.equal(cluster.conflictingCodes.length, 1);
    assert.equal(cluster.conflictingCodes[0]!.code, "zh-cn");
    assert.deepEqual(cluster.invalidCodes, ["en_US"]);

    const healthBad = computeOverallHealthScore({
      session,
      snapshot: badSnapshot,
      headerIssues: [],
      ssrDiff: null,
      geo: null,
    });
    const issueIds = healthBad.issues.map((i) => i.id);
    assert.ok(issueIds.includes("hreflang-missing-self-ref"));
    assert.ok(issueIds.includes("hreflang-conflicting-duplicates"));
    assert.ok(issueIds.includes("hreflang-invalid-code"));

    // Case B: Self-referencing entry present (even with a #hash fragment on pageUrl) -> zero hreflang errors
    const cleanSnapshot = createSnapshot({
      url: "https://global.example.com/en/pricing#faq",
      hreflangs: [
        {
          hreflang: "en",
          href: "https://global.example.com/en/pricing",
          validCode: true,
          isXDefault: false,
          source: "html",
        },
      ],
    });
    const cleanHealth = computeOverallHealthScore({
      session,
      snapshot: cleanSnapshot,
      headerIssues: [],
      ssrDiff: null,
      geo: null,
    });
    assert.equal(
      cleanHealth.issues.some((i) => i.id.startsWith("hreflang-")),
      false
    );
  });

  it("parses delayed and sneaky (>15s) <meta http-equiv='refresh'> tags and emits localized zh-CN Markdown reports", () => {
    const parsedSneaky = parseMetaRefreshContent(
      "25; url='https://promo.example.com/hijack'",
      "https://global.example.com/en/pricing"
    );
    assert.deepEqual(parsedSneaky, {
      delaySec: 25,
      targetUrl: "https://promo.example.com/hijack",
    });

    const sneakySnap = createSnapshot({
      metaRefresh: {
        raw: "25; url='https://promo.example.com/hijack'",
        delaySec: 25,
        targetUrl: "https://promo.example.com/hijack",
      },
    });
    const sneakyHealth = computeOverallHealthScore({
      session: null,
      snapshot: sneakySnap,
      headerIssues: [],
      ssrDiff: null,
      geo: null,
    });
    const mrIssue = sneakyHealth.issues.find((i) => i.id === "delayed-meta-refresh");
    assert.ok(mrIssue);
    assert.equal(mrIssue.severity, "critical");

    const shortDelaySnap = createSnapshot({
      metaRefresh: {
        raw: "5; url=/updated",
        delaySec: 5,
        targetUrl: "https://global.example.com/updated",
      },
    });
    const shortHealth = computeOverallHealthScore({
      session: null,
      snapshot: shortDelaySnap,
      headerIssues: [],
      ssrDiff: null,
      geo: null,
    });
    assert.equal(
      shortHealth.issues.find((i) => i.id === "delayed-meta-refresh")?.severity,
      "warning"
    );

    const reportZh = exportMarkdownReport(
      {
        generatedAt: "2026-12-30T15:00:00Z",
        version: "0.1.0",
        url: sneakySnap.url,
        health: sneakyHealth,
        session: null,
        headerIssues: [],
        snapshot: sneakySnap,
        ssrDiff: null,
        geo: null,
      },
      "zh-CN"
    );
    assert.ok(reportZh.includes("# SerpHop 搜跃 技术 SEO"));
    assert.ok(reportZh.includes("检出长延迟 Meta Refresh 隐蔽跳转"));
    assert.ok(reportZh.includes("| Meta Refresh |"));
  });

  it("caps ReadableStream responses strictly at 2 MB and cancels the underlying stream immediately", async () => {
    let streamCancelled = false;
    let chunksPulled = 0;
    const chunkSize = 512 * 1024; // 512 KB per chunk
    const maxCap = 2 * 1024 * 1024; // 2 MB

    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled++;
        if (chunksPulled > 10) {
          controller.close();
          return;
        }
        const buf = new Uint8Array(chunkSize);
        buf.fill(66); // 'B'
        controller.enqueue(buf);
      },
      cancel() {
        streamCancelled = true;
      },
    });

    const fakeRes = new Response(stream, {
      status: 200,
      headers: { "Content-Type": "text/markdown; charset=utf-8" },
    });

    const result = await readResponseTextWithCap(fakeRes, maxCap);
    assert.equal(result.byteLength, maxCap);
    assert.equal(result.body.length, maxCap);
    assert.equal(result.truncatedBytes, true);
    assert.equal(streamCancelled, true, "Underlying ReadableStream must be cancelled once 2MB cap is exceeded");
    assert.ok(chunksPulled <= 5, `Must stop reading after 5th chunk (pulled ${chunksPulled})`);
  });

  it("ignores non-web-search bot-scoped X-Robots-Tag directives (ia_archiver, adsbot-google) while honoring googlebot: noindex", () => {
    assert.equal(
      extractApplicableXRobotsDirectives("ia_archiver: noindex, adsbot-google: noindex"),
      ""
    );
    const nonBlocking = parsePageAiDirectives(
      "index, follow",
      "",
      "ia_archiver: noindex, googlebot-news: noindex"
    );
    assert.equal(nonBlocking.noindex, false);

    const googleBlocking = parsePageAiDirectives(
      "index, follow",
      "",
      "ia_archiver: noarchive, googlebot: noindex"
    );
    assert.equal(googleBlocking.noindex, true);
  });

  it("falls back to positional nth-of-type selector when ancestor IDs are non-unique in malformed HTML", () => {
    const duplicateCardB = {
      nodeType: 1,
      tagName: "IMG",
      id: "",
      parentElement: null as unknown,
      ownerDocument: {
        querySelectorAll(sel: string) {
          if (sel === "#dup-card") return [{}, {}]; // Non-unique ID!
          return [{}];
        },
      },
    };
    const parentB = {
      nodeType: 1,
      tagName: "DIV",
      id: "dup-card",
      children: [duplicateCardB],
      parentElement: null as unknown,
      ownerDocument: duplicateCardB.ownerDocument,
    };
    const parentA = {
      nodeType: 1,
      tagName: "DIV",
      id: "dup-card",
      children: [],
      parentElement: null as unknown,
      ownerDocument: duplicateCardB.ownerDocument,
    };
    const bodyEl = {
      nodeType: 1,
      tagName: "BODY",
      id: "",
      children: [parentA, parentB],
      parentElement: null,
      ownerDocument: duplicateCardB.ownerDocument,
    };
    parentA.parentElement = bodyEl;
    parentB.parentElement = bodyEl;
    duplicateCardB.parentElement = parentB;

    const selector = buildUniqueSelector(duplicateCardB as unknown as Element);
    assert.equal(selector, "body > div:nth-of-type(2) > img");
  });
});
