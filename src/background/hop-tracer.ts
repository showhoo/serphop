/**
 * 3-Layer Lossless HTTP, HSTS, Meta-Refresh, JS-Location & SPA Hop Tracer.
 * Combines observational `webRequest`, `webNavigation`, and `document_start` client signals
 * (solving Firefox Bugzilla #1595621 missing `client_redirect` qualifiers & Chromium SW restarts).
 */
import { isBrowserRestrictedStoreUrl, isHttpUrl } from "../shared/browser-api.js";
import {
  CLIENT_SIGNAL_STITCH_WINDOW_MS,
  IMPORTANT_SEO_HEADERS,
  JS_REDIRECT_MAX_DWELL_MS,
  MAX_HEADER_VALUE_LEN,
  MAX_HOPS_PER_TAB,
} from "../shared/constants.js";
import type {
  ClientRedirectSignal,
  HttpHeaderEntry,
  RedirectHop,
  TabHopSession,
} from "../shared/types.js";
import { SessionStore } from "./session-store.js";

export interface WebRequestBeforeRequestDetails {
  requestId: string;
  url: string;
  method: string;
  tabId: number;
  frameId: number;
  type?: string;
  timeStamp: number;
}

export interface WebRequestSendHeadersDetails {
  requestId: string;
  url: string;
  tabId: number;
  frameId: number;
  timeStamp: number;
  requestHeaders?: Array<{ name: string; value?: string }>;
}

export interface WebRequestHeadersReceivedDetails {
  requestId: string;
  url: string;
  tabId: number;
  frameId: number;
  statusCode: number;
  statusLine?: string;
  timeStamp: number;
  responseHeaders?: Array<{ name: string; value?: string }>;
}

export interface WebRequestRedirectDetails {
  requestId: string;
  url: string;
  redirectUrl: string;
  statusCode: number;
  statusLine?: string;
  tabId: number;
  frameId: number;
  ip?: string;
  fromCache: boolean;
  timeStamp: number;
  responseHeaders?: Array<{ name: string; value?: string }>;
}

export interface WebRequestCompletedDetails {
  requestId: string;
  url: string;
  statusCode: number;
  statusLine?: string;
  tabId: number;
  frameId: number;
  ip?: string;
  fromCache: boolean;
  timeStamp: number;
  responseHeaders?: Array<{ name: string; value?: string }>;
}

export interface WebRequestErrorDetails {
  requestId: string;
  url: string;
  error: string;
  tabId: number;
  frameId: number;
  fromCache?: boolean;
  timeStamp: number;
}

export interface WebNavCommittedDetails {
  tabId: number;
  frameId: number;
  url: string;
  transitionType?: string;
  transitionQualifiers?: string[];
  timeStamp: number;
}

export interface WebNavHistoryDetails {
  tabId: number;
  frameId: number;
  url: string;
  timeStamp: number;
}

const IMPORTANT_HEADER_SET = new Set<string>(IMPORTANT_SEO_HEADERS);

function sanitizeHeaderList(raw?: Array<{ name: string; value?: string }>): HttpHeaderEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((h) => {
    const rawVal = h.value ?? "";
    const truncatedVal =
      rawVal.length > MAX_HEADER_VALUE_LEN
        ? rawVal.slice(0, MAX_HEADER_VALUE_LEN) + "…"
        : rawVal;
    return {
      name: h.name,
      value: truncatedVal,
    };
  });
}

function extractImportantHeaders(headers: HttpHeaderEntry[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const h of headers) {
    const lower = h.name.toLowerCase();
    if (!IMPORTANT_HEADER_SET.has(lower)) continue;
    if (map[lower]) {
      const sep = lower === "x-robots-tag" ? "; " : ", ";
      map[lower] = `${map[lower]}${sep}${h.value}`;
    } else {
      map[lower] = h.value;
    }
  }
  return map;
}

function urlsEquivalentIgnoreHash(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  try {
    const ua = new URL(a);
    const ub = new URL(b);
    ua.hash = "";
    ub.hash = "";
    return ua.href === ub.href;
  } catch {
    return a === b;
  }
}

/**
 * Distinguishes synthetic browser-internal `307 Internal Redirect` (HSTS / HTTPS-Upgrades)
 * from genuine server-configured 307 temporary redirects.
 */
