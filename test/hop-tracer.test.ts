import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  detectHeaderConflicts,
  getAuthoritativeHttpHop,
} from "../src/analyzers/header-conflicts.js";
import { computeOverallHealthScore } from "../src/analyzers/scoring.js";
import { computeBadgeDescriptor } from "../src/background/badge.js";
import { HopTracer } from "../src/background/hop-tracer.js";
import { SessionStore } from "../src/background/session-store.js";
import type { StorageAreaLike } from "../src/shared/browser-api.js";
import { BADGE_COLORS } from "../src/shared/constants.js";
import type { DomSeoSnapshot } from "../src/shared/types.js";

function createMemoryStorage(artificialDelayMs = 0): StorageAreaLike {
  const db = new Map<string, unknown>();
  const wait = () =>
    artificialDelayMs > 0
      ? new Promise((r) => setTimeout(r, artificialDelayMs))
      : Promise.resolve();

  return {
    async get(keys) {
      await wait();
      if (keys === null || keys === undefined) {
        return Object.fromEntries(db.entries());
      }
      const list = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
      const out: Record<string, unknown> = {};
      for (const k of list) {
        if (db.has(k)) out[k] = structuredClone(db.get(k));
      }
      return out;
    },
    async set(items) {
      await wait();
      for (const [k, v] of Object.entries(items)) {
        db.set(k, structuredClone(v));
      }
    },
    async remove(keys) {
      await wait();
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) db.delete(k);
    },
  };
}

