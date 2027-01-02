/**
 * `document_start` Content Probe (`src/content/content-probe.ts`).
 * - Captures Live Core Web Vitals (`TTFB`, `LCP`, `CLS`, `INP` + offending CSS selectors) via buffered `PerformanceObserver`
 * - Detects `<meta http-equiv="refresh">` and unactivated `< 5000ms` dwell-time JS redirects (solving Firefox Bugzilla #1595621)
 * - Responds to Popup/Sidebar requests for On-Page DOM SEO extraction, SSR vs CSR Diff, and Element Highlighting
 */
import { JS_REDIRECT_MAX_DWELL_MS } from "../shared/constants.js";
import type { ClientRedirectSignal, CwvMetrics, SsrFetchMode } from "../shared/types.js";
import { extractDomSeoSnapshot, parseMetaRefreshContent } from "./dom-extractor.js";
import { buildUniqueSelector, highlightElementInPage } from "./element-highlighter.js";
import { computeSsrCsrDiff } from "./ssr-differ.js";

export { parseMetaRefreshContent };

// deno-lint-ignore no-explicit-any
type AnyGlobal = Record<string, any>;

function getExtRuntime(): AnyGlobal | null {
  const g = globalThis as AnyGlobal;
  if (g.browser?.runtime) return g.browser as AnyGlobal;
  if (g.chrome?.runtime) return g.chrome as AnyGlobal;
  return null;
}

function sendBgMessage(msg: Record<string, unknown>): Promise<AnyGlobal> {
  const ext = getExtRuntime();
  if (!ext?.runtime?.sendMessage) {
    return Promise.resolve({ ok: false });
  }
  try {
    const p = ext.runtime.sendMessage(msg);
    if (p && typeof p.then === "function") {
      return p.catch(() => ({ ok: false }));
    }
  } catch {
    // Ignore context invalidated
  }
  return Promise.resolve({ ok: false });
}

