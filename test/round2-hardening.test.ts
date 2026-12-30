import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectHeaderConflicts } from "../src/analyzers/header-conflicts.js";
import { evaluateRobotsForUrl } from "../src/analyzers/robots-parser.js";
import { computeOverallHealthScore } from "../src/analyzers/scoring.js";
import { probeLiveUrlHeaders } from "../src/background/geo-fetcher.js";
import {
  detectImageFormat,
  extractDomSeoSnapshot,
} from "../src/content/dom-extractor.js";
import {
  computeSsrCsrDiff,
  extractSsrSignalsFromRawHtml,
} from "../src/content/ssr-differ.js";
import {
  formatSerpBreadcrumb,
  measureSerpPixelWidth,
  truncateToSerpPixelBudget,
} from "../src/shared/serp-metrics.js";
import type { CwvMetrics } from "../src/shared/types.js";

const DEFAULT_CWV: CwvMetrics = {
  ttfbMs: 85,
  lcpMs: 920,
  lcpSelector: "h1",
  clsScore: 0,
  clsSelector: null,
  inpMs: 24,
  inpSelector: null,
  collectedAt: Date.now(),
};

interface MockElementSpec {
  tag: string;
  attrs?: Record<string, string>;
  text?: string;
  namespaceURI?: string;
  parent?: MockNode;
  children?: MockNode[];
  rect?: { top: number; bottom: number; left: number; right: number; width: number; height: number };
  naturalWidth?: number;
  naturalHeight?: number;
}

interface MockNode {
  nodeType: number;
  tagName: string;
  id: string;
  textContent: string;
  namespaceURI: string;
  parentElement: MockNode | null;
  children: MockNode[];
  firstChild: MockNode | null;
  nextSibling: MockNode | null;
  ownerDocument?: unknown;
  currentSrc?: string;
  naturalWidth?: number;
  naturalHeight?: number;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  closest(sel: string): MockNode | null;
  querySelector(sel: string): MockNode | null;
  querySelectorAll(sel: string): MockNode[];
  getBoundingClientRect(): {
    top: number;
    bottom: number;
    left: number;
    right: number;
    width: number;
    height: number;
  };
}

