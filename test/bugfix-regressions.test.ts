import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { detectHeaderConflicts } from "../src/analyzers/header-conflicts.js";
import {
  buildCurlSnippet,
  escapeCsvCell,
  exportMarkdownReport,
  formatHeadingsMarkdownOutline,
} from "../src/analyzers/report-exporter.js";
import {
  evaluateAgentOnPath,
  evaluateRobotsForUrl,
  extractApplicableXRobotsDirectives,
  normalizeRobotsUriOctets,
  parsePageAiDirectives,
  parseRobotsTxt,
} from "../src/analyzers/robots-parser.js";
import { computeOverallHealthScore } from "../src/analyzers/scoring.js";
import { computeBadgeDescriptor } from "../src/background/badge.js";
import { HopTracer } from "../src/background/hop-tracer.js";
import { SessionStore } from "../src/background/session-store.js";
import { detectImageFormat } from "../src/content/dom-extractor.js";
import { buildUniqueSelector, highlightElementInPage } from "../src/content/element-highlighter.js";
import { extractSsrSignalsFromRawHtml } from "../src/content/ssr-differ.js";
import {
  isBrowserRestrictedStoreUrl,
  isInspectablePageUrl,
  type StorageAreaLike,
} from "../src/shared/browser-api.js";
import type { DomSeoSnapshot, TabHopSession } from "../src/shared/types.js";
import {
  getAppStateSnapshotForTest,
  runFullAudit,
  syncLiveProbedSessionNoindex,
} from "../src/ui/app.js";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = fs.existsSync(path.join(testDir, "..", "package.json"))
  ? path.resolve(testDir, "..")
  : path.resolve(testDir, "..", "..");

const TEMP_E2E_ROOT =
  process.platform === "win32" && fs.existsSync("E:\\agent")
    ? "E:\\agent\\Temp\\serphop-e2e"
    : path.join(os.tmpdir(), "serphop-e2e");

function makeBaseSnapshot(overrides: Partial<DomSeoSnapshot> = {}): DomSeoSnapshot {
  return {
    url: "https://example.com/page",
    origin: "https://example.com",
    capturedAt: Date.now(),
    title: "Regression Audit Fixture Page",
    titleCount: 1,
    titleLength: 29,
    titlePixelWidth: 260,
    metaDescription: "Comprehensive technical SEO regression fixture description for SerpHop.",
    metaDescriptionCount: 1,
    metaDescriptionLength: 71,
    metaDescriptionPixelWidth: 440,
    canonical: "https://example.com/page",
    canonicalCount: 1,
    metaRobots: "index, follow",
    metaGooglebot: "",
    metaRefresh: null,
    viewport: "width=device-width, initial-scale=1",
    charset: "UTF-8",
    lang: "en",
    hreflangs: [],
    headings: [{ level: 1, text: "Main Heading", hidden: false, selector: "h1" }],
    headingCounts: { h1: 1, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0 },
    links: [],
    linkCounts: {
      total: 1,
      internal: 1,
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
    visibleWordCount: 150,
    cwv: {
      ttfbMs: 65,
      lcpMs: 740,
      lcpSelector: "h1",
      clsScore: 0,
      clsSelector: null,
      inpMs: 20,
      inpSelector: null,
      collectedAt: Date.now(),
    },
    ...overrides,
  };
}

interface TreeElem {
  nodeType: 1;
  tagName: string;
  id: string;
  parentElement: TreeElem | null;
  children: TreeElem[];
  ownerDocument: {
    querySelectorAll(selector: string): TreeElem[];
    querySelector(selector: string): TreeElem | null;
  };
}

/**
 * Builds a minimal deterministic DOM tree supporting `>` child combinator chains,
 * `#id`, tag names, and `:nth-of-type(n)` selectors so `buildUniqueSelector`
 * runs against a spec-accurate `querySelector` / `querySelectorAll` implementation.
 */
function createSpecDomTree() {
  const allNodes: TreeElem[] = [];

  function matchesSegment(node: TreeElem, rawPart: string): boolean {
    const part = rawPart.trim();
    if (!part) return false;
    if (part.startsWith("#")) {
      const rawId = part.slice(1).replace(/\\(.)/g, "$1");
      return node.id === rawId;
    }
    const nthMatch = part.match(/^([a-z0-9_-]+)(?::nth-of-type\((\d+)\))?$/i);
    if (!nthMatch) return false;
    const expectedTag = nthMatch[1]!.toUpperCase();
    if (node.tagName !== expectedTag) return false;
    if (nthMatch[2] !== undefined) {
      const expectedIdx = Number(nthMatch[2]);
      const parent = node.parentElement;
      if (!parent) return expectedIdx === 1;
      const sameTag = parent.children.filter((c) => c.tagName === expectedTag);
      return sameTag.indexOf(node) + 1 === expectedIdx;
    }
    return true;
  }

  function matchesChain(node: TreeElem, parts: string[]): boolean {
    let cur: TreeElem | null = node;
    for (let i = parts.length - 1; i >= 0; i--) {
      if (!cur || !matchesSegment(cur, parts[i]!)) {
        return false;
      }
      if (i > 0) {
        cur = cur.parentElement;
      }
    }
    return true;
  }

  const doc = {
    querySelectorAll(selector: string): TreeElem[] {
      const parts = selector.split(">").map((s) => s.trim());
      return allNodes.filter((n) => matchesChain(n, parts));
    },
    querySelector(selector: string): TreeElem | null {
      return doc.querySelectorAll(selector)[0] ?? null;
    },
  };

  function el(tag: string, id = "", children: TreeElem[] = []): TreeElem {
    const node: TreeElem = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id,
      parentElement: null,
      children,
      ownerDocument: doc,
    };
    for (const child of children) {
      child.parentElement = node;
    }
    // Register in document pre-order so querySelector returns the first DOM-order match!
    return node;
  }

  function registerDocumentOrder(root: TreeElem): void {
    allNodes.length = 0;
    function walk(n: TreeElem): void {
      allNodes.push(n);
      for (const c of n.children) {
        walk(c);
      }
    }
    walk(root);
  }

  return { doc, el, registerDocumentOrder };
}