describe("3-Layer Hop Tracer, Session Concurrency Queue, Dynamic Badge & Header Conflicts", () => {
  it("traces a 3-hop server redirect chain (301 -> 302 -> 200) and computes 301² badge", async () => {
    const store = new SessionStore({ area: createMemoryStorage() });
    const tracer = new HopTracer(store);
    const tabId = 10;

    await tracer.handleBeforeRequest({
      requestId: "req-1",
      url: "http://shop.example.com/old",
      method: "GET",
      tabId,
      frameId: 0,
      timeStamp: 1000,
    });
    await tracer.handleBeforeRedirect({
      requestId: "req-1",
      url: "http://shop.example.com/old",
      redirectUrl: "https://shop.example.com/old",
      statusCode: 301,
      tabId,
      frameId: 0,
      ip: "203.0.113.10",
      fromCache: false,
      timeStamp: 1045,
      responseHeaders: [
        { name: "Server", value: "cloudflare" },
        { name: "Location", value: "https://shop.example.com/old" },
      ],
    });
    await tracer.handleBeforeRedirect({
      requestId: "req-1",
      url: "https://shop.example.com/old",
      redirectUrl: "https://www.example.com/new",
      statusCode: 302,
      tabId,
      frameId: 0,
      ip: "203.0.113.10",
      fromCache: false,
      timeStamp: 1105,
      responseHeaders: [
        { name: "Server", value: "cloudflare" },
        { name: "Location", value: "https://www.example.com/new" },
        { name: "X-Robots-Tag", value: "noarchive" },
      ],
    });
    await tracer.handleCompleted({
      requestId: "req-1",
      url: "https://www.example.com/new",
      statusCode: 200,
      tabId,
      frameId: 0,
      ip: "203.0.113.10",
      fromCache: false,
      timeStamp: 1180,
      responseHeaders: [
        { name: "Content-Type", value: "text/html; charset=utf-8" },
        { name: "Strict-Transport-Security", value: "max-age=31536000" },
      ],
    });

    const session = await store.getTabSession(tabId);
    assert.ok(session);
    assert.equal(session.hops.length, 3);
    assert.equal(session.hops[0]!.statusCode, 301);
    assert.equal(session.hops[0]!.latencyMs, 45);
    assert.equal(session.hops[0]!.isHstsUpgrade, false);
    assert.equal(session.hops[1]!.statusCode, 302);
    assert.equal(session.hops[1]!.latencyMs, 60);
    assert.equal(session.hops[1]!.importantHeaders["x-robots-tag"], "noarchive");
    assert.equal(session.hops[2]!.statusCode, 200);
    assert.equal(session.hops[2]!.latencyMs, 75);
    assert.equal(session.totalLatencyMs, 180);

    const badge = computeBadgeDescriptor(session);
    assert.equal(badge.text, "301²");
    assert.equal(badge.color, BADGE_COLORS.MULTI_HOP);
    assert.ok(badge.text.length <= 4);
  });

  it("distinguishes synthetic 307 HSTS Browser Upgrade from real server 307 redirects", async () => {
    const store = new SessionStore({ area: createMemoryStorage() });
    const tracer = new HopTracer(store);

    await tracer.handleBeforeRequest({
      requestId: "hsts-1",
      url: "http://secure.example.com/docs?q=1",
      method: "GET",
      tabId: 11,
      frameId: 0,
      timeStamp: 2000,
    });
    await tracer.handleBeforeRedirect({
      requestId: "hsts-1",
      url: "http://secure.example.com/docs?q=1",
      redirectUrl: "https://secure.example.com/docs?q=1",
      statusCode: 307,
      tabId: 11,
      frameId: 0,
      fromCache: false,
      timeStamp: 2002,
      responseHeaders: [{ name: "Non-Authoritative-Reason", value: "HSTS" }],
    });
    await tracer.handleCompleted({
      requestId: "hsts-1",
      url: "https://secure.example.com/docs?q=1",
      statusCode: 200,
      tabId: 11,
      frameId: 0,
      fromCache: false,
      timeStamp: 2050,
      responseHeaders: [{ name: "Strict-Transport-Security", value: "max-age=63072000" }],
    });

    const session = await store.getTabSession(11);
    assert.ok(session);
    assert.equal(session.hops[0]!.kind, "hsts_upgrade");
    assert.equal(session.hops[0]!.isHstsUpgrade, true);
  });

  it("stitches Firefox Bugzilla #1595621 unactivated short-dwell JS & Meta redirects in both IPC arrival orders", async () => {
    const store = new SessionStore({ area: createMemoryStorage() });
    const tracer = new HopTracer(store);

    // Order A: Content probe sends CLIENT_REDIRECT_SIGNAL before next navigation's onBeforeRequest
    await tracer.handleBeforeRequest({
      requestId: "r-init",
      url: "https://example.com/gate",
      method: "GET",
      tabId: 21,
      frameId: 0,
      timeStamp: 5000,
    });
    await tracer.handleCompleted({
      requestId: "r-init",
      url: "https://example.com/gate",
      statusCode: 200,
      tabId: 21,
      frameId: 0,
      fromCache: false,
      timeStamp: 5040,
    });

    await tracer.handleClientRedirectSignal(21, {
      kind: "js",
      fromUrl: "https://example.com/gate",
      dwellMs: 180,
      userActivated: false,
      timestamp: 5220,
    });

    await tracer.handleBeforeRequest({
      requestId: "r-dest",
      url: "https://example.com/dashboard",
      method: "GET",
      tabId: 21,
      frameId: 0,
      timeStamp: 5225,
    });
    await tracer.handleCompleted({
      requestId: "r-dest",
      url: "https://example.com/dashboard",
      statusCode: 200,
      tabId: 21,
      frameId: 0,
      fromCache: false,
      timeStamp: 5300,
    });

    const sessionA = await store.getTabSession(21);
    assert.ok(sessionA);
    assert.deepEqual(
      sessionA.hops.map((h) => h.kind),
      ["final", "js_redirect", "final"]
    );
    assert.equal(computeBadgeDescriptor(sessionA).text, "JS");

    // Order B: Network onBeforeRequest arrives 10ms BEFORE renderer pagehide CLIENT_REDIRECT_SIGNAL
    await tracer.handleBeforeRequest({
      requestId: "m-1",
      url: "https://example.com/splash",
      method: "GET",
      tabId: 22,
      frameId: 0,
      timeStamp: 8000,
    });
    await tracer.handleCompleted({
      requestId: "m-1",
      url: "https://example.com/splash",
      statusCode: 200,
      tabId: 22,
      frameId: 0,
      fromCache: false,
      timeStamp: 8050,
    });
    // Next navigation starts at 8300 BEFORE signal arrives at 8312
    await tracer.handleBeforeRequest({
      requestId: "m-2",
      url: "https://example.com/welcome",
      method: "GET",
      tabId: 22,
      frameId: 0,
      timeStamp: 8300,
    });
    await tracer.handleClientRedirectSignal(22, {
      kind: "meta",
      fromUrl: "https://example.com/splash",
      targetUrl: "https://example.com/welcome",
      delaySec: 0,
      userActivated: false,
      timestamp: 8312,
    });
    await tracer.handleCompleted({
      requestId: "m-2",
      url: "https://example.com/welcome",
      statusCode: 200,
      tabId: 22,
      frameId: 0,
      fromCache: false,
      timeStamp: 8390,
    });

    const sessionB = await store.getTabSession(22);
    assert.ok(sessionB);
    assert.deepEqual(
      sessionB.hops.map((h) => h.kind),
      ["final", "meta_refresh", "final"]
    );
    assert.equal(computeBadgeDescriptor(sessionB).text, "META");
  });

  it("serializes concurrent enqueueTabMutation writes without lost hops, enforces 60-tab LRU & 20-hop cap, and encodes badges", async () => {
    const store = new SessionStore({ area: createMemoryStorage(4), maxTabs: 60 });
    const tracer = new HopTracer(store);

    // Fire 22 rapid concurrent redirect events on tab 99 to test both FIFO race safety and 20-hop truncation
    const tasks: Array<Promise<unknown>> = [
      tracer.handleBeforeRequest({
        requestId: "loop-req",
        url: "https://loop.example.com/0",
        method: "GET",
        tabId: 99,
        frameId: 0,
        timeStamp: 100,
      }),
    ];
    for (let i = 0; i < 22; i++) {
      tasks.push(
        tracer.handleBeforeRedirect({
          requestId: "loop-req",
          url: `https://loop.example.com/${i}`,
          redirectUrl: `https://loop.example.com/${i + 1}`,
          statusCode: 301,
          tabId: 99,
          frameId: 0,
          fromCache: false,
          timeStamp: 110 + i * 5,
        })
      );
    }
    tasks.push(
      tracer.handleCompleted({
        requestId: "loop-req",
        url: "https://loop.example.com/22",
        statusCode: 200,
        tabId: 99,
        frameId: 0,
        fromCache: false,
        timeStamp: 300,
      })
    );
    await Promise.all(tasks);

    const loopSession = await store.getTabSession(99);
    assert.ok(loopSession);
    assert.equal(loopSession.hops.length, 20);
    assert.equal(loopSession.truncated, true);
    assert.equal(computeBadgeDescriptor(loopSession).text, "301+");

    // Verify 404 and NOIX badge encodings
    await tracer.handleBeforeRequest({
      requestId: "noix-1",
      url: "https://example.com/staging",
      method: "GET",
      tabId: 100,
      frameId: 0,
      timeStamp: 400,
    });
    await tracer.handleCompleted({
      requestId: "noix-1",
      url: "https://example.com/staging",
      statusCode: 200,
      tabId: 100,
      frameId: 0,
      fromCache: false,
      timeStamp: 430,
      responseHeaders: [{ name: "X-Robots-Tag", value: "noindex, nofollow" }],
    });
    const noixBadge = computeBadgeDescriptor(await store.getTabSession(100));
    assert.equal(noixBadge.text, "NOIX");
    assert.equal(noixBadge.color, BADGE_COLORS.ERROR);

    await tracer.handleBeforeRequest({
      requestId: "err-404",
      url: "https://example.com/missing",
      method: "GET",
      tabId: 101,
      frameId: 0,
      timeStamp: 500,
    });
    await tracer.handleCompleted({
      requestId: "err-404",
      url: "https://example.com/missing",
      statusCode: 404,
      tabId: 101,
      frameId: 0,
      fromCache: false,
      timeStamp: 525,
    });
    assert.equal(computeBadgeDescriptor(await store.getTabSession(101)).text, "404");

    // Populate 65 tabs and verify LRU caps tracked tabs at 60
    for (let t = 200; t < 265; t++) {
      await tracer.handleBeforeRequest({
        requestId: `lru-${t}`,
        url: `https://example.com/tab-${t}`,
        method: "GET",
        tabId: t,
        frameId: 0,
        timeStamp: 1000 + t,
      });
    }
    assert.equal(store.getTrackedTabCount(), 60);
    assert.equal(await store.getTabSession(99), null);
    assert.ok(await store.getTabSession(264));
  });

  it("detects X-Robots-Tag vs HTML meta conflicts and HTTP Link vs HTML canonical mismatches", async () => {
    const store = new SessionStore({ area: createMemoryStorage() });
    const tracer = new HopTracer(store);

    await tracer.handleBeforeRequest({
      requestId: "conf-1",
      url: "https://example.com/product",
      method: "GET",
      tabId: 55,
      frameId: 0,
      timeStamp: 100,
    });
    await tracer.handleCompleted({
      requestId: "conf-1",
      url: "https://example.com/product",
      statusCode: 200,
      tabId: 55,
      frameId: 0,
      fromCache: false,
      timeStamp: 150,
      responseHeaders: [
        { name: "X-Robots-Tag", value: "noindex" },
        { name: "Link", value: '<https://example.com/canon-a>; rel="canonical"' },
        { name: "Cache-Control", value: "no-store, must-revalidate" },
      ],
    });

    const session = await store.getTabSession(55);
    const mockSnapshot = {
      url: "https://example.com/product",
      origin: "https://example.com",
      capturedAt: Date.now(),
      title: "Product",
      titleCount: 1,
      titleLength: 7,
      titlePixelWidth: 70,
      metaDescription: "Desc",
      metaDescriptionCount: 1,
      metaDescriptionLength: 4,
      metaDescriptionPixelWidth: 30,
      canonical: "https://example.com/canon-b",
      canonicalCount: 1,
      metaRobots: "index, follow",
      metaGooglebot: "",
      metaRefresh: null,
      viewport: "width=device-width",
      charset: "UTF-8",
      lang: "en",
      hreflangs: [],
      headings: [],
      headingCounts: {},
      links: [],
      linkCounts: { total: 0, internal: 0, external: 0, nofollow: 0, sponsored: 0, ugc: 0, emptyAnchor: 0, jsPseudo: 0 },
      images: [],
      imageCounts: { total: 0, missingAlt: 0, decorative: 0, oversized: 0, lazyAboveFold: 0, legacyFormat: 0 },
      social: { og: {}, twitter: {} },
      jsonLdBlocks: [],
      visibleWordCount: 100,
      cwv: { ttfbMs: 50, lcpMs: 800, lcpSelector: null, clsScore: 0, clsSelector: null, inpMs: null, inpSelector: null, collectedAt: Date.now() },
    } satisfies DomSeoSnapshot;

    const conflicts = detectHeaderConflicts(session, mockSnapshot);
    const ids = conflicts.map((c) => c.id);
    assert.ok(ids.includes("x-robots-noindex-conflict"));
    assert.ok(ids.includes("dual-canonical-mismatch"));
    assert.ok(ids.includes("missing-hsts"));
    assert.ok(ids.includes("cache-control-no-store"));
  });

  it("preserves authoritative HTTP status, X-Robots-Tag & Link headers across SPA pushState hops and resets sticky htmlNoindex", async () => {
    const store = new SessionStore({ area: createMemoryStorage() });
    const tracer = new HopTracer(store);
    const tabId = 77;

    await tracer.handleBeforeRequest({
      requestId: "spa-doc-1",
      url: "https://app.example.com/login",
      method: "GET",
      tabId,
      frameId: 0,
      timeStamp: 1000,
    });
    await tracer.handleCompleted({
      requestId: "spa-doc-1",
      url: "https://app.example.com/login",
      statusCode: 200,
      tabId,
      frameId: 0,
      fromCache: false,
      timeStamp: 1040,
      responseHeaders: [
        { name: "Strict-Transport-Security", value: "max-age=31536000" },
        { name: "Link", value: '<https://app.example.com/login>; rel="canonical"' },
      ],
    });

    // Initial view /login has <meta name="robots" content="noindex"> -> badge must turn red NOIX
    await tracer.handleHtmlIndexability(tabId, true, false);
    let session = await store.getTabSession(tabId);
    assert.equal(computeBadgeDescriptor(session).text, "NOIX");

    // User navigates inside SPA via history.pushState to /pricing (which removes noindex!)
    await tracer.handleHistoryStateUpdated({
      tabId,
      frameId: 0,
      url: "https://app.example.com/pricing",
      timeStamp: 2000,
    });
    await tracer.handleHtmlIndexability(tabId, false, true);

    session = await store.getTabSession(tabId);
    assert.ok(session);
    assert.equal(session.htmlNoindex, false);
    assert.equal(session.hops[session.hops.length - 1]!.kind, "spa_pushstate");

    // Sticky NOIX badge must clear back to 200 OK!
    const clearedBadge = computeBadgeDescriptor(session);
    assert.equal(clearedBadge.text, "200");
    assert.equal(clearedBadge.color, BADGE_COLORS.OK);
    assert.ok(clearedBadge.title.includes("SPA ×1"));

    // Authoritative HTTP hop must still point to the HTTP 200 document response, NOT the statusCode=0 spa_pushstate hop
    const authHop = getAuthoritativeHttpHop(session);
    assert.ok(authHop);
    assert.equal(authHop.kind, "final");
    assert.equal(authHop.statusCode, 200);
    assert.ok(authHop.importantHeaders["link"]?.includes("rel=\"canonical\""));

    // Simulate 25 additional SPA pushState transitions: must NOT trigger false-positive Redirect Loop truncation!
    for (let i = 1; i <= 25; i++) {
      await tracer.handleHistoryStateUpdated({
        tabId,
        frameId: 0,
        url: `https://app.example.com/route-${i}`,
        timeStamp: 2100 + i * 10,
      });
    }
    session = await store.getTabSession(tabId);
    assert.ok(session);
    assert.equal(session.truncated, false, "SPA pushState navigation must never trigger redirect loop truncation");
    assert.equal(getAuthoritativeHttpHop(session)?.statusCode, 200);

    // Also verify HTTP 404 document + SPA pushState still reports HTTP 404 error in health score & badge!
    const tab404 = 78;
    await tracer.handleBeforeRequest({
      requestId: "spa-404",
      url: "https://app.example.com/missing-shell",
      method: "GET",
      tabId: tab404,
      frameId: 0,
      timeStamp: 3000,
    });
    await tracer.handleCompleted({
      requestId: "spa-404",
      url: "https://app.example.com/missing-shell",
      statusCode: 404,
      tabId: tab404,
      frameId: 0,
      fromCache: false,
      timeStamp: 3030,
      responseHeaders: [{ name: "X-Robots-Tag", value: "noindex" }],
    });
    await tracer.handleHistoryStateUpdated({
      tabId: tab404,
      frameId: 0,
      url: "https://app.example.com/missing-shell/step2",
      timeStamp: 3200,
    });
    const session404 = await store.getTabSession(tab404);
    assert.equal(computeBadgeDescriptor(session404).text, "404");
    const health404 = computeOverallHealthScore({
      session: session404,
      snapshot: null,
      headerIssues: detectHeaderConflicts(session404, null),
      ssrDiff: null,
      geo: null,
    });
    assert.equal(health404.indexable, false);
    assert.ok(health404.issues.some((i) => i.id === "http-error-status"));
  });
});