function makeMockElement(spec: MockElementSpec): MockNode {
  const attrMap = new Map<string, string>();
  for (const [k, v] of Object.entries(spec.attrs ?? {})) {
    attrMap.set(k.toLowerCase(), v);
  }
  const kids = spec.children ?? [];
  const node: MockNode = {
    nodeType: 1,
    tagName: spec.tag.toUpperCase(),
    id: attrMap.get("id") ?? "",
    textContent: spec.text ?? "",
    namespaceURI: spec.namespaceURI ?? "http://www.w3.org/1999/xhtml",
    parentElement: spec.parent ?? null,
    children: kids,
    firstChild: null,
    nextSibling: null,
    naturalWidth: spec.naturalWidth ?? 0,
    naturalHeight: spec.naturalHeight ?? 0,
    getAttribute(name: string) {
      return attrMap.get(name.toLowerCase()) ?? null;
    },
    hasAttribute(name: string) {
      return attrMap.has(name.toLowerCase());
    },
    closest(sel: string) {
      const target = sel.trim().toUpperCase();
      let cur: MockNode | null = node;
      while (cur) {
        if (cur.tagName === target) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelector(sel: string) {
      return node.querySelectorAll(sel)[0] ?? null;
    },
    querySelectorAll(sel: string) {
      const tagTarget = sel.trim().toUpperCase();
      return kids.filter((c) => c.tagName === tagTarget);
    },
    getBoundingClientRect() {
      return (
        spec.rect ?? { top: 40, bottom: 240, left: 20, right: 420, width: 400, height: 200 }
      );
    },
  };
  for (const child of kids) {
    child.parentElement = node;
  }
  return node;
}

function buildMockDocument(params: {
  docTitle?: string;
  titles?: MockNode[];
  metas?: MockNode[];
  canonicals?: MockNode[];
  headings?: MockNode[];
  imgs?: MockNode[];
}): Document {
  const titles = params.titles ?? [];
  const metas = params.metas ?? [];
  const canonicals = params.canonicals ?? [];
  const headings = params.headings ?? [];
  const imgs = params.imgs ?? [];

  function filterMetaSelector(sel: string): MockNode[] {
    if (/meta\[name="robots"/i.test(sel)) {
      return metas.filter((m) => (m.getAttribute("name") ?? "").toLowerCase() === "robots");
    }
    if (/meta\[name="googlebot"/i.test(sel)) {
      return metas.filter((m) => (m.getAttribute("name") ?? "").toLowerCase() === "googlebot");
    }
    if (/meta\[name="description"/i.test(sel)) {
      return metas.filter((m) => (m.getAttribute("name") ?? "").toLowerCase() === "description");
    }
    if (/meta\[property="description"/i.test(sel)) {
      return metas.filter(
        (m) => (m.getAttribute("property") ?? "").toLowerCase() === "description"
      );
    }
    if (/meta\[http-equiv="refresh"/i.test(sel)) {
      return metas.filter(
        (m) => (m.getAttribute("http-equiv") ?? "").toLowerCase() === "refresh"
      );
    }
    if (/meta\[name="viewport"/i.test(sel)) {
      return metas.filter((m) => (m.getAttribute("name") ?? "").toLowerCase() === "viewport");
    }
    if (sel === "meta[charset]") {
      return metas.filter((m) => m.hasAttribute("charset"));
    }
    if (sel === "meta") return metas;
    return [];
  }

  const doc = {
    title: params.docTitle ?? "",
    characterSet: "UTF-8",
    documentElement: {
      getAttribute(name: string) {
        return name === "lang" ? "en" : null;
      },
    },
    defaultView: {
      innerHeight: 900,
      innerWidth: 1440,
    },
    body: null,
    querySelector(sel: string) {
      return doc.querySelectorAll(sel)[0] ?? null;
    },
    querySelectorAll(sel: string) {
      if (sel === "title") return titles;
      if (sel.startsWith("meta")) return filterMetaSelector(sel);
      if (sel.includes("canonical")) return canonicals;
      if (sel.includes("hreflang")) return [];
      if (sel === "h1, h2, h3, h4, h5, h6") return headings;
      if (sel === "a") return [];
      if (sel === "img") return imgs;
      if (sel.includes("ld+json")) return [];
      return [];
    },
  };

  for (const list of [titles, metas, canonicals, headings, imgs]) {
    for (const item of list) {
      item.ownerDocument = doc;
    }
  }

  return doc as unknown as Document;
}

describe("Round-2 SEO & Hardening Upgrades: Multi-Tag Robots, SVG Title Exclusion, Duplicate Meta, Modern Image CDNs & Live Header Probe", () => {
  it("combines multiple <meta name='robots'> and <meta name='googlebot'> tags so restrictive 'noindex' is never missed", () => {
    const rawHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <title>Multi-Robots Test Page</title>
  <meta name="robots" content="index, follow">
  <meta name="robots" content="noindex">
  <meta name="googlebot" content="max-snippet:160">
  <meta name="googlebot" content="nosnippet">
</head>
<body><h1>Product</h1></body>
</html>`;

    // 1. Pure SSR signal extractor
    const ssrSignals = extractSsrSignalsFromRawHtml(rawHtml, "https://shop.example.com/item");
    assert.equal(ssrSignals.metaRobots, "index, follow, noindex, max-snippet:160, nosnippet");

    // 2. DOM extractor with multiple robots & googlebot meta elements
    const mockDoc = buildMockDocument({
      docTitle: "Multi-Robots Test Page",
      titles: [makeMockElement({ tag: "title", text: "Multi-Robots Test Page" })],
      metas: [
        makeMockElement({ tag: "meta", attrs: { name: "robots", content: "index, follow" } }),
        makeMockElement({ tag: "meta", attrs: { name: "robots", content: "noindex" } }),
        makeMockElement({ tag: "meta", attrs: { name: "googlebot", content: "max-snippet:160" } }),
        makeMockElement({ tag: "meta", attrs: { name: "googlebot", content: "nosnippet" } }),
      ],
      canonicals: [
        makeMockElement({
          tag: "link",
          attrs: { rel: "canonical", href: "https://shop.example.com/item" },
        }),
      ],
      headings: [makeMockElement({ tag: "h1", text: "Product" })],
    });

    const snapshot = extractDomSeoSnapshot(mockDoc, "https://shop.example.com/item", DEFAULT_CWV);
    assert.equal(snapshot.metaRobots, "index, follow, noindex");
    assert.equal(snapshot.metaGooglebot, "max-snippet:160, nosnippet");

    const robotsEval = evaluateRobotsForUrl({
      pageUrl: snapshot.url,
      robotsStatus: 200,
      robotsBody: "User-agent: *\nAllow: /\n",
      robotsContentType: "text/plain",
      metaRobots: snapshot.metaRobots,
      metaGooglebot: snapshot.metaGooglebot,
      xRobotsTag: "",
    });
    assert.equal(robotsEval.pageDirectives.noindex, true);
    assert.equal(robotsEval.pageDirectives.nosnippet, true);

    // 3. Fatal SSR noindex deadlock when SSR has multi-tag (index, follow + noindex) and CSR strips noindex
    const csrCleanSnapshot = {
      ...snapshot,
      metaRobots: "index, follow",
      metaGooglebot: "",
    };
    const ssrDiff = computeSsrCsrDiff({
      rawHtml,
      httpStatus: 200,
      mode: "clean-crawler",
      csrSnapshot: csrCleanSnapshot,
    });
    assert.equal(ssrDiff.fatalNoindexDeadlock, true);
  });

  it("excludes <svg><title> when <head> lacks <title> and flags duplicate HTML <title> & <meta name='description'> tags", () => {
    // Case A: Page has NO <head><title>, only an inline <svg><title>Menu Icon</title></svg>
    const svgOnlyHtml = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"></head>
<body>
  <svg viewBox="0 0 24 24"><title>Menu Icon</title><path d="M0 0h24v24H0z"/></svg>
  <h1>Dashboard</h1>
</body>
</html>`;

    const ssrSvgOnly = extractSsrSignalsFromRawHtml(svgOnlyHtml, "https://app.example.com/");
    assert.equal(ssrSvgOnly.title, "");
    assert.equal(ssrSvgOnly.titleCount, 0);

    const svgEl = makeMockElement({
      tag: "svg",
      namespaceURI: "http://www.w3.org/2000/svg",
    });
    const svgTitleEl = makeMockElement({
      tag: "title",
      text: "Menu Icon",
      namespaceURI: "http://www.w3.org/2000/svg",
      parent: svgEl,
    });
    svgEl.children.push(svgTitleEl);

    const docSvgOnly = buildMockDocument({
      docTitle: "",
      titles: [svgTitleEl],
      headings: [makeMockElement({ tag: "h1", text: "Dashboard" })],
    });
    const snapSvgOnly = extractDomSeoSnapshot(docSvgOnly, "https://app.example.com/", DEFAULT_CWV);
    assert.equal(snapSvgOnly.title, "");
    assert.equal(snapSvgOnly.titleCount, 0);

    const healthSvgOnly = computeOverallHealthScore({
      session: null,
      snapshot: snapSvgOnly,
      headerIssues: [],
      ssrDiff: null,
      geo: null,
    });
    assert.ok(healthSvgOnly.issues.some((i) => i.id === "missing-title"));

    // Case B: 2 HTML <title> tags + 1 <svg><title> + 2 <meta name="description"> tags
    const docDuplicates = buildMockDocument({
      docTitle: "Layout Brand Title",
      titles: [
        makeMockElement({ tag: "title", text: "Layout Brand Title" }),
        makeMockElement({ tag: "title", text: "Specific Page Title" }),
        svgTitleEl,
      ],
      metas: [
        makeMockElement({
          tag: "meta",
          attrs: { name: "description", content: "Global layout description." },
        }),
        makeMockElement({
          tag: "meta",
          attrs: { name: "description", content: "Page-specific description." },
        }),
      ],
      canonicals: [
        makeMockElement({
          tag: "link",
          attrs: { rel: "canonical", href: "https://app.example.com/page" },
        }),
      ],
      headings: [makeMockElement({ tag: "h1", text: "Page Heading" })],
    });

    const snapDup = extractDomSeoSnapshot(
      docDuplicates,
      "https://app.example.com/page",
      DEFAULT_CWV
    );
    assert.equal(snapDup.titleCount, 2, "Must count 2 HTML <title> tags and exclude <svg><title>");
    assert.equal(snapDup.metaDescriptionCount, 2);

    const healthDup = computeOverallHealthScore({
      session: null,
      snapshot: snapDup,
      headerIssues: [],
      ssrDiff: null,
      geo: null,
    });
    const dupIssueIds = healthDup.issues.map((i) => i.id);
    assert.ok(dupIssueIds.includes("duplicate-title-tags"));
    assert.ok(dupIssueIds.includes("duplicate-meta-descriptions"));
  });

  it("recognizes <picture><source type='image/avif|webp'> and Next.js / Cloudflare / query-param image CDNs as modern formats", () => {
    const avifSource = makeMockElement({
      tag: "source",
      attrs: { type: "image/avif", srcset: "/hero.avif 1x, /hero@2x.avif 2x" },
    });
    const fallbackImg = makeMockElement({
      tag: "img",
      attrs: { src: "/hero-fallback.png", alt: "Hero" },
    });
    makeMockElement({
      tag: "picture",
      children: [avifSource, fallbackImg],
    });

    const picFmt = detectImageFormat(
      "https://example.com/hero-fallback.png",
      fallbackImg as unknown as Element
    );
    assert.deepEqual(picFmt, { format: "avif", isLegacy: false });

    assert.deepEqual(
      detectImageFormat("https://example.com/_next/image?url=%2Fbanner.png&w=1200&q=75"),
      { format: "cdn-auto", isLegacy: false }
    );
    assert.deepEqual(
      detectImageFormat("https://example.com/cdn-cgi/image/width=900,format=auto/uploads/hero.png"),
      { format: "cdn-auto", isLegacy: false }
    );
    assert.deepEqual(
      detectImageFormat("https://example.com/cdn-cgi/image/f=webp,q=80/uploads/hero.jpg"),
      { format: "webp", isLegacy: false }
    );
    assert.deepEqual(
      detectImageFormat("https://images.example.com/photo.jpg?auto=compress,format"),
      { format: "auto", isLegacy: false }
    );
    assert.deepEqual(
      detectImageFormat("https://cdn.example.com/photo.png?fm=webp"),
      { format: "webp", isLegacy: false }
    );
    assert.deepEqual(detectImageFormat("https://example.com/legacy-unoptimized.png"), {
      format: "png",
      isLegacy: true,
    });
  });

  it("clamps SERP preview titles accurately across Desktop (600px) & Mobile (540px) budgets and formats breadcrumbs", () => {
    const longTitle =
      "Enterprise Technical SEO Audit, Redirect Chain Tracer & 2026 GEO Readiness Inspector";
    const desktopClamp = truncateToSerpPixelBudget(longTitle, 600, "title");
    const mobileClamp = truncateToSerpPixelBudget(longTitle, 540, "title");

    assert.equal(desktopClamp.truncated, true);
    assert.ok(desktopClamp.display.endsWith("…"));
    assert.ok(measureSerpPixelWidth(desktopClamp.display, "title") <= 600);

    assert.equal(mobileClamp.truncated, true);
    assert.ok(measureSerpPixelWidth(mobileClamp.display, "title") <= 540);
    assert.ok(mobileClamp.display.length <= desktopClamp.display.length);

    const crumb = formatSerpBreadcrumb("https://www.isot.si/serphop/docs/geo-2026");
    assert.equal(crumb.monogram, "I");
    assert.equal(crumb.hostname, "www.isot.si");
    assert.equal(crumb.breadcrumb, "https://www.isot.si › serphop › docs › geo-2026");
  });

  it("probes live HTTP headers via HEAD with 405->GET streaming-cancelled fallback for pre-opened tabs", async () => {
    // 1. Direct HEAD success with X-Robots-Tag, Link canonical, and Cache-Control
    const headFetch: typeof fetch = async (input, init) => {
      assert.equal(init?.method, "HEAD");
      assert.equal(init?.cache, "no-store");
      return new Response(null, {
        status: 200,
        statusText: "OK",
        headers: {
          "X-Robots-Tag": "noindex",
          Link: '<https://example.com/other-canonical>; rel="canonical"',
          "Cache-Control": "no-store",
        },
      });
    };

    const liveSession = await probeLiveUrlHeaders(
      "https://example.com/pre-opened",
      42,
      headFetch
    );
    assert.ok(liveSession);
    assert.equal(liveSession.isLiveProbed, true);
    assert.equal(liveSession.tabId, 42);
    assert.equal(liveSession.hops.length, 1);
    assert.equal(liveSession.hops[0]!.method, "HEAD");
    assert.equal(liveSession.hops[0]!.importantHeaders["x-robots-tag"], "noindex");

    // Verify detectHeaderConflicts immediately flags X-Robots-Tag, Dual Canonical & Missing HSTS without tab reload
    const mockDoc = buildMockDocument({
      docTitle: "Pre-Opened Tab",
      titles: [makeMockElement({ tag: "title", text: "Pre-Opened Tab" })],
      canonicals: [
        makeMockElement({
          tag: "link",
          attrs: { rel: "canonical", href: "https://example.com/pre-opened" },
        }),
      ],
    });
    const snap = extractDomSeoSnapshot(mockDoc, "https://example.com/pre-opened", DEFAULT_CWV);
    const conflicts = detectHeaderConflicts(liveSession, snap);
    const conflictIds = conflicts.map((c) => c.id);
    assert.ok(conflictIds.includes("x-robots-noindex-conflict"));
    assert.ok(conflictIds.includes("dual-canonical-mismatch"));
    assert.ok(conflictIds.includes("missing-hsts"));
    assert.ok(conflictIds.includes("cache-control-no-store"));

    // 2. HEAD returns 405 -> falls back to GET and cancels response body stream immediately
    let getStreamCancelled = false;
    const methodsCalled: string[] = [];
    const fallbackFetch: typeof fetch = async (_input, init) => {
      const m = init?.method ?? "GET";
      methodsCalled.push(m);
      if (m === "HEAD") {
        return new Response(null, { status: 405, statusText: "Method Not Allowed" });
      }
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new Uint8Array(65536));
        },
        cancel() {
          getStreamCancelled = true;
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
          "Content-Type": "text/html; charset=utf-8",
        },
      });
    };

    const getFallbackSession = await probeLiveUrlHeaders(
      "https://example.com/head-blocked",
      99,
      fallbackFetch
    );
    assert.deepEqual(methodsCalled, ["HEAD", "GET"]);
    assert.ok(getFallbackSession);
    assert.equal(getFallbackSession.isLiveProbed, true);
    assert.equal(getFallbackSession.hops[0]!.method, "GET");
    assert.equal(
      getFallbackSession.hops[0]!.importantHeaders["strict-transport-security"],
      "max-age=63072000; includeSubDomains"
    );
    // Allow microtask for stream.cancel() promise to settle
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(getStreamCancelled, true);
  });
});