export function detectHstsBrowserUpgrade(
  statusCode: number,
  fromUrl: string,
  redirectUrl: string,
  headers: HttpHeaderEntry[]
): boolean {
  if (statusCode !== 307) return false;

  for (const h of headers) {
    if (h.name.toLowerCase() === "non-authoritative-reason") {
      if (/hsts|httpsupgrades|dns/i.test(h.value)) {
        return true;
      }
    }
  }

  try {
    const uFrom = new URL(fromUrl);
    const uTo = new URL(redirectUrl);
    const isSameHostHttpToHttps =
      uFrom.protocol === "http:" &&
      uTo.protocol === "https:" &&
      uFrom.host.toLowerCase() === uTo.host.toLowerCase() &&
      uFrom.pathname + uFrom.search === uTo.pathname + uTo.search;

    if (!isSameHostHttpToHttps) return false;

    const hasAuthoritativeServerHeaders = headers.some((h) => {
      const n = h.name.toLowerCase();
      return n === "server" || n === "date" || n === "set-cookie" || n === "strict-transport-security";
    });
    return !hasAuthoritativeServerHeaders;
  } catch {
    return false;
  }
}

function appendHopWithCap(session: TabHopSession, hop: RedirectHop): void {
  if (session.hops.length >= MAX_HOPS_PER_TAB) {
    session.truncated = true;
    // Preserve first 19 hops and update last slot with terminal state
    if (hop.kind === "final" || hop.kind === "error") {
      hop.index = MAX_HOPS_PER_TAB - 1;
      session.hops[MAX_HOPS_PER_TAB - 1] = hop;
    }
    return;
  }
  hop.index = session.hops.length;
  session.hops.push(hop);
}

function reindexHops(hops: RedirectHop[]): void {
  for (let i = 0; i < hops.length; i++) {
    hops[i]!.index = i;
  }
}

function sumHopLatency(hops: RedirectHop[]): number {
  let sum = 0;
  for (const h of hops) {
    sum += Math.max(0, h.latencyMs || 0);
  }
  return Math.round(sum);
}

export class HopTracer {
  private readonly store: SessionStore;
  private readonly onSessionUpdated?: (tabId: number, session: TabHopSession | null) => void | Promise<void>;

  constructor(
    store: SessionStore,
    onSessionUpdated?: (tabId: number, session: TabHopSession | null) => void | Promise<void>
  ) {
    this.store = store;
    this.onSessionUpdated = onSessionUpdated;
  }

  private async notify(tabId: number, session: TabHopSession | null): Promise<void> {
    if (this.onSessionUpdated) {
      await this.onSessionUpdated(tabId, session);
    }
  }

