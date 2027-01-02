/**
 * Background Worker / Event Page Entrypoint (`src/background/index.ts`).
 * ALL listeners are registered synchronously at top-level startup per MV3 rules.
 */
import {
  getRawExtensionApi,
  getWebRequestExtraInfoSpec,
  registerRuntimeMessageListener,
  sendTabMessage,
} from "../shared/browser-api.js";
import type { ClientRedirectSignal } from "../shared/types.js";
import { applyBadgeToTab, computeBadgeDescriptor } from "./badge.js";
import {
  checkSingleLinkStatus,
  fetchCleanCrawlerHtml,
  fetchSiteGeoResources,
  probeLiveUrlHeaders,
} from "./geo-fetcher.js";
import { HopTracer } from "./hop-tracer.js";
import { SessionStore } from "./session-store.js";

const sessionStore = new SessionStore();

const hopTracer = new HopTracer(sessionStore, async (tabId, session) => {
  const badge = computeBadgeDescriptor(session);
  await applyBadgeToTab(tabId, badge);

  const api = getRawExtensionApi();
  if (api?.runtime?.sendMessage) {
    try {
      await api.runtime.sendMessage({
        type: "SERPHOP_SESSION_UPDATED",
        tabId,
      });
    } catch {
      // No open popup/sidebar listening — safe to ignore
    }
  }
});

function registerTopLevelListeners(): void {
  const api = getRawExtensionApi();
  if (!api) return;

  // 1. Observational webRequest main_frame listeners
  if (api.webRequest) {
    const filter = { urls: ["http://*/*", "https://*/*"], types: ["main_frame"] };
    const reqSpec = getWebRequestExtraInfoSpec(["requestHeaders"], "requestHeaders");
    const resSpec = getWebRequestExtraInfoSpec(["responseHeaders"], "responseHeaders");

    api.webRequest.onBeforeRequest.addListener((details: never) => {
      void hopTracer.handleBeforeRequest(details).catch(() => {});
    }, filter);

    api.webRequest.onBeforeSendHeaders.addListener(
      (details: never) => {
        void hopTracer.handleBeforeSendHeaders(details).catch(() => {});
      },
      filter,
      reqSpec
    );

    api.webRequest.onHeadersReceived.addListener(
      (details: never) => {
        void hopTracer.handleHeadersReceived(details).catch(() => {});
      },
      filter,
      resSpec
    );

    api.webRequest.onBeforeRedirect.addListener(
      (details: never) => {
        void hopTracer.handleBeforeRedirect(details).catch(() => {});
      },
      filter,
      resSpec
    );

    api.webRequest.onCompleted.addListener(
      (details: never) => {
        void hopTracer.handleCompleted(details).catch(() => {});
      },
      filter,
      resSpec
    );

    api.webRequest.onErrorOccurred.addListener((details: never) => {
      void hopTracer.handleErrorOccurred(details).catch(() => {});
    }, filter);
  }

  // 2. webNavigation state machine & SPA pushState hooks
  if (api.webNavigation) {
    api.webNavigation.onCommitted.addListener((details: { tabId: number; frameId: number; url: string; transitionType?: string; transitionQualifiers?: string[]; timeStamp: number }) => {
      void hopTracer.handleCommitted(details).catch(() => {});
    });

    api.webNavigation.onHistoryStateUpdated.addListener(
      (details: { tabId: number; frameId: number; url: string; timeStamp: number }) => {
        void (async () => {
          const updated = await hopTracer.handleHistoryStateUpdated(details);
          if (updated && details.frameId === 0) {
            void sendTabMessage(details.tabId, {
              type: "SERPHOP_SPA_ROUTE_CHANGED",
              url: details.url,
            }).catch(() => {});
          }
        })().catch(() => {});
      }
    );
  }

  // 3. Tab close cleanup & startup housekeeping
  if (api.tabs?.onRemoved) {
    api.tabs.onRemoved.addListener((tabId: number) => {
      void sessionStore.removeTabSession(tabId).catch(() => {});
    });
  }

  if (api.runtime?.onStartup) {
    api.runtime.onStartup.addListener(() => {
      void sessionStore.cleanupEphemeralLocalOnStartup().catch(() => {});
    });
  }

  // 4. Runtime message bus for Content Probe & Popup/Sidebar UI
  registerRuntimeMessageListener(async (message, sender) => {
    const type = message?.type;
    const senderTabId: number = typeof sender?.tab?.id === "number" ? sender.tab.id : -1;

    switch (type) {
      case "CLIENT_REDIRECT_SIGNAL": {
        const targetTabId = typeof message.tabId === "number" ? message.tabId : senderTabId;
        const payload = message.payload as ClientRedirectSignal | undefined;
        if (targetTabId >= 0 && payload) {
          await hopTracer.handleClientRedirectSignal(targetTabId, payload);
        }
        return { ok: true };
      }

      case "SERPHOP_HTML_INDEXABILITY": {
        const targetTabId = typeof message.tabId === "number" ? message.tabId : senderTabId;
        if (targetTabId >= 0) {
          await hopTracer.handleHtmlIndexability(
            targetTabId,
            Boolean(message.htmlNoindex),
            Boolean(message.fromSpa)
          );
        }
        return { ok: true };
      }

      case "SERPHOP_GET_TAB_SESSION": {
        const tabId = Number(message.tabId);
        const session = tabId >= 0 ? await sessionStore.getTabSession(tabId) : null;
        return { ok: true, session };
      }

      case "SERPHOP_PROBE_LIVE_HEADERS": {
        const url = String(message.url ?? "");
        const tabId = typeof message.tabId === "number" ? message.tabId : -1;
        const session = await probeLiveUrlHeaders(url, tabId);
        return { ok: true, session };
      }

      case "SERPHOP_FETCH_GEO_RESOURCES": {
        const url = String(message.url ?? "");
        const bundle = await fetchSiteGeoResources(url);
        return { ok: true, bundle };
      }

      case "SERPHOP_FETCH_CLEAN_HTML": {
        const url = String(message.url ?? "");
        const result = await fetchCleanCrawlerHtml(url);
        return { ok: true, result };
      }

      case "SERPHOP_CHECK_SINGLE_LINK": {
        const url = String(message.url ?? "");
        const probe = await checkSingleLinkStatus(url);
        return { ok: true, probe };
      }

      default:
        return { ok: false, error: `Unknown message type: ${String(type)}` };
    }
  });
}

// Execute synchronously on script evaluation
registerTopLevelListeners();
