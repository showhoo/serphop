/**
 * Race-free Per-Tab Session Store backed by `storage.session` (with `storage.local` fallback).
 * Guarantees serialized read-modify-write per `tabId`, 60-tab LRU eviction, and instant cleanup on tab close.
 */
import { getSessionStorageArea, type StorageAreaLike } from "../shared/browser-api.js";
import { MAX_TABS_LRU } from "../shared/constants.js";
import type { TabHopSession } from "../shared/types.js";

const LRU_STORAGE_KEY = "serphop_tab_lru";

export class SessionStore {
  private readonly customArea?: StorageAreaLike;
  private readonly isFallbackLocal: boolean;
  private readonly maxTabs: number;
  private readonly hotCache = new Map<number, TabHopSession>();
  private readonly writeQueues = new Map<number, Promise<TabHopSession | null>>();
  private lruLoadPromise: Promise<void> | null = null;
  private lruQueue: Promise<void> = Promise.resolve();
  private lruOrder: number[] = [];

  constructor(options?: { area?: StorageAreaLike; isFallbackLocal?: boolean; maxTabs?: number }) {
    if (options?.area) {
      this.customArea = options.area;
      this.isFallbackLocal = options.isFallbackLocal ?? false;
    } else {
      const detected = getSessionStorageArea();
      this.customArea = detected?.area;
      this.isFallbackLocal = detected?.isFallbackLocal ?? false;
    }
    this.maxTabs = options?.maxTabs ?? MAX_TABS_LRU;
  }

  private tabKey(tabId: number): string {
    return this.isFallbackLocal ? `_ephemeral_tab:${tabId}` : `tab:${tabId}`;
  }

  private ensureLruLoaded(): Promise<void> {
    if (this.lruLoadPromise) return this.lruLoadPromise;
    this.lruLoadPromise = (async () => {
      if (!this.customArea) return;
      try {
        const raw = await this.customArea.get(LRU_STORAGE_KEY);
        const arr = raw[LRU_STORAGE_KEY];
        if (Array.isArray(arr)) {
          this.lruOrder = arr.filter((id): id is number => typeof id === "number");
        }
      } catch {
        // Ignore storage read failure; keep in-memory LRU
      }
    })();
    return this.lruLoadPromise;
  }

  private enqueueLruOp<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lruQueue.then(fn, fn);
    this.lruQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private touchLru(tabId: number): Promise<number[]> {
    return this.enqueueLruOp(async () => {
      await this.ensureLruLoaded();
      this.lruOrder = this.lruOrder.filter((id) => id !== tabId);
      this.lruOrder.push(tabId);

      const evicted: number[] = [];
      while (this.lruOrder.length > this.maxTabs) {
        const oldest = this.lruOrder.shift();
        if (oldest !== undefined) {
          evicted.push(oldest);
          this.hotCache.delete(oldest);
        }
      }

      if (this.customArea) {
        try {
          if (evicted.length > 0) {
            await this.customArea.remove(evicted.map((id) => this.tabKey(id)));
          }
          await this.customArea.set({ [LRU_STORAGE_KEY]: [...this.lruOrder] });
        } catch {
          // Ignore quota/storage transient error
        }
      }
      return evicted;
    });
  }

  private removeFromLru(tabId: number): Promise<void> {
    return this.enqueueLruOp(async () => {
      await this.ensureLruLoaded();
      const beforeLen = this.lruOrder.length;
      this.lruOrder = this.lruOrder.filter((id) => id !== tabId);
      if (this.customArea && this.lruOrder.length !== beforeLen) {
        try {
          await this.customArea.set({ [LRU_STORAGE_KEY]: [...this.lruOrder] });
        } catch {
          // Ignore
        }
      }
    });
  }

  private async loadRawSession(tabId: number): Promise<TabHopSession | null> {
    const cached = this.hotCache.get(tabId);
    if (cached) {
      return structuredClone(cached);
    }
    if (!this.customArea) return null;
    try {
      const key = this.tabKey(tabId);
      const data = await this.customArea.get(key);
      const stored = data[key] as TabHopSession | undefined;
      if (stored && typeof stored === "object" && stored.tabId === tabId) {
        this.hotCache.set(tabId, stored);
        return structuredClone(stored);
      }
    } catch {
      // Ignore
    }
    return null;
  }

  /**
   * Serializes all mutations for `tabId` on a strict FIFO Promise chain so rapid 2-15ms
   * `onHeadersReceived` -> `onBeforeRedirect` -> `onCompleted` callbacks never clobber hops.
   */
  public enqueueTabMutation(
    tabId: number,
    mutator: (prev: TabHopSession | null) => Promise<TabHopSession | null> | TabHopSession | null
  ): Promise<TabHopSession | null> {
    const previous = this.writeQueues.get(tabId) ?? Promise.resolve(null);

    const nextTask = previous
      .catch(() => null)
      .then(async () => {
        const current = await this.loadRawSession(tabId);
        const updated = await mutator(current);
        const key = this.tabKey(tabId);

        if (updated === null) {
          this.hotCache.delete(tabId);
          if (this.customArea) {
            try {
              await this.customArea.remove(key);
            } catch {
              // Ignore
            }
          }
          await this.removeFromLru(tabId);
          return null;
        }

        const cloned = structuredClone(updated);
        this.hotCache.set(tabId, cloned);
        if (this.customArea) {
          try {
            await this.customArea.set({ [key]: cloned });
          } catch {
            // Ignore
          }
        }
        await this.touchLru(tabId);
        return structuredClone(cloned);
      });

    this.writeQueues.set(tabId, nextTask);
    void nextTask.finally(() => {
      if (this.writeQueues.get(tabId) === nextTask) {
        this.writeQueues.delete(tabId);
      }
    });

    return nextTask;
  }

  public async getTabSession(tabId: number): Promise<TabHopSession | null> {
    const pending = this.writeQueues.get(tabId);
    if (pending) {
      await pending.catch(() => null);
    }
    return await this.loadRawSession(tabId);
  }

  public async removeTabSession(tabId: number): Promise<void> {
    await this.enqueueTabMutation(tabId, () => null);
  }

  public getTrackedTabCount(): number {
    return this.lruOrder.length;
  }

  public async cleanupEphemeralLocalOnStartup(): Promise<void> {
    if (!this.isFallbackLocal || !this.customArea) return;
    try {
      const all = await this.customArea.get(null);
      const staleKeys = Object.keys(all).filter(
        (k) => k.startsWith("_ephemeral_tab:") || k === LRU_STORAGE_KEY
      );
      if (staleKeys.length > 0) {
        await this.customArea.remove(staleKeys);
      }
    } catch {
      // Ignore
    }
  }
}