  public async handleBeforeRequest(details: WebRequestBeforeRequestDetails): Promise<TabHopSession | null> {
    if (details.tabId < 0 || details.frameId !== 0 || !isHttpUrl(details.url)) {
      return null;
    }

    const updated = await this.store.enqueueTabMutation(details.tabId, (prev) => {
      const now = details.timeStamp || Date.now();

      // Case 1: Same requestId continuing an HTTP 301/302/307/308 redirect chain
      if (prev?.activeRequest && prev.activeRequest.requestId === details.requestId) {
        prev.activeRequest.url = details.url;
        prev.activeRequest.lastHopStartedAt = now;
        prev.currentUrl = details.url;
        prev.updatedAt = now;
        return prev;
      }

      // Case 2: Cross-request redirect continuation (e.g. browser HSTS upgrade spawning a new requestId)
      const lastHop = prev?.hops[prev.hops.length - 1];
      if (
        prev &&
        lastHop &&
        (lastHop.kind === "server_redirect" || lastHop.kind === "hsts_upgrade") &&
        urlsEquivalentIgnoreHash(lastHop.targetUrl, details.url) &&
        Math.abs(now - prev.updatedAt) < 4000
      ) {
        prev.activeRequest = {
          requestId: details.requestId,
          url: details.url,
          method: details.method || "GET",
          startedAt: now,
          lastHopStartedAt: now,
        };
        prev.currentUrl = details.url;
        prev.updatedAt = now;
        return prev;
      }

      // Case 3: Pending Client Redirect Signal (<meta http-equiv="refresh"> or short-dwell unactivated JS redirect)
      if (prev?.pendingClientSignal) {
        const sig = prev.pendingClientSignal;
        const maxWindow = sig.kind === "meta" ? 30000 : CLIENT_SIGNAL_STITCH_WINDOW_MS;
        const targetMatches =
          !sig.targetUrl || urlsEquivalentIgnoreHash(sig.targetUrl, details.url);
        if (!sig.userActivated && targetMatches && Math.abs(now - sig.timestamp) <= maxWindow) {
          const clientHop: RedirectHop = {
            index: prev.hops.length,
            requestId: `client-${sig.kind}-${Math.round(now)}`,
            kind: sig.kind === "meta" ? "meta_refresh" : "js_redirect",
            url: sig.fromUrl || prev.currentUrl,
            targetUrl: details.url,
            method: "CLIENT",
            statusCode: 0,
            fromCache: false,
            isHstsUpgrade: false,
            startedAt: sig.timestamp,
            endedAt: now,
            latencyMs: sig.dwellMs ?? Math.max(0, Math.round(now - sig.timestamp)),
            responseHeaders: [],
            importantHeaders: {},
            metaRefreshDelaySec: sig.delaySec,
            dwellMs: sig.dwellMs,
          };
          appendHopWithCap(prev, clientHop);
          prev.pendingClientSignal = undefined;
          prev.htmlNoindex = undefined;
          prev.activeRequest = {
            requestId: details.requestId,
            url: details.url,
            method: details.method || "GET",
            startedAt: now,
            lastHopStartedAt: now,
          };
          prev.currentUrl = details.url;
          prev.totalLatencyMs = sumHopLatency(prev.hops);
          prev.updatedAt = now;
          return prev;
        }
      }

      // Case 4: Brand-new top-level navigation (save previous completed chain briefly for late IPC client_redirect stitching)
      const previousChain =
        prev && prev.hops.length > 0
          ? {
              url: prev.currentUrl,
              hops: prev.hops.slice(0, MAX_HOPS_PER_TAB),
              completedAt: prev.updatedAt,
            }
          : undefined;

      const fresh: TabHopSession = {
        tabId: details.tabId,
        initialUrl: details.url,
        currentUrl: details.url,
        hops: [],
        truncated: false,
        totalLatencyMs: 0,
        updatedAt: now,
        spaNavCount: 0,
        previousChain,
        activeRequest: {
          requestId: details.requestId,
          url: details.url,
          method: details.method || "GET",
          startedAt: now,
          lastHopStartedAt: now,
        },
      };
      return fresh;
    });

    return updated;
  }

  public async handleBeforeSendHeaders(details: WebRequestSendHeadersDetails): Promise<void> {
    if (details.tabId < 0 || details.frameId !== 0 || !isHttpUrl(details.url)) return;

    await this.store.enqueueTabMutation(details.tabId, (prev) => {
      if (!prev) return prev;
      const sanitized = sanitizeHeaderList(details.requestHeaders);
      if (prev.activeRequest && prev.activeRequest.requestId === details.requestId) {
        prev.activeRequest.requestHeaders = sanitized;
      }
      return prev;
    });
  }

  public async handleHeadersReceived(details: WebRequestHeadersReceivedDetails): Promise<void> {
    if (details.tabId < 0 || details.frameId !== 0 || !isHttpUrl(details.url)) return;

    await this.store.enqueueTabMutation(details.tabId, (prev) => {
      if (!prev) return prev;
      const sanitized = sanitizeHeaderList(details.responseHeaders);
      if (!prev.activeRequest || prev.activeRequest.requestId !== details.requestId) {
        prev.activeRequest = {
          requestId: details.requestId,
          url: details.url,
          method: "GET",
          startedAt: details.timeStamp,
          lastHopStartedAt: details.timeStamp,
        };
      }
      prev.activeRequest.lastResponseHeaders = sanitized;
      prev.activeRequest.lastStatusCode = details.statusCode;
      prev.activeRequest.lastStatusLine = details.statusLine;
      return prev;
    });
  }

