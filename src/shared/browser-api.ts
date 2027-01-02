/**
 * Cross-browser WebExtensions MV3 compatibility layer (Firefox 140+ `browser.*` & Chromium 116+ `chrome.*`).
 */

export interface StorageAreaLike {
  get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

// deno-lint-ignore no-explicit-any
type AnyApi = Record<string, any>;

export function getRawExtensionApi(): AnyApi | null {
  const g = globalThis as AnyApi;
  if (g.browser && g.browser.runtime) return g.browser as AnyApi;
  if (g.chrome && g.chrome.runtime) return g.chrome as AnyApi;
  return null;
}

export function isHttpUrl(url?: string | null): boolean {
  if (!url || typeof url !== "string") return false;
  return /^https?:\/\//i.test(url.trim());
}

/**
 * Returns true for browser-protected extension gallery pages where Chromium/Edge/Firefox
 * strictly block content scripts, `scripting.executeScript`, and observational `webRequest`.
 */
export function isBrowserRestrictedStoreUrl(url?: string | null): boolean {
  if (!isHttpUrl(url)) return false;
  try {
    const parsed = new URL(url!.trim());
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();
    if (host === "chromewebstore.google.com") return true;
    if (host === "chrome.google.com" && pathname.startsWith("/webstore")) return true;
    if (host === "microsoftedge.microsoft.com" && pathname.startsWith("/addons")) return true;
    if (host === "addons.mozilla.org") return true;
    return false;
  } catch {
    return false;
  }
}

export function isInspectablePageUrl(url?: string | null): boolean {
  return isHttpUrl(url) && !isBrowserRestrictedStoreUrl(url);
}

function wrapStorageArea(rawArea: AnyApi): StorageAreaLike {
  return {
    async get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>> {
      const res = await rawArea.get(keys ?? null);
      return (res ?? {}) as Record<string, unknown>;
    },
    async set(items: Record<string, unknown>): Promise<void> {
      await rawArea.set(items);
    },
    async remove(keys: string | string[]): Promise<void> {
      await rawArea.remove(keys);
    },
  };
}

export function getSessionStorageArea(): { area: StorageAreaLike; isFallbackLocal: boolean } | null {
  const api = getRawExtensionApi();
  if (!api?.storage) return null;
  if (api.storage.session) {
    return { area: wrapStorageArea(api.storage.session), isFallbackLocal: false };
  }
  if (api.storage.local) {
    return { area: wrapStorageArea(api.storage.local), isFallbackLocal: true };
  }
  return null;
}

export function getLocalStorageArea(): StorageAreaLike | null {
  const api = getRawExtensionApi();
  if (!api?.storage?.local) return null;
  return wrapStorageArea(api.storage.local);
}

/**
 * Dynamically builds webRequest extraInfoSpec without breaking Firefox 140+.
 * Firefox throws TypeError if "extraHeaders" is passed; Chromium requires "extraHeaders" for restricted headers.
 */
export function getWebRequestExtraInfoSpec(
  baseSpec: string[],
  phase: "requestHeaders" | "responseHeaders"
): string[] {
  const g = globalThis as AnyApi;
  const wr = g.chrome?.webRequest;
  const supportsExtra =
    phase === "responseHeaders"
      ? Boolean(wr?.OnHeadersReceivedOptions?.EXTRA_HEADERS)
      : Boolean(wr?.OnBeforeSendHeadersOptions?.EXTRA_HEADERS);
  return supportsExtra ? [...baseSpec, "extraHeaders"] : [...baseSpec];
}

export async function sendRuntimeMessage<T = unknown>(message: Record<string, unknown>): Promise<T> {
  const api = getRawExtensionApi();
  if (!api?.runtime?.sendMessage) {
    throw new Error("Extension runtime.sendMessage unavailable");
  }
  return (await api.runtime.sendMessage(message)) as T;
}

export async function sendTabMessage<T = unknown>(
  tabId: number,
  message: Record<string, unknown>
): Promise<T> {
  const api = getRawExtensionApi();
  if (!api?.tabs?.sendMessage) {
    throw new Error("Extension tabs.sendMessage unavailable");
  }
  return (await api.tabs.sendMessage(tabId, message)) as T;
}

/**
 * Registers an async runtime.onMessage handler cleanly across Firefox Promise API and Chrome sendResponse API.
 */
export function registerRuntimeMessageListener(
  handler: (message: AnyApi, sender: AnyApi) => Promise<unknown> | unknown
): void {
  const g = globalThis as AnyApi;
  if (g.browser?.runtime?.onMessage) {
    g.browser.runtime.onMessage.addListener((message: AnyApi, sender: AnyApi) => {
      const result = handler(message, sender);
      if (result instanceof Promise) {
        return result.catch((err: unknown) => ({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }));
      }
      return result;
    });
    return;
  }
  if (g.chrome?.runtime?.onMessage) {
    g.chrome.runtime.onMessage.addListener(
      (message: AnyApi, sender: AnyApi, sendResponse: (res: unknown) => void) => {
        const safeSend = (payload: unknown): void => {
          try {
            sendResponse(payload);
          } catch {
            // Message channel closed before async handler settled
          }
        };
        Promise.resolve(handler(message, sender))
          .then(safeSend)
          .catch((err: unknown) =>
            safeSend({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            })
          );
        return true;
      }
    );
  }
}