describe("SerpHop Bug-Fix Regressions (S-1 through S-5 + Pure Code Hardening)", () => {
  it("Bug S-1: prevents bot-scope bleeding across multiple separate X-Robots-Tag HTTP headers", async () => {
    // 1. Direct unit check on newline- and semicolon-separated X-Robots-Tag header lines
    assert.equal(
      extractApplicableXRobotsDirectives("adsbot-google: noindex\nnoindex, nofollow"),
      "noindex, nofollow"
    );
    assert.equal(
      extractApplicableXRobotsDirectives("adsbot-google: noindex; noindex, nofollow"),
      "noindex, nofollow"
    );
    assert.equal(
      extractApplicableXRobotsDirectives("adsbot-google: noindex, googlebot: noindex"),
      "noindex"
    );

    // 2. End-to-end through HopTracer -> Badge -> detectHeaderConflicts -> parsePageAiDirectives
    const store = new SessionStore();
    const tracer = new HopTracer(store);
    const tabId = 301;

    await tracer.handleBeforeRequest({
      requestId: "multi-xrobots-1",
      url: "https://example.com/page",
      method: "GET",
      tabId,
      frameId: 0,
      timeStamp: 1000,
    });
    await tracer.handleCompleted({
      requestId: "multi-xrobots-1",
      url: "https://example.com/page",
      statusCode: 200,
      tabId,
      frameId: 0,
      fromCache: false,
      timeStamp: 1035,
      responseHeaders: [
        { name: "X-Robots-Tag", value: "adsbot-google: noindex" },
        { name: "X-Robots-Tag", value: "noindex, nofollow" },
        { name: "Strict-Transport-Security", value: "max-age=31536000" },
      ],
    });

    const session = await store.getTabSession(tabId);
    assert.ok(session);
    const combinedHeader = session.hops[0]!.importantHeaders["x-robots-tag"];
    assert.equal(combinedHeader, "adsbot-google: noindex; noindex, nofollow");

    // Global noindex MUST be preserved: badge turns NOIX, conflict flagged, page marked non-indexable
    const badge = computeBadgeDescriptor(session);
    assert.equal(badge.text, "NOIX");

    const snapshot = makeBaseSnapshot({ metaRobots: "index, follow" });
    const conflicts = detectHeaderConflicts(session, snapshot);
    assert.ok(
      conflicts.some((c) => c.id === "x-robots-noindex-conflict"),
      "Global X-Robots-Tag: noindex on 2nd header line must trigger x-robots-noindex-conflict"
    );

    const directives = parsePageAiDirectives(snapshot.metaRobots, "", combinedHeader);
    assert.equal(directives.noindex, true);
  });

  it("Bug S-2: normalizes RFC 9309 §2.2.2 non-ASCII UTF-8 (CJK), lowercase %xx hex, and RFC 3986 unreserved octets", () => {
    assert.equal(normalizeRobotsUriOctets("/中文/", true), "/%E4%B8%AD%E6%96%87/");
    assert.equal(normalizeRobotsUriOctets("/%e4%b8%ad%e6%96%87/", true), "/%E4%B8%AD%E6%96%87/");
    assert.equal(normalizeRobotsUriOctets("/%7euser/*.pdf$", true), "/~user/*.pdf$");
    // Reserved '/' (%2F) must NEVER be decoded to literal '/', only uppercased
    assert.equal(normalizeRobotsUriOctets("/a%2fb", false), "/a%2Fb");

    const robotsTxt = `
User-agent: *
Disallow: /中文/
Allow: /中文/公开$
Disallow: /%e6%96%b0%e9%97%bb/
Disallow: /%7euser/
Disallow: /~staff/secret
Disallow: /tie-测试
Allow: /tie-%e6%b5%8b%e8%af%95
Disallow: /*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*b$
`;
    const parsed = parseRobotsTxt(robotsTxt);

    // 1. Raw UTF-8 rule `Disallow: /中文/` matches URL with CJK characters AND lowercase percent-encoded URL
    const cjkEval = evaluateRobotsForUrl({
      pageUrl: "https://example.com/中文/article",
      robotsStatus: 200,
      robotsBody: robotsTxt,
      robotsContentType: "text/plain",
    });
    assert.equal(
      cjkEval.retrievalBots.find((b) => b.token === "Googlebot")?.allowed,
      false,
      "Disallow: /中文/ must block https://example.com/中文/article"
    );

    const lowerEncodedCjkEval = evaluateRobotsForUrl({
      pageUrl: "https://example.com/%e4%b8%ad%e6%96%87/article",
      robotsStatus: 200,
      robotsBody: robotsTxt,
      robotsContentType: "text/plain",
    });
    assert.equal(
      lowerEncodedCjkEval.retrievalBots.find((b) => b.token === "Googlebot")?.allowed,
      false
    );

    // Longer CJK Allow rule with $ end anchor wins over shorter Disallow
    const allowedCjkOpen = evaluateRobotsForUrl({
      pageUrl: "https://example.com/中文/公开",
      robotsStatus: 200,
      robotsBody: robotsTxt,
      robotsContentType: "text/plain",
    });
    assert.equal(allowedCjkOpen.retrievalBots.find((b) => b.token === "Googlebot")?.allowed, true);

    // Lowercase percent-encoded rule `Disallow: /%e6%96%b0%e9%97%bb/` (/新闻/) blocks raw CJK URL
    const newsEval = evaluateRobotsForUrl({
      pageUrl: "https://example.com/新闻/2026",
      robotsStatus: 200,
      robotsBody: robotsTxt,
      robotsContentType: "text/plain",
    });
    assert.equal(newsEval.retrievalBots.find((b) => b.token === "OAI-SearchBot")?.allowed, false);

    // 2. Unreserved `/%7euser/` vs `https://example.com/~user/doc` and `/~staff/secret` vs `/%7Estaff/secret/1`
    const tildeEval = evaluateRobotsForUrl({
      pageUrl: "https://example.com/~user/doc",
      robotsStatus: 200,
      robotsBody: robotsTxt,
      robotsContentType: "text/plain",
    });
    assert.equal(
      tildeEval.retrievalBots.find((b) => b.token === "Googlebot")?.allowed,
      false,
      "Disallow: /%7euser/ must match https://example.com/~user/doc per RFC 9309"
    );

    const encodedTildeEval = evaluateRobotsForUrl({
      pageUrl: "https://example.com/%7Estaff/secret/1",
      robotsStatus: 200,
      robotsBody: robotsTxt,
      robotsContentType: "text/plain",
    });
    assert.equal(
      encodedTildeEval.retrievalBots.find((b) => b.token === "Googlebot")?.allowed,
      false
    );

    // 3. Equal normalized precedenceLength tie-breaker between raw UTF-8 and lowercase %xx
    assert.equal(evaluateAgentOnPath(parsed, "Googlebot", "/tie-测试").allowed, true);

    // 4. Linear-time wildcard matching (immune to ReDoS on 20 `*` wildcards)
    const t0 = performance.now();
    const redosCheck = evaluateAgentOnPath(parsed, "Googlebot", "/" + "a".repeat(80) + "c");
    const elapsedMs = performance.now() - t0;
    assert.equal(redosCheck.allowed, true);
    assert.ok(elapsedMs < 50, `Expected linear glob matching (<50ms), took ${elapsedMs}ms`);
  });

  it("Bug S-3: climbs beyond depth 6 on a 12-level-deep repeated card DOM to select Card #2 instead of Card #1", () => {
    const { doc, el, registerDocumentOrder } = createSpecDomTree();

    function buildDeepCard(headingText: string): { cardRoot: TreeElem; heading: TreeElem } {
      const heading = el("h3");
      // Wrap heading inside 10 nested <div> layers (total 11 levels inside cardRoot, 13 from body)
      let current: TreeElem = heading;
      for (let d = 0; d < 10; d++) {
        current = el("div", "", [current]);
      }
      const cardRoot = el("div", "", [current]);
      void headingText;
      return { cardRoot, heading };
    }

    const card1 = buildDeepCard("Card 1");
    const card2 = buildDeepCard("Card 2");
    const grid = el("div", "", [card1.cardRoot, card2.cardRoot]);
    const main = el("main", "", [grid]);
    const body = el("body", "", [main]);
    const html = el("html", "", [body]);
    registerDocumentOrder(html);

    const selCard2 = buildUniqueSelector(card2.heading as unknown as Element);
    const selCard1 = buildUniqueSelector(card1.heading as unknown as Element);

    assert.ok(
      selCard2.includes("div:nth-of-type(2)"),
      `Expected Card #2 selector to include distinguishing div:nth-of-type(2), got "${selCard2}"`
    );
    assert.notEqual(selCard1, selCard2);

    // Crucial verification: doc.querySelector(selCard2) MUST resolve to Card #2's h3, NOT Card #1's!
    assert.equal(doc.querySelectorAll(selCard2).length, 1);
    assert.equal(doc.querySelector(selCard2), card2.heading);
    assert.equal(doc.querySelector(selCard1), card1.heading);
  });

  it("Bug S-4: listZipEntries ignores fake 0x06054b50 EOCD bytes inside payloads/comments and writeZipArchive guards >65535 entries", async () => {
    const zipUtilUrl = pathToFileURL(path.join(rootDir, "scripts", "zip-util.mjs")).href;
    const { writeZipArchive, listZipEntries } = (await import(zipUtilUrl)) as {
      writeZipArchive: (
        destZipPath: string,
        entries: Array<{ relPath: string; fullPath?: string; content?: Buffer | string }>
      ) => number;
      listZipEntries: (zipPath: string) => string[];
    };

    const tmpZipDir = path.join(TEMP_E2E_ROOT, "zip-regression");
    try {
      fs.mkdirSync(tmpZipDir, { recursive: true });
      const zipPath = path.join(tmpZipDir, "fake-eocd-payload.zip");

      // Craft an incompressible payload containing embedded 0x06054b50 (PK\x05\x06) EOCD magic bytes
      // so writeZipArchive stores it uncompressed (method = 0) directly in the archive!
      const fakeEocdPayload = Buffer.alloc(48);
      fakeEocdPayload.writeUInt32LE(0x06054b50, 4); // Fake EOCD signature!
      fakeEocdPayload.writeUInt16LE(99, 14); // Bogus totalEntries
      fakeEocdPayload.writeUInt32LE(0xdeadbeef, 20); // Bogus cdOffset

      writeZipArchive(zipPath, [
        { relPath: "manifest.json", content: '{"manifest_version":3}' },
        { relPath: "fixtures/fake-eocd.bin", content: fakeEocdPayload },
      ]);

      // 1. Standard archive with fake 0x06054b50 inside stored file payload
      assert.deepEqual(listZipEntries(zipPath), ["manifest.json", "fixtures/fake-eocd.bin"]);

      // 2. Append a 40-byte ZIP comment AFTER the real EOCD that ALSO embeds a fake 0x06054b50!
      // Without verifying `i + 22 + commentLen === buf.length` & CD bounds, backward scan hits the comment's fake signature first!
      const rawZip = fs.readFileSync(zipPath);
      const zipComment = Buffer.alloc(40, 0x41);
      zipComment.writeUInt32LE(0x06054b50, 8); // Fake EOCD signature inside trailing ZIP comment!
      zipComment.writeUInt16LE(5, 8 + 20); // Mismatched commentLen (8 + 22 + 5 != total len)

      const commentedZipBuf = Buffer.concat([rawZip, zipComment]);
      // Update the real EOCD's commentLen field (at rawZip.length - 2) to 40
      commentedZipBuf.writeUInt16LE(zipComment.length, rawZip.length - 2);

      const commentedZipPath = path.join(tmpZipDir, "commented-fake-eocd.zip");
      fs.writeFileSync(commentedZipPath, commentedZipBuf);
      assert.deepEqual(listZipEntries(commentedZipPath), [
        "manifest.json",
        "fixtures/fake-eocd.bin",
      ]);

      // 3. Truncated ZIP (missing real EOCD) whose payload still has fake 0x06054b50 must be rejected!
      const truncatedZipPath = path.join(tmpZipDir, "truncated.zip");
      fs.writeFileSync(truncatedZipPath, rawZip.subarray(0, rawZip.length - 22));
      assert.throws(() => listZipEntries(truncatedZipPath), /missing EOCD/i);

      // 4. > 65535 entry count guard in writeZipArchive
      const tooManyEntries = Array.from({ length: 65536 }, (_, idx) => ({
        relPath: `f-${idx}.txt`,
        content: "x",
      }));
      assert.throws(
        () => writeZipArchive(path.join(tmpZipDir, "overflow.zip"), tooManyEntries),
        /65535/
      );
    } finally {
      fs.rmSync(tmpZipDir, { recursive: true, force: true });
      try {
        if (fs.existsSync(TEMP_E2E_ROOT) && fs.readdirSync(TEMP_E2E_ROOT).length === 0) {
          fs.rmdirSync(TEMP_E2E_ROOT);
        }
      } catch {
        // Sibling E2E test cleans TEMP_E2E_ROOT in its finally block
      }
    }
  });

  it("Bug S-5 (+ pure hardening): syncs htmlNoindex on live-probed sessions, guards stale audit generations, and flags noindex when geo is null", async () => {
    // 1. Direct syncLiveProbedSessionNoindex verification
    const liveSession: TabHopSession = {
      tabId: 88,
      initialUrl: "https://example.com/private",
      currentUrl: "https://example.com/private",
      hops: [
        {
          index: 0,
          requestId: "live-probe-1",
          kind: "final",
          url: "https://example.com/private",
          method: "HEAD",
          statusCode: 200,
          fromCache: false,
          isHstsUpgrade: false,
          startedAt: 10,
          endedAt: 25,
          latencyMs: 15,
          responseHeaders: [],
          importantHeaders: {},
        },
      ],
      truncated: false,
      totalLatencyMs: 15,
      updatedAt: 25,
      isLiveProbed: true,
      spaNavCount: 0,
    };
    const noindexSnapshot = makeBaseSnapshot({
      url: "https://example.com/private",
      metaRobots: "noindex, follow",
    });

    syncLiveProbedSessionNoindex(liveSession, noindexSnapshot);
    assert.equal(liveSession.htmlNoindex, true);
    assert.equal(computeBadgeDescriptor(liveSession).text, "NOIX");

    // 2. computeOverallHealthScore must flag page-noindex even before GEO bundle settles (geo === null)
    const immediateHealth = computeOverallHealthScore({
      session: liveSession,
      snapshot: noindexSnapshot,
      headerIssues: [],
      ssrDiff: null,
      geo: null,
    });
    assert.equal(immediateHealth.indexable, false);
    assert.ok(immediateHealth.issues.some((i) => i.id === "page-noindex"));

    // 3. Stale generation guard & live-probed htmlNoindex sync inside runFullAudit
    const g = globalThis as Record<string, unknown>;
    const prevChrome = g.chrome;
    const prevDoc = g.document;

    let activeTabMock = { id: 10, windowId: 1, url: "https://example.com/tab-a" };
    let resolveSlowLiveProbeA!: (val: unknown) => void;

    try {
      g.document = {
        documentElement: { lang: "en", dataset: {} },
        getElementById() {
          return null;
        },
        querySelector() {
          return null;
        },
      };

      g.chrome = {
        tabs: {
          query() {
            return Promise.resolve([activeTabMock]);
          },
          sendMessage(tabId: number, msg: { type?: string }) {
            if (msg?.type === "SERPHOP_EXTRACT_DOM") {
              const snap =
                tabId === 10
                  ? makeBaseSnapshot({
                      url: "https://example.com/tab-a",
                      metaRobots: "index, follow",
                    })
                  : makeBaseSnapshot({
                      url: "https://example.com/tab-b",
                      metaRobots: "noindex, nofollow",
                    });
              return Promise.resolve({ ok: true, snapshot: snap });
            }
            if (msg?.type === "SERPHOP_RUN_SSR_DIFF") {
              return Promise.resolve({ ok: false });
            }
            return Promise.resolve({ ok: false });
          },
        },
        runtime: {
          sendMessage(msg: { type?: string; tabId?: number; url?: string }) {
            if (msg?.type === "SERPHOP_GET_TAB_SESSION") {
              return Promise.resolve({ ok: true, session: null });
            }
            if (msg?.type === "SERPHOP_PROBE_LIVE_HEADERS") {
              if (msg.tabId === 10) {
                return new Promise((resolve) => {
                  resolveSlowLiveProbeA = resolve;
                });
              }
              return Promise.resolve({
                ok: true,
                session: {
                  tabId: 20,
                  initialUrl: "https://example.com/tab-b",
                  currentUrl: "https://example.com/tab-b",
                  hops: [
                    {
                      index: 0,
                      requestId: "live-b",
                      kind: "final",
                      url: "https://example.com/tab-b",
                      method: "HEAD",
                      statusCode: 200,
                      fromCache: false,
                      isHstsUpgrade: false,
                      startedAt: 100,
                      endedAt: 120,
                      latencyMs: 20,
                      responseHeaders: [],
                      importantHeaders: {},
                    },
                  ],
                  truncated: false,
                  totalLatencyMs: 20,
                  updatedAt: 120,
                  isLiveProbed: true,
                  spaNavCount: 0,
                } satisfies TabHopSession,
              });
            }
            if (msg?.type === "SERPHOP_FETCH_GEO_RESOURCES") {
              return Promise.resolve({ ok: false });
            }
            return Promise.resolve({ ok: false });
          },
        },
      };

      // Start Audit #1 on Tab A (will pause on slow SERPHOP_PROBE_LIVE_HEADERS)
      const auditA = runFullAudit();
      await new Promise((r) => setTimeout(r, 15));
      assert.ok(typeof resolveSlowLiveProbeA === "function");

      // User switches to Tab B (which has <meta name="robots" content="noindex, nofollow">)
      activeTabMock = { id: 20, windowId: 1, url: "https://example.com/tab-b" };
      await runFullAudit();

      // Now Tab A's stale SERPHOP_PROBE_LIVE_HEADERS resolves late — must NOT clobber Tab B!
      resolveSlowLiveProbeA({
        ok: true,
        session: {
          tabId: 10,
          initialUrl: "https://example.com/tab-a",
          currentUrl: "https://example.com/tab-a",
          hops: [],
          truncated: false,
          totalLatencyMs: 500,
          updatedAt: 999,
          isLiveProbed: true,
          spaNavCount: 0,
        },
      });
      await auditA;

      const appState = getAppStateSnapshotForTest();
      assert.equal(appState.activeTabId, 20);
      assert.equal(appState.activeUrl, "https://example.com/tab-b");
      assert.equal(appState.session?.tabId, 20);
      assert.equal(
        appState.session?.htmlNoindex,
        true,
        "Live-probed session on Tab B must sync htmlNoindex=true from snapshot meta robots"
      );
    } finally {
      if (prevChrome === undefined) delete g.chrome;
      else g.chrome = prevChrome;
      if (prevDoc === undefined) delete g.document;
      else g.document = prevDoc;
    }

    // 4. Cloudflare comma-transform srcset inside <picture><source> without explicit type attr
    const cfSource = {
      tagName: "SOURCE",
      getAttribute(name: string) {
        if (name === "srcset") {
          return "/cdn-cgi/image/width=800,format=avif/uploads/hero.png 1x, /cdn-cgi/image/width=1600,format=avif/uploads/hero.png 2x";
        }
        return null;
      },
    };
    const cfImg = {
      tagName: "IMG",
      parentElement: {
        tagName: "PICTURE",
        children: [cfSource],
      },
    };
    assert.deepEqual(
      detectImageFormat("https://example.com/uploads/hero.png", cfImg as unknown as Element),
      { format: "avif", isLegacy: false }
    );
  });

  it("Audit Hardening: serializes concurrent SessionStore LRU updates on SW restart and clears stale sessions on restricted/mismatched navigations", async () => {
    // 1. Concurrent SW-restart LRU race test with async storage latency
    const backing = new Map<string, unknown>([
      ["serphop_tab_lru", [1, 2, 3]],
      ["tab:1", { tabId: 1, initialUrl: "https://a.test", currentUrl: "https://a.test", hops: [], truncated: false, totalLatencyMs: 0, updatedAt: 1, spaNavCount: 0 }],
      ["tab:2", { tabId: 2, initialUrl: "https://b.test", currentUrl: "https://b.test", hops: [], truncated: false, totalLatencyMs: 0, updatedAt: 2, spaNavCount: 0 }],
      ["tab:3", { tabId: 3, initialUrl: "https://c.test", currentUrl: "https://c.test", hops: [], truncated: false, totalLatencyMs: 0, updatedAt: 3, spaNavCount: 0 }],
    ]);
    const slowArea: StorageAreaLike = {
      async get(keys) {
        await new Promise((r) => setTimeout(r, 8));
        if (keys === null || keys === undefined) return Object.fromEntries(backing.entries());
        const arr = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
        const out: Record<string, unknown> = {};
        for (const k of arr) {
          if (backing.has(k)) out[k] = structuredClone(backing.get(k));
        }
        return out;
      },
      async set(items) {
        await new Promise((r) => setTimeout(r, 4));
        for (const [k, v] of Object.entries(items)) backing.set(k, structuredClone(v));
      },
      async remove(keys) {
        await new Promise((r) => setTimeout(r, 4));
        for (const k of Array.isArray(keys) ? keys : [keys]) backing.delete(k);
      },
    };

    const restartedStore = new SessionStore({ area: slowArea, maxTabs: 5 });
    // Fire 8 distinct tabs concurrently right after simulated SW restart
    await Promise.all(
      [10, 11, 12, 13, 14, 15, 16, 17].map((tabId) =>
        restartedStore.enqueueTabMutation(tabId, () => ({
          tabId,
          initialUrl: `https://t${tabId}.example.com/`,
          currentUrl: `https://t${tabId}.example.com/`,
          hops: [],
          truncated: false,
          totalLatencyMs: 0,
          updatedAt: Date.now(),
          spaNavCount: 0,
        }))
      )
    );
    assert.equal(restartedStore.getTrackedTabCount(), 5, "LRU count must strictly cap at maxTabs=5 under concurrency");
    const persistedLru = backing.get("serphop_tab_lru") as number[];
    assert.equal(persistedLru.length, 5, "Persisted storage LRU must have exact 5 tracked tab IDs");
    const persistedTabKeys = Array.from(backing.keys()).filter((k) => k.startsWith("tab:"));
    assert.equal(persistedTabKeys.length, 5, "Zero orphaned tab:* entries may remain in storage after concurrent eviction");

    // 2. Browser-restricted store URLs & stale session clearing on committed navigation
    assert.equal(isBrowserRestrictedStoreUrl("https://chromewebstore.google.com/detail/foo"), true);
    assert.equal(isBrowserRestrictedStoreUrl("https://chrome.google.com/webstore/category/extensions"), true);
    assert.equal(isBrowserRestrictedStoreUrl("https://microsoftedge.microsoft.com/addons/detail/foo"), true);
    assert.equal(isBrowserRestrictedStoreUrl("https://addons.mozilla.org/en-US/firefox/"), true);
    assert.equal(isBrowserRestrictedStoreUrl("https://example.com/"), false);
    assert.equal(isInspectablePageUrl("https://chromewebstore.google.com/"), false);
    assert.equal(isInspectablePageUrl("chrome://extensions/"), false);
    assert.equal(isInspectablePageUrl("https://example.com/"), true);

    const navStore = new SessionStore();
    const tracer = new HopTracer(navStore);
    await tracer.handleBeforeRequest({
      requestId: "prev-1",
      url: "https://site-a.example.com/old",
      method: "GET",
      tabId: 500,
      frameId: 0,
      timeStamp: 1000,
    });
    await tracer.handleCompleted({
      requestId: "prev-1",
      url: "https://site-a.example.com/old",
      statusCode: 200,
      tabId: 500,
      frameId: 0,
      fromCache: false,
      timeStamp: 1020,
    });
    assert.ok(await navStore.getTabSession(500));

    // Navigating to Chrome Web Store must clear stale session from site-a
    await tracer.handleCommitted({
      tabId: 500,
      frameId: 0,
      url: "https://chromewebstore.google.com/",
      timeStamp: 2000,
    });
    assert.equal(await navStore.getTabSession(500), null, "Stale session must be cleared on Chrome Web Store navigation");

    // Navigating to a different normal URL via bfcache (no webRequest) must also clear stale session
    await tracer.handleBeforeRequest({
      requestId: "prev-2",
      url: "https://site-a.example.com/page-1",
      method: "GET",
      tabId: 501,
      frameId: 0,
      timeStamp: 3000,
    });
    await tracer.handleCompleted({
      requestId: "prev-2",
      url: "https://site-a.example.com/page-1",
      statusCode: 200,
      tabId: 501,
      frameId: 0,
      fromCache: false,
      timeStamp: 3030,
    });
    await tracer.handleCommitted({
      tabId: 501,
      frameId: 0,
      url: "https://site-b.example.com/bfcache-page",
      timeStamp: 4000,
    });
    assert.equal(await navStore.getTabSession(501), null, "Stale session must be cleared on bfcache/mismatched URL commit");
  });

  it("Round-2 Adversarial Hardening: neutralizes Markdown outline XSS & CSV/curl injection, prevents false typed-URL JS redirect stitching, and lets newer concurrent audits win", async () => {
    // 1. formatHeadingsMarkdownOutline must neutralize <img/onerror>, <script>, and CR/LF
    const mdOutline = formatHeadingsMarkdownOutline([
      {
        level: 1,
        text: `<img src=x onerror=alert(1)>\r\n<script>evil()</script>`,
        hidden: false,
        selector: "h1",
      },
    ]);
    assert.equal(/<(?:img|script)\b/i.test(mdOutline), false);
    assert.ok(mdOutline.includes("&lt;img src=x onerror=alert(1)&gt;"));
    assert.ok(mdOutline.includes("&lt;script&gt;evil()&lt;/script&gt;"));
    assert.equal(mdOutline.includes("\n"), false);

    // 2. escapeCsvCell neutralizes =, +, -, @, \t, \r, \n and quotes commas/newlines
    for (const prefix of ["=", "+", "-", "@", "\t", "\r", "\n"]) {
      const escaped = escapeCsvCell(`${prefix}CMD|' /C calc'!A0`);
      assert.ok(
        escaped.startsWith("'") || escaped.startsWith("\"'"),
        `Expected formula prefix ${JSON.stringify(prefix)} to be neutralized, got ${escaped}`
      );
    }

    // 3. buildCurlSnippet safely single-quotes ', `id`, $(whoami), spaces, and strips CR/LF
    const shellCurl = buildCurlSnippet("http://127.0.0.1/test?q='$(whoami)'&b=`id`&s=a b\nrm -rf /");
    assert.equal(shellCurl, "curl -IL --max-redirs 20 'http://127.0.0.1/test?q='\\''$(whoami)'\\''&b=`id`&s=a brm -rf /'");
    assert.equal(/[\r\n]/.test(shellCurl), false);

    // 4. exportMarkdownReport strips CR/LF in inline URL code spans
    const mdReport = exportMarkdownReport(
      {
        generatedAt: "2027-01-02T00:00:00Z",
        version: "0.1.0",
        url: "https://example.com/a\n`evil`",
        health: computeOverallHealthScore({
          session: null,
          snapshot: makeBaseSnapshot(),
          headerIssues: [],
          ssrDiff: null,
          geo: null,
        }),
        session: null,
        headerIssues: [],
        snapshot: makeBaseSnapshot(),
        ssrDiff: null,
        geo: null,
      },
      "en"
    );
    assert.ok(mdReport.includes("- **Target URL**: `https://example.com/a%60evil%60`"));

    // 5. HopTracer must unwind false short-dwell pagehide js_redirect on browser-initiated (typed/bookmark) navigations
    //    and ignore mismatched pending meta-refresh targets, while preserving genuine client redirects!
    const hopStore = new SessionStore();
    const hopTracer = new HopTracer(hopStore);

    // Page A loads via 301 -> 200
    await hopTracer.handleBeforeRequest({
      requestId: "r-old",
      url: "https://example.com/r1",
      method: "GET",
      tabId: 610,
      frameId: 0,
      timeStamp: 1000,
    });
    await hopTracer.handleBeforeRedirect({
      requestId: "r-old",
      url: "https://example.com/r1",
      redirectUrl: "https://example.com/r-final",
      statusCode: 301,
      tabId: 610,
      frameId: 0,
      fromCache: false,
      timeStamp: 1020,
    });
    await hopTracer.handleCompleted({
      requestId: "r-old",
      url: "https://example.com/r-final",
      statusCode: 200,
      tabId: 610,
      frameId: 0,
      fromCache: false,
      timeStamp: 1050,
    });
    // User types a brand-new URL in the address bar 1s later -> pagehide fires unactivated js signal!
    await hopTracer.handleClientRedirectSignal(610, {
      kind: "js",
      fromUrl: "https://example.com/r-final",
      dwellMs: 950,
      userActivated: false,
      timestamp: 2000,
    });
    await hopTracer.handleBeforeRequest({
      requestId: "r-typed",
      url: "https://example.com/fresh-typed",
      method: "GET",
      tabId: 610,
      frameId: 0,
      timeStamp: 2010,
    });
    await hopTracer.handleCompleted({
      requestId: "r-typed",
      url: "https://example.com/fresh-typed",
      statusCode: 200,
      tabId: 610,
      frameId: 0,
      fromCache: false,
      timeStamp: 2040,
    });
    // Browser commits as typed/from_address_bar -> must unwind false js_redirect + old 301 chain!
    await hopTracer.handleCommitted({
      tabId: 610,
      frameId: 0,
      url: "https://example.com/fresh-typed",
      transitionType: "typed",
      transitionQualifiers: ["from_address_bar"],
      timeStamp: 2045,
    });

    const typedSession = await hopStore.getTabSession(610);
    assert.ok(typedSession);
    assert.equal(typedSession.initialUrl, "https://example.com/fresh-typed");
    assert.equal(typedSession.hops.length, 1);
    assert.equal(typedSession.hops[0]!.kind, "final");

    // Mismatched pending meta_refresh target must NOT stitch onto an unrelated navigation
    await hopTracer.handleClientRedirectSignal(610, {
      kind: "meta",
      fromUrl: "https://example.com/fresh-typed",
      targetUrl: "https://example.com/promo-target",
      delaySec: 5,
      userActivated: false,
      timestamp: 2100,
    });
    await hopTracer.handleBeforeRequest({
      requestId: "r-unrelated",
      url: "https://example.com/other-page",
      method: "GET",
      tabId: 610,
      frameId: 0,
      timeStamp: 2500,
    });
    await hopTracer.handleCompleted({
      requestId: "r-unrelated",
      url: "https://example.com/other-page",
      statusCode: 200,
      tabId: 610,
      frameId: 0,
      fromCache: false,
      timeStamp: 2520,
    });
    const unrelatedSession = await hopStore.getTabSession(610);
    assert.ok(unrelatedSession);
    assert.equal(unrelatedSession.hops.length, 1);
    assert.equal(unrelatedSession.hops[0]!.url, "https://example.com/other-page");

    // 6. Concurrent runFullAudit() where Call #2 enters while Call #1 is awaiting tabs.query():
    //    Call #2 (newer trigger) MUST win instead of being dropped!
    const g = globalThis as Record<string, unknown>;
    const prevChrome = g.chrome;
    const prevDoc = g.document;
    let queryCall = 0;
    let resolveQuery1!: (val: unknown) => void;
    let resolveQuery2!: (val: unknown) => void;
    try {
      g.document = {
        documentElement: { lang: "en", dataset: {} },
        getElementById() {
          return null;
        },
        querySelector() {
          return null;
        },
      };
      g.chrome = {
        tabs: {
          query() {
            queryCall++;
            if (queryCall === 1) {
              return new Promise((r) => {
                resolveQuery1 = r;
              });
            }
            return new Promise((r) => {
              resolveQuery2 = r;
            });
          },
          sendMessage(_tabId: number, msg: { type?: string }) {
            if (msg?.type === "SERPHOP_EXTRACT_DOM") {
              return Promise.resolve({
                ok: true,
                snapshot: makeBaseSnapshot({ url: "https://example.com/newer-route" }),
              });
            }
            return Promise.resolve({ ok: false });
          },
        },
        runtime: {
          sendMessage(msg: { type?: string }) {
            if (msg?.type === "SERPHOP_GET_TAB_SESSION") {
              return Promise.resolve({ ok: true, session: null });
            }
            return Promise.resolve({ ok: false });
          },
        },
      };

      const p1 = runFullAudit();
      const p2 = runFullAudit();
      // Older Call #1 resolves tabs.query FIRST with stale URL; newer Call #2 resolves second with fresh URL!
      resolveQuery1([{ id: 91, windowId: 1, url: "https://example.com/stale-route" }]);
      await new Promise((r) => setTimeout(r, 10));
      resolveQuery2([{ id: 91, windowId: 1, url: "https://example.com/newer-route" }]);
      await Promise.all([p1, p2]);

      const finalState = getAppStateSnapshotForTest();
      assert.equal(
        finalState.activeUrl,
        "https://example.com/newer-route",
        "Newer concurrent runFullAudit trigger must win even if earlier tabs.query resolved first"
      );
    } finally {
      if (prevChrome === undefined) delete g.chrome;
      else g.chrome = prevChrome;
      if (prevDoc === undefined) delete g.document;
      else g.document = prevDoc;
    }
  });

  it("Round-3 Hardening: highlightElementInPage survives SVG/XML documents without .style, SSR differ falls back under Trusted Types DOMParser throw, and broken-link cleanup guards aborted runs", () => {
    // 1. Pure SVG document (doc.body === null, doc.createElement returns XML Element with style === undefined)
    const attrs = new Map<string, string>();
    const svgTarget = {
      tagName: "rect",
      scrollIntoView() {},
      setAttribute(k: string, v: string) {
        attrs.set(k, v);
      },
      removeAttribute(k: string) {
        attrs.delete(k);
      },
    };
    const svgDoc = {
      body: null,
      querySelector(sel: string) {
        return sel === "#svg-rect" ? svgTarget : null;
      },
      querySelectorAll() {
        return [];
      },
      createElement() {
        // XML/SVG element has no .style property
        return { setAttribute() {}, textContent: "" };
      },
    } as unknown as Document;

    const svgHighlight = highlightElementInPage("#svg-rect", "SVG Rect", svgDoc);
    assert.deepEqual(svgHighlight, { found: true, tagName: "rect" });
    assert.equal(attrs.get("data-serphop-highlight"), "true");

    // 2. XMLDocument with Chromium viewer body: must use XHTML createElementNS("http://www.w3.org/1999/xhtml", "div")
    let usedXhtmlNs = false;
    let appendedBanner = false;
    const xmlDocWithBody = {
      body: {
        appendChild() {
          appendedBanner = true;
        },
      },
      querySelector(sel: string) {
        return sel === "#xml-item" ? svgTarget : null;
      },
      querySelectorAll() {
        return [];
      },
      createElement() {
        // Generic XML element lacks .style — would throw if called directly!
        return { setAttribute() {}, textContent: "" };
      },
      createElementNS(ns: string, tag: string) {
        if (ns === "http://www.w3.org/1999/xhtml" && tag === "div") {
          usedXhtmlNs = true;
          return { setAttribute() {}, textContent: "", style: {} as CSSStyleDeclaration };
        }
        return { setAttribute() {}, textContent: "" };
      },
    } as unknown as Document;

    const xmlHighlight = highlightElementInPage("#xml-item", "XML Node", xmlDocWithBody);
    assert.deepEqual(xmlHighlight, { found: true, tagName: "rect" });
    assert.equal(usedXhtmlNs, true);
    assert.equal(appendedBanner, true);

    // 3. Trusted Types CSP fallback when DOMParser.parseFromString throws TypeError
    const g = globalThis as Record<string, unknown>;
    const prevDomParser = g.DOMParser;
    try {
      g.DOMParser = class ThrowingTrustedTypesDomParser {
        parseFromString() {
          throw new TypeError("This document requires 'TrustedHTML' assignment.");
        }
      };
      const signals = extractSsrSignalsFromRawHtml(
        '<!doctype html><html><head><title>TT Page</title><link rel="canonical" href="https://example.com/tt"></head><body><h1>Safe Title</h1><p>Hello Trusted Types</p></body></html>',
        "https://example.com/tt"
      );
      assert.equal(signals.title, "TT Page");
      assert.equal(signals.canonical, "https://example.com/tt");
      assert.deepEqual(signals.h1Texts, ["Safe Title"]);
    } finally {
      if (prevDomParser === undefined) delete g.DOMParser;
      else g.DOMParser = prevDomParser;
    }

    // 4. Broken-link checker cleanup MUST be guarded by `activeBrokenLinkAbort === abortController`
    const appSrc = fs.readFileSync(path.join(rootDir, "src", "ui", "app.ts"), "utf8");
    assert.match(
      appSrc,
      /if\s*\(\s*activeBrokenLinkAbort\s*===\s*abortController\s*\)\s*\{\s*activeBrokenLinkAbort\s*=\s*null;[\s\S]*?state\.checkingBrokenLinks\s*=\s*false;/,
      "Aborted broken-link runs must not wipe link statuses or clear checkingBrokenLinks owned by a restarted scan"
    );
  });

  it("Round-5 UI/Runtime Regressions: dark-mode .btn-accent contrast, unclipped .section-title pills, clamped popup height, live storage sync, and benign X-Robots-Tag pill tone", () => {
    const css = fs.readFileSync(path.join(rootDir, "src", "ui", "styles.css"), "utf8");
    assert.match(css, /--accent-fg-dark:\s*#0b1120;/);
    assert.match(css, /\.btn-accent\s*\{[\s\S]*?color:\s*var\(--accent-fg\);/);
    assert.match(css, /\.section-title\s*>\s*\.pill,\s*\.section-title\s*>\s*\.filter-group\s*\{\s*flex-shrink:\s*0;/);

    const appSrc = fs.readFileSync(path.join(rootDir, "src", "ui", "app.ts"), "utf8");
    assert.match(appSrc, /syncPopupViewportHeight/, "Popup must adapt to browser-clamped <600px height without double scrollbars or hidden footer");
    assert.match(appSrc, /api\?\.storage\?\.onChanged/, "Popup and Side Panel must sync locale/theme changes live via storage.onChanged");

    const redirSrc = fs.readFileSync(path.join(rootDir, "src", "ui", "tabs", "tab-redirects.ts"), "utf8");
    assert.match(redirSrc, /parsePageAiDirectives\("",\s*"",\s*xRobotsVal\)/, "X-Robots-Tag hop badge must classify permissive vs restrictive directives instead of hardcoding pill-crit");
  });
});