  public async handleBeforeRedirect(details: WebRequestRedirectDetails): Promise<TabHopSession | null> {
    if (details.tabId < 0 || details.frameId !== 0 || !isHttpUrl(details.url)) return null;

    const updated = await this.store.enqueueTabMutation(details.tabId, (prev) => {
      const now = details.timeStamp || Date.now();
      const session: TabHopSession = prev ?? {
        tabId: details.tabId,
        initialUrl: details.url,
        currentUrl: details.redirectUrl,
        hops: [],
        truncated: false,
        totalLatencyMs: 0,
        updatedAt: now,
        spaNavCount: 0,
      };

      const directHeaders = sanitizeHeaderList(details.responseHeaders);
      const effectiveHeaders =
        directHeaders.length > 0
          ? directHeaders
          : session.activeRequest?.requestId === details.requestId
            ? session.activeRequest.lastResponseHeaders ?? []
            : [];

      const hopStart =
        session.activeRequest?.requestId === details.requestId
          ? session.activeRequest.lastHopStartedAt
          : now;
      const latencyMs = Math.max(0, Math.round(now - hopStart));
      const isHsts = detectHstsBrowserUpgrade(
        details.statusCode,
        details.url,
        details.redirectUrl,
        effectiveHeaders
      );

      const hop: RedirectHop = {
        index: session.hops.length,
        requestId: details.requestId,
        kind: isHsts ? "hsts_upgrade" : "server_redirect",
        url: details.url,
        targetUrl: details.redirectUrl,
        method: session.activeRequest?.method ?? "GET",
        statusCode: details.statusCode,
        statusLine: details.statusLine ?? session.activeRequest?.lastStatusLine,
        ip: details.ip,
        fromCache: Boolean(details.fromCache),
        isHstsUpgrade: isHsts,
        startedAt: hopStart,
        endedAt: now,
        latencyMs,
        responseHeaders: effectiveHeaders,
        requestHeaders: session.activeRequest?.requestHeaders,
        importantHeaders: extractImportantHeaders(effectiveHeaders),
      };

      appendHopWithCap(session, hop);
      session.currentUrl = details.redirectUrl;
      session.totalLatencyMs = sumHopLatency(session.hops);
      session.updatedAt = now;

      session.activeRequest = {
        requestId: details.requestId,
        url: details.redirectUrl,
        method: session.activeRequest?.method ?? "GET",
        startedAt: session.activeRequest?.startedAt ?? hopStart,
        lastHopStartedAt: now,
      };

      return session;
    });

    await this.notify(details.tabId, updated);
    return updated;
  }

  public async handleCompleted(details: WebRequestCompletedDetails): Promise<TabHopSession | null> {
    if (details.tabId < 0 || details.frameId !== 0 || !isHttpUrl(details.url)) return null;

    const updated = await this.store.enqueueTabMutation(details.tabId, (prev) => {
      const now = details.timeStamp || Date.now();
      const session: TabHopSession = prev ?? {
        tabId: details.tabId,
        initialUrl: details.url,
        currentUrl: details.url,
        hops: [],
        truncated: false,
        totalLatencyMs: 0,
        updatedAt: now,
        spaNavCount: 0,
      };

      const directHeaders = sanitizeHeaderList(details.responseHeaders);
      const effectiveHeaders =
        directHeaders.length > 0
          ? directHeaders
          : session.activeRequest?.requestId === details.requestId
            ? session.activeRequest.lastResponseHeaders ?? []
            : [];

      const hopStart =
        session.activeRequest?.requestId === details.requestId
          ? session.activeRequest.lastHopStartedAt
          : now;
      const latencyMs = Math.max(0, Math.round(now - hopStart));

      const finalHop: RedirectHop = {
        index: session.hops.length,
        requestId: details.requestId,
        kind: "final",
        url: details.url,
        method: session.activeRequest?.method ?? "GET",
        statusCode: details.statusCode,
        statusLine: details.statusLine ?? session.activeRequest?.lastStatusLine,
        ip: details.ip,
        fromCache: Boolean(details.fromCache),
        isHstsUpgrade: false,
        startedAt: hopStart,
        endedAt: now,
        latencyMs,
        responseHeaders: effectiveHeaders,
        requestHeaders: session.activeRequest?.requestHeaders,
        importantHeaders: extractImportantHeaders(effectiveHeaders),
      };

      appendHopWithCap(session, finalHop);
      session.currentUrl = details.url;
      session.activeRequest = undefined;
      session.totalLatencyMs = sumHopLatency(session.hops);
      session.updatedAt = now;
      return session;
    });

    await this.notify(details.tabId, updated);
    return updated;
  }