function bootstrapProbe(): void {
  const g = globalThis as AnyGlobal;
  if (g.__SERPHOP_PROBE_ACTIVE__) return;
  g.__SERPHOP_PROBE_ACTIVE__ = true;

  let arrivalWallTime = Date.now();
  let hadUserInteraction = false;
  let clientSignalSent = false;
  let spaSettleTimer: ReturnType<typeof setTimeout> | null = null;

  const cwvState: CwvMetrics = {
    ttfbMs: null,
    lcpMs: null,
    lcpSelector: null,
    clsScore: null,
    clsSelector: null,
    inpMs: null,
    inpSelector: null,
    collectedAt: Date.now(),
  };

  // Track user activation passively (pointer, mobile touch, keyboard, and trusted click)
  // so genuine user navigation is never misclassified as an automatic JS redirect, while
  // untrusted synthetic script `.click()` redirects (`ev.isTrusted === false`) are still caught.
  const markInteracted = (ev: Event) => {
    if (ev.isTrusted) {
      hadUserInteraction = true;
    }
  };
  window.addEventListener("pointerdown", markInteracted, { capture: true, passive: true });
  window.addEventListener("touchstart", markInteracted, { capture: true, passive: true });
  window.addEventListener("keydown", markInteracted, { capture: true, passive: true });
  window.addEventListener("click", markInteracted, { capture: true, passive: true });

  function isUserActivatedNow(): boolean {
    if (hadUserInteraction) return true;
    const ua = (navigator as AnyGlobal).userActivation;
    return Boolean(ua?.isActive || ua?.hasBeenActive);
  }

  // 1. PerformanceObserver hooks for TTFB, LCP, CLS, INP
  if (typeof PerformanceObserver === "function") {
    const supported = PerformanceObserver.supportedEntryTypes ?? [];

    if (supported.includes("navigation")) {
      try {
        const navObs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const navEntry = entry as PerformanceNavigationTiming;
            if (typeof navEntry.responseStart === "number" && navEntry.responseStart >= 0) {
              cwvState.ttfbMs = Math.round(navEntry.responseStart);
              cwvState.collectedAt = Date.now();
            }
          }
        });
        navObs.observe({ type: "navigation", buffered: true });
      } catch {
        // Ignore
      }
    }

    if (supported.includes("largest-contentful-paint")) {
      try {
        const lcpObs = new PerformanceObserver((list) => {
          const entries = list.getEntries();
          const last = entries[entries.length - 1] as AnyGlobal | undefined;
          if (last) {
            cwvState.lcpMs = Math.round(last.startTime);
            if (last.element instanceof Element) {
              cwvState.lcpSelector = buildUniqueSelector(last.element);
            }
            cwvState.collectedAt = Date.now();
          }
        });
        lcpObs.observe({ type: "largest-contentful-paint", buffered: true });
      } catch {
        // Ignore
      }
    }

    if (supported.includes("layout-shift")) {
      let cumulativeCls = 0;
      let largestSingleShift = 0;
      try {
        const clsObs = new PerformanceObserver((list) => {
          for (const rawEntry of list.getEntries()) {
            const entry = rawEntry as AnyGlobal;
            if (entry.hadRecentInput) continue;
            const val = typeof entry.value === "number" ? entry.value : 0;
            cumulativeCls += val;
            cwvState.clsScore = Number(cumulativeCls.toFixed(4));
            if (val >= largestSingleShift && Array.isArray(entry.sources) && entry.sources[0]?.node instanceof Element) {
              largestSingleShift = val;
              cwvState.clsSelector = buildUniqueSelector(entry.sources[0].node);
            }
            cwvState.collectedAt = Date.now();
          }
        });
        clsObs.observe({ type: "layout-shift", buffered: true });
      } catch {
        // Ignore
      }
    }

    if (supported.includes("event")) {
      const interactions = new Map<number, { duration: number; selector: string | null }>();
      try {
        const inpObs = new PerformanceObserver((list) => {
          for (const rawEntry of list.getEntries()) {
            const entry = rawEntry as AnyGlobal;
            const interactionId = Number(entry.interactionId || 0);
            if (interactionId <= 0) continue;
            const dur = Math.round(Number(entry.duration || 0));
            const prev = interactions.get(interactionId);
            if (!prev || dur > prev.duration) {
              const sel = entry.target instanceof Element ? buildUniqueSelector(entry.target) : prev?.selector ?? null;
              interactions.set(interactionId, { duration: dur, selector: sel });
            }
          }
          if (interactions.size > 0) {
            const sorted = Array.from(interactions.values()).sort((a, b) => b.duration - a.duration);
            const p98Idx = Math.min(sorted.length - 1, Math.floor(sorted.length / 50));
            const picked = sorted[p98Idx]!;
            cwvState.inpMs = picked.duration;
            cwvState.inpSelector = picked.selector;
            cwvState.collectedAt = Date.now();
          }
        });
        inpObs.observe({ type: "event", buffered: true, durationThreshold: 16 } as PerformanceObserverInit);
      } catch {
        // Ignore
      }
    }
  }

  function reportHtmlIndexability(fromSpa: boolean): void {
    const robotsText = [
      ...Array.from(document.querySelectorAll('meta[name="robots" i]')),
      ...Array.from(document.querySelectorAll('meta[name="googlebot" i]')),
    ]
      .map((el) => (el.getAttribute("content") ?? "").trim())
      .filter(Boolean)
      .join(", ");
    const htmlNoindex = /(?:^|[\s,;:])(?:noindex|none)(?:$|[\s,;])/i.test(robotsText);
    void sendBgMessage({
      type: "SERPHOP_HTML_INDEXABILITY",
      htmlNoindex: Boolean(htmlNoindex),
      fromSpa,
    });
  }

  // 2. Meta Refresh & HTML Indexability scan on DOMContentLoaded
  function inspectInitialDomHead(): void {
    const metaRefresh = document.querySelector('meta[http-equiv="refresh" i]');
    if (metaRefresh && !clientSignalSent) {
      const content = metaRefresh.getAttribute("content") ?? "";
      const parsed = parseMetaRefreshContent(content, location.href);
      if (parsed && parsed.targetUrl && parsed.delaySec <= 15) {
        clientSignalSent = true;
        const signal: ClientRedirectSignal = {
          kind: "meta",
          fromUrl: location.href,
          targetUrl: parsed.targetUrl,
          delaySec: parsed.delaySec,
          userActivated: false,
          timestamp: Date.now(),
        };
        void sendBgMessage({ type: "CLIENT_REDIRECT_SIGNAL", payload: signal });
      }
    }

    reportHtmlIndexability(false);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", inspectInitialDomHead, { once: true });
  } else {
    inspectInitialDomHead();
  }

  // 3. Unactivated Short-Dwell JS Redirect Detector (< 5000ms) on pagehide
  window.addEventListener(
    "pagehide",
    () => {
      if (clientSignalSent) return;
      const dwellMs = Date.now() - arrivalWallTime;
      if (dwellMs < JS_REDIRECT_MAX_DWELL_MS && !isUserActivatedNow()) {
        clientSignalSent = true;
        const signal: ClientRedirectSignal = {
          kind: "js",
          fromUrl: location.href,
          dwellMs,
          userActivated: false,
          timestamp: Date.now(),
        };
        void sendBgMessage({ type: "CLIENT_REDIRECT_SIGNAL", payload: signal });
      }
    },
    { capture: true }
  );

  // 4. Runtime Message Listener for Popup / Sidebar UI
  const ext = getExtRuntime();
  if (ext?.runtime?.onMessage) {
    const handleIncoming = async (message: AnyGlobal) => {
      const type = message?.type;

      if (type === "SERPHOP_EXTRACT_DOM") {
        // Fallback TTFB read from performance.getEntriesByType("navigation") if observer hasn't fired yet
        if (cwvState.ttfbMs === null && typeof performance?.getEntriesByType === "function") {
          const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
          if (nav && nav.responseStart > 0) {
            cwvState.ttfbMs = Math.round(nav.responseStart);
          }
        }
        reportHtmlIndexability(false);
        const snapshot = extractDomSeoSnapshot(document, location.href, cwvState);
        return { ok: true, snapshot };
      }

      if (type === "SERPHOP_RUN_SSR_DIFF") {
        const mode: SsrFetchMode = message.mode === "clean-crawler" ? "clean-crawler" : "same-origin";
        const csrSnapshot = extractDomSeoSnapshot(document, location.href, cwvState);

        try {
          let rawHtml = "";
          let httpStatus = 200;

          if (mode === "same-origin") {
            const res = await fetch(location.href, {
              method: "GET",
              credentials: "same-origin",
              cache: "no-store",
              headers: {
                Accept: "text/html,application/xhtml+xml",
              },
            });
            httpStatus = res.status;
            rawHtml = await res.text();
          } else {
            const bgRes = await sendBgMessage({
              type: "SERPHOP_FETCH_CLEAN_HTML",
              url: location.href,
            });
            if (!bgRes?.ok || !bgRes.result || bgRes.result.error) {
              return {
                ok: true,
                ssrDiff: {
                  mode,
                  fetchedUrl: location.href,
                  httpStatus: bgRes?.result?.status ?? 0,
                  ssrWordCount: 0,
                  csrWordCount: csrSnapshot.visibleWordCount,
                  csrReliancePct: 0,
                  relianceSeverity: "ok",
                  fatalNoindexDeadlock: false,
                  items: [],
                  fetchedAt: Date.now(),
                  error: bgRes?.result?.error ?? "Clean crawler fetch failed",
                },
              };
            }
            httpStatus = bgRes.result.status;
            rawHtml = bgRes.result.rawHtml;
          }

          const ssrDiff = computeSsrCsrDiff({
            rawHtml,
            httpStatus,
            mode,
            csrSnapshot,
          });
          return { ok: true, ssrDiff };
        } catch (err) {
          return {
            ok: true,
            ssrDiff: {
              mode,
              fetchedUrl: location.href,
              httpStatus: 0,
              ssrWordCount: 0,
              csrWordCount: csrSnapshot.visibleWordCount,
              csrReliancePct: 0,
              relianceSeverity: "ok",
              fatalNoindexDeadlock: false,
              items: [],
              fetchedAt: Date.now(),
              error: err instanceof Error ? err.message : String(err),
            },
          };
        }
      }

      if (type === "SERPHOP_HIGHLIGHT_ELEMENT") {
        const res = highlightElementInPage(String(message.selector ?? ""), String(message.label ?? "Target"));
        return { ok: true, ...res };
      }

      if (type === "SERPHOP_SPA_ROUTE_CHANGED") {
        arrivalWallTime = Date.now();
        if (spaSettleTimer !== null) {
          clearTimeout(spaSettleTimer);
          spaSettleTimer = null;
        }
        const scheduleSettleCheck = () => {
          spaSettleTimer = setTimeout(() => {
            spaSettleTimer = null;
            reportHtmlIndexability(true);
          }, 120);
        };
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(scheduleSettleCheck);
        } else {
          scheduleSettleCheck();
        }
        return { ok: true };
      }

      return undefined;
    };

    if ((globalThis as AnyGlobal).browser?.runtime?.onMessage) {
      (globalThis as AnyGlobal).browser.runtime.onMessage.addListener((message: AnyGlobal) => {
        if (!String(message?.type ?? "").startsWith("SERPHOP_")) return undefined;
        return handleIncoming(message);
      });
    } else if ((globalThis as AnyGlobal).chrome?.runtime?.onMessage) {
      (globalThis as AnyGlobal).chrome.runtime.onMessage.addListener(
        (message: AnyGlobal, _sender: unknown, sendResponse: (res: unknown) => void) => {
          if (!String(message?.type ?? "").startsWith("SERPHOP_")) return false;
          const safeSend = (res: unknown): void => {
            try {
              sendResponse(res);
            } catch {
              // Message channel closed before async probe settled
            }
          };
          void handleIncoming(message)
            .then(safeSend)
            .catch((err: unknown) =>
              safeSend({ ok: false, error: err instanceof Error ? err.message : String(err) })
            );
          return true;
        }
      );
    }
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  bootstrapProbe();
}