  public async handleErrorOccurred(details: WebRequestErrorDetails): Promise<TabHopSession | null> {
    if (details.tabId < 0 || details.frameId !== 0 || !isHttpUrl(details.url)) return null;
    if (details.error === "net::ERR_ABORTED" || details.error === "NS_BINDING_ABORTED") {
      return null;
    }

    const updated = await this.store.enqueueTabMutation(details.tabId, (prev) => {
      const now = details.timeStamp || Date.now();
      const session: TabHopSession = prev ?? {
        tabId: details.tabId,
        initialUrl: details.url,
        currentUrl: details.url,
        hops: [],
        truncated: false,
        totalLatencyMs: 0,
        updatedAt: now,
        spaNavCount: 0,
      };

      const hopStart = session.activeRequest?.lastHopStartedAt ?? now;
      const errHop: RedirectHop = {
        index: session.hops.length,
        requestId: details.requestId,
        kind: "error",
        url: details.url,
        method: session.activeRequest?.method ?? "GET",
        statusCode: 0,
        fromCache: Boolean(details.fromCache),
        isHstsUpgrade: false,
        startedAt: hopStart,
        endedAt: now,
        latencyMs: Math.max(0, Math.round(now - hopStart)),
        responseHeaders: [],
        importantHeaders: {},
        errorText: details.error,
      };

      appendHopWithCap(session, errHop);
      session.currentUrl = details.url;
      session.activeRequest = undefined;
      session.totalLatencyMs = sumHopLatency(session.hops);
      session.updatedAt = now;
      return session;
    });

    await this.notify(details.tabId, updated);
    return updated;
  }

  /**
   * Processes `CLIENT_REDIRECT_SIGNAL` from `content-probe.js` (solving Firefox Bugzilla #1595621).
   * Supports both arrival orders:
   *  A) Signal arrives BEFORE next navigation's `onBeforeRequest` -> stored as `pendingClientSignal`
   *  B) Signal arrives slightly AFTER `onBeforeRequest` -> retroactively stitches `previousChain`!
   */
  public async handleClientRedirectSignal(
    tabId: number,
    signal: ClientRedirectSignal
  ): Promise<TabHopSession | null> {
    if (tabId < 0 || signal.userActivated) return null;
    if (signal.kind === "js" && (signal.dwellMs ?? 0) >= JS_REDIRECT_MAX_DWELL_MS) {
      return null;
    }

    const updated = await this.store.enqueueTabMutation(tabId, (prev) => {
      if (!prev) return prev;

      // Order B: Navigation already began and stored previousChain matching signal.fromUrl
      const hasClientHopAlready = prev.hops.some(
        (h) =>
          (h.kind === "js_redirect" || h.kind === "meta_refresh") &&
          urlsEquivalentIgnoreHash(h.url, signal.fromUrl)
      );

      const targetMatches =
        !signal.targetUrl ||
        urlsEquivalentIgnoreHash(signal.targetUrl, prev.initialUrl || prev.currentUrl);

      if (
        !hasClientHopAlready &&
        targetMatches &&
        prev.previousChain &&
        urlsEquivalentIgnoreHash(prev.previousChain.url, signal.fromUrl) &&
        !urlsEquivalentIgnoreHash(prev.currentUrl, signal.fromUrl) &&
        Math.abs(signal.timestamp - prev.previousChain.completedAt) <= CLIENT_SIGNAL_STITCH_WINDOW_MS
      ) {
        const clientHop: RedirectHop = {
          index: 0,
          requestId: `client-${signal.kind}-${Math.round(signal.timestamp)}`,
          kind: signal.kind === "meta" ? "meta_refresh" : "js_redirect",
          url: signal.fromUrl,
          targetUrl: prev.initialUrl || prev.currentUrl,
          method: "CLIENT",
          statusCode: 0,
          fromCache: false,
          isHstsUpgrade: false,
          startedAt: prev.previousChain.completedAt,
          endedAt: signal.timestamp,
          latencyMs: signal.dwellMs ?? Math.max(0, Math.round(signal.timestamp - prev.previousChain.completedAt)),
          responseHeaders: [],
          importantHeaders: {},
          metaRefreshDelaySec: signal.delaySec,
          dwellMs: signal.dwellMs,
        };

        const merged = [...prev.previousChain.hops, clientHop, ...prev.hops];
        if (merged.length > MAX_HOPS_PER_TAB) {
          prev.truncated = true;
          prev.hops = [...merged.slice(0, MAX_HOPS_PER_TAB - 1), merged[merged.length - 1]!];
        } else {
          prev.hops = merged;
        }
        reindexHops(prev.hops);
        prev.initialUrl = prev.hops[0]?.url ?? prev.initialUrl;
        prev.previousChain = undefined;
        prev.totalLatencyMs = sumHopLatency(prev.hops);
        return prev;
      }

      // Order A: Page is still unloading / preparing meta refresh
      prev.pendingClientSignal = signal;
      return prev;
    });

    await this.notify(tabId, updated);
    return updated;
  }

  public async handleCommitted(details: WebNavCommittedDetails): Promise<TabHopSession | null> {
    if (details.tabId < 0 || details.frameId !== 0) return null;

    if (!isHttpUrl(details.url) || isBrowserRestrictedStoreUrl(details.url)) {
      if (details.url === "about:blank") return null;
      await this.store.removeTabSession(details.tabId);
      await this.notify(details.tabId, null);
      return null;
    }

    // Chromium also sets transitionQualifiers: ["client_redirect"] on committed navigations
    if (details.transitionQualifiers?.includes("client_redirect")) {
      const updated = await this.store.enqueueTabMutation(details.tabId, (prev) => {
        if (!prev || !prev.previousChain) return prev;
        const alreadyHasClientHop = prev.hops.some(
          (h) => h.kind === "meta_refresh" || h.kind === "js_redirect"
        );
        if (
          !alreadyHasClientHop &&
          !urlsEquivalentIgnoreHash(prev.previousChain.url, details.url) &&
          Math.abs(details.timeStamp - prev.previousChain.completedAt) <= CLIENT_SIGNAL_STITCH_WINDOW_MS
        ) {
          const clientHop: RedirectHop = {
            index: 0,
            requestId: `nav-client-${Math.round(details.timeStamp)}`,
            kind: "js_redirect",
            url: prev.previousChain.url,
            targetUrl: prev.initialUrl || details.url,
            method: "CLIENT",
            statusCode: 0,
            fromCache: false,
            isHstsUpgrade: false,
            startedAt: prev.previousChain.completedAt,
            endedAt: details.timeStamp,
            latencyMs: Math.max(0, Math.round(details.timeStamp - prev.previousChain.completedAt)),
            responseHeaders: [],
            importantHeaders: {},
          };
          const merged = [...prev.previousChain.hops, clientHop, ...prev.hops];
          if (merged.length > MAX_HOPS_PER_TAB) {
            prev.truncated = true;
            prev.hops = [...merged.slice(0, MAX_HOPS_PER_TAB - 1), merged[merged.length - 1]!];
          } else {
            prev.hops = merged;
          }
          reindexHops(prev.hops);
          prev.initialUrl = prev.hops[0]?.url ?? prev.initialUrl;
          prev.previousChain = undefined;
          prev.totalLatencyMs = sumHopLatency(prev.hops);
        }
        return prev;
      });
      await this.notify(details.tabId, updated);
      return updated;
    }

    // Browser-initiated navigations (address bar, bookmark, omnibox, history back/forward)
    // must never inherit an optimistic short-dwell pagehide js_redirect from the departing page.
    const isBrowserInitiatedNavigation =
      !details.transitionQualifiers?.includes("client_redirect") &&
      (details.transitionType === "typed" ||
        details.transitionType === "auto_bookmark" ||
        details.transitionType === "generated" ||
        details.transitionType === "keyword" ||
        details.transitionType === "keyword_generated" ||
        Boolean(details.transitionQualifiers?.includes("from_address_bar")) ||
        Boolean(details.transitionQualifiers?.includes("forward_back")));

    // Clear stale session when navigation commits without webRequest (e.g. bfcache back/forward)
    // or unwind optimistic client-redirect stitching when the user initiated a fresh browser navigation.
    let shouldNotify = false;
    let notifySession: TabHopSession | null = null;
    await this.store.enqueueTabMutation(details.tabId, (prev) => {
      if (!prev) return prev;
      if (
        !urlsEquivalentIgnoreHash(prev.currentUrl, details.url) &&
        !urlsEquivalentIgnoreHash(prev.activeRequest?.url, details.url)
      ) {
        shouldNotify = true;
        notifySession = null;
        return null;
      }
      if (isBrowserInitiatedNavigation) {
        prev.previousChain = undefined;
        prev.pendingClientSignal = undefined;
        let lastClientIdx = -1;
        for (let i = prev.hops.length - 1; i >= 0; i--) {
          if (prev.hops[i]!.kind === "js_redirect" || prev.hops[i]!.kind === "meta_refresh") {
            lastClientIdx = i;
            break;
          }
        }
        if (lastClientIdx >= 0) {
          const remaining = prev.hops.slice(lastClientIdx + 1);
          reindexHops(remaining);
          prev.hops = remaining;
          prev.initialUrl = remaining[0]?.url ?? prev.activeRequest?.url ?? details.url;
          prev.totalLatencyMs = sumHopLatency(remaining);
          prev.truncated = false;
          shouldNotify = true;
          notifySession = prev;
        }
      }
      return prev;
    });
    if (shouldNotify) {
      await this.notify(details.tabId, notifySession);
    }

    return null;
  }

  public async handleHistoryStateUpdated(details: WebNavHistoryDetails): Promise<TabHopSession | null> {
    if (details.tabId < 0 || details.frameId !== 0 || !isHttpUrl(details.url)) return null;

    const updated = await this.store.enqueueTabMutation(details.tabId, (prev) => {
      const now = details.timeStamp || Date.now();
      if (!prev) {
        return {
          tabId: details.tabId,
          initialUrl: details.url,
          currentUrl: details.url,
          hops: [
            {
              index: 0,
              requestId: `spa-${Math.round(now)}`,
              kind: "spa_pushstate",
              url: details.url,
              targetUrl: details.url,
              method: "SPA",
              statusCode: 200,
              fromCache: false,
              isHstsUpgrade: false,
              startedAt: now,
              endedAt: now,
              latencyMs: 0,
              responseHeaders: [],
              importantHeaders: {},
            },
          ],
          truncated: false,
          totalLatencyMs: 0,
          updatedAt: now,
          spaNavCount: 1,
        };
      }

      if (prev.currentUrl === details.url) {
        return prev;
      }

      // Evict oldest spa_pushstate hop if session is at MAX_HOPS_PER_TAB so normal SPA browsing
      // never triggers a false-positive "Redirect Loop (> 20 Hops)" truncation alert
      if (prev.hops.length >= MAX_HOPS_PER_TAB) {
        const oldestSpaIdx = prev.hops.findIndex((h) => h.kind === "spa_pushstate");
        if (oldestSpaIdx >= 0) {
          prev.hops.splice(oldestSpaIdx, 1);
          reindexHops(prev.hops);
        }
      }

      const spaHop: RedirectHop = {
        index: prev.hops.length,
        requestId: `spa-${Math.round(now)}`,
        kind: "spa_pushstate",
        url: prev.currentUrl,
        targetUrl: details.url,
        method: "SPA",
        statusCode: 0,
        fromCache: false,
        isHstsUpgrade: false,
        startedAt: now,
        endedAt: now,
        latencyMs: 0,
        responseHeaders: [],
        importantHeaders: {},
      };

      appendHopWithCap(prev, spaHop);
      prev.currentUrl = details.url;
      prev.spaNavCount = (prev.spaNavCount || 0) + 1;
      prev.updatedAt = now;
      return prev;
    });

    await this.notify(details.tabId, updated);
    return updated;
  }

  public async handleHtmlIndexability(
    tabId: number,
    htmlNoindex: boolean,
    forceNotify = false
  ): Promise<TabHopSession | null> {
    if (tabId < 0) return null;
    let changed = false;
    const updated = await this.store.enqueueTabMutation(tabId, (prev) => {
      if (!prev) return prev;
      changed = Boolean(prev.htmlNoindex) !== htmlNoindex;
      prev.htmlNoindex = htmlNoindex;
      return prev;
    });
    if (changed || forceNotify) {
      await this.notify(tabId, updated);
    }
    return updated;
  }
}
