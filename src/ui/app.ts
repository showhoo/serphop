/**
 * Shared Popup & Sidebar Panel Application Controller (`src/ui/app.ts`).
 * - Preserves synchronous user gesture for `sidebarAction.open()` / `sidePanel.open({ windowId })`
 * - Coordinates live tab session, DOM extraction, SSR vs CSR diff, and 2026 GEO/Schema analyzers
 * - Zero `innerHTML` — 100% rendered via `src/shared/dom-safe.ts`
 */
import {
  detectHeaderConflicts,
  getAuthoritativeHttpHop,
  normalizeUrlForCompare,
} from "../analyzers/header-conflicts.js";
import {
  validateLlmsDocument,
  validateSitemapDocument,
} from "../analyzers/llms-validator.js";
import {
  buildCurlSnippet,
  exportCsvHeadings,
  exportCsvLinks,
  exportCsvRedirects,
  exportJsonReport,
  exportMarkdownReport,
} from "../analyzers/report-exporter.js";
import {
  evaluateRobotsForUrl,
  parsePageAiDirectives,
} from "../analyzers/robots-parser.js";
import { auditJsonLdBlocks } from "../analyzers/schema-auditor.js";
import { computeGeoAuditScore, computeOverallHealthScore } from "../analyzers/scoring.js";
import {
  getLocalStorageArea,
  getRawExtensionApi,
  isBrowserRestrictedStoreUrl,
  isHttpUrl,
  isInspectablePageUrl,
  sendRuntimeMessage,
  sendTabMessage,
} from "../shared/browser-api.js";
import { BROKEN_LINK_INTERVAL_MS, EXTENSION_VERSION } from "../shared/constants.js";
import { el, mountSafeChildren } from "../shared/dom-safe.js";
import { detectDefaultLocale, getIsotLinks, t } from "../shared/i18n.js";
import type {
  DomSeoSnapshot,
  FullAuditReportBundle,
  GeoAuditResult,
  GeoResourceBundle,
  HeaderConflictIssue,
  HealthScoreResult,
  SsrDiffResult,
  SsrFetchMode,
  TabHopSession,
  UiLocale,
  UiTheme,
} from "../shared/types.js";
import { renderContentOutlineTab } from "./tabs/tab-content.js";
import { renderGeoSchemaTab } from "./tabs/tab-geo-schema.js";
import { renderMediaSocialTab } from "./tabs/tab-media-social.js";
import { renderOverviewTab } from "./tabs/tab-overview.js";
import { renderRedirectsTab } from "./tabs/tab-redirects.js";
import { renderSsrDiffTab } from "./tabs/tab-ssr-diff.js";
import {
  buildSlugFilename,
  copyTextToClipboard,
  triggerBlobDownload,
  type UiActionContext,
} from "./ui-helpers.js";

// deno-lint-ignore no-explicit-any
type AnyApi = Record<string, any>;

const LANG_STORAGE_KEY = "serphop_ui_locale";
const THEME_STORAGE_KEY = "serphop_ui_theme";

interface AppState {
  locale: UiLocale;
  theme: UiTheme;
  activeTabId: number | null;
  activeUrl: string;
  cachedWindowId: number | null;
  ssrMode: SsrFetchMode;
  session: TabHopSession | null;
  snapshot: DomSeoSnapshot | null;
  ssrDiff: SsrDiffResult | null;
  geo: GeoAuditResult | null;
  headerIssues: HeaderConflictIssue[];
  health: HealthScoreResult | null;
  checkingBrokenLinks: boolean;
  brokenCheckProgress: string;
}

const state: AppState = {
  locale: detectDefaultLocale(),
  theme: "auto",
  activeTabId: null,
  activeUrl: "",
  cachedWindowId: null,
  ssrMode: "same-origin",
  session: null,
  snapshot: null,
  ssrDiff: null,
  geo: null,
  headerIssues: [],
  health: null,
  checkingBrokenLinks: false,
  brokenCheckProgress: "",
};

let statusClearTimer: ReturnType<typeof setTimeout> | null = null;
let lastAnnouncedStatus = "";
let latestAuditRequestSeq = 0;
let currentAuditGen = 0;
let currentSsrGen = 0;
let activeBrokenLinkAbort: AbortController | null = null;

function applyThemeToDom(theme: UiTheme): void {
  const root = document.documentElement;
  if (theme === "light" || theme === "dark") {
    root.dataset.theme = theme;
  } else {
    delete root.dataset.theme;
  }
  const metaScheme = document.querySelector('meta[name="color-scheme"]');
  if (metaScheme) {
    metaScheme.setAttribute("content", theme === "auto" ? "light dark" : theme);
  }
}

function nextThemeInCycle(current: UiTheme): UiTheme {
  if (current === "auto") return "light";
  if (current === "light") return "dark";
  return "auto";
}

function showStatus(msg: string): void {
  const statusEl = document.getElementById("live-status");
  if (!statusEl) return;
  let announced = msg;
  if (announced && announced === lastAnnouncedStatus) {
    announced += "\u00A0";
  }
  lastAnnouncedStatus = announced;
  statusEl.textContent = announced;
  if (statusClearTimer !== null) clearTimeout(statusClearTimer);
  statusClearTimer = setTimeout(() => {
    statusEl.textContent = "";
    lastAnnouncedStatus = "";
  }, 2600);
}

function cancelBrokenLinkCheck(silent = true): void {
  if (activeBrokenLinkAbort) {
    activeBrokenLinkAbort.abort();
    activeBrokenLinkAbort = null;
  }
  if (!state.checkingBrokenLinks) return;

  state.checkingBrokenLinks = false;
  state.brokenCheckProgress = "";
  if (state.snapshot) {
    for (const link of state.snapshot.links) {
      if (link.checkStatus === "checking") {
        link.checkStatus = undefined;
      }
    }
  }
  if (!silent) {
    showStatus(t(state.locale, "stoppedBrokenLinksToast"));
    renderAllTabs();
  }
}

function buildReportBundle(): FullAuditReportBundle | null {
  if (!state.health) return null;
  return {
    generatedAt: new Date().toISOString(),
    version: EXTENSION_VERSION,
    url: state.activeUrl,
    health: state.health,
    session: state.session,
    headerIssues: state.headerIssues,
    snapshot: state.snapshot,
    ssrDiff: state.ssrDiff,
    geo: state.geo,
  };
}

function createUiContext(): UiActionContext {
  return {
    locale: state.locale,
    showStatus,
    async highlightSelector(selector: string, label: string): Promise<void> {
      if (state.activeTabId === null) return;
      try {
        const res = await sendTabMessage<{ ok: boolean; found?: boolean }>(state.activeTabId, {
          type: "SERPHOP_HIGHLIGHT_ELEMENT",
          selector,
          label,
        });
        showStatus(
          res?.found ? t(state.locale, "highlightedToast") : t(state.locale, "highlightMissing")
        );
      } catch {
        showStatus(t(state.locale, "highlightMissing"));
      }
    },
    async copyText(text: string, label?: string): Promise<void> {
      const ok = await copyTextToClipboard(text);
      if (ok) {
        showStatus(`${t(state.locale, "copiedToast")}${label ? ` (${label})` : ""}`);
      }
    },
    downloadFile(content: string, filename: string, mimeType: string): void {
      triggerBlobDownload(content, filename, mimeType);
      showStatus(`${t(state.locale, "downloadedToast")}: ${filename}`);
    },
    async onSsrModeChange(mode: SsrFetchMode): Promise<void> {
      if (state.ssrMode === mode && state.ssrDiff) return;
      state.ssrMode = mode;
      await refreshSsrDiffOnly();
    },
    async onRunBrokenLinkCheck(): Promise<void> {
      await runRateLimitedBrokenLinkCheck();
    },
    onCancelBrokenLinkCheck(): void {
      cancelBrokenLinkCheck(false);
    },
    async onReloadTabToTrace(): Promise<void> {
      if (state.activeTabId === null) return;
      const api = getRawExtensionApi();
      if (!api?.tabs?.reload) return;
      const targetTabId = state.activeTabId;
      showStatus(t(state.locale, "reloadingTabToast"));
      try {
        await api.tabs.reload(targetTabId);
        setTimeout(() => {
          if (state.activeTabId === targetTabId) {
            void runFullAudit({ forceCancelLinks: true });
          }
        }, 650);
      } catch (err) {
        showStatus(err instanceof Error ? err.message : String(err));
      }
    },
  };
}

export function isChromiumSidePanelRuntime(g: AnyApi = globalThis as AnyApi): boolean {
  return (
    typeof g.browser?.sidebarAction?.open !== "function" &&
    (typeof g.chrome?.sidePanel?.open === "function" || Boolean(g.chrome?.sidePanel))
  );
}

function syncStaticChromeLabels(): void {
  const loc = state.locale;
  const useSidePanelTerm = isChromiumSidePanelRuntime();
  document.documentElement.lang = loc;

  if (document.body?.dataset?.view === "panel") {
    document.title = t(loc, useSidePanelTerm ? "panelTitleSidePanel" : "panelTitleSidebar");
  }

  const btnTheme = document.getElementById("btn-theme");
  if (btnTheme) {
    const themeShort =
      state.theme === "light"
        ? t(loc, "themeLight")
        : state.theme === "dark"
          ? t(loc, "themeDark")
          : t(loc, "themeAuto");
    const themeAria = `${t(loc, "themeLabelPrefix")}: ${themeShort}`;
    btnTheme.textContent = themeShort;
    btnTheme.title = themeAria;
    btnTheme.setAttribute("aria-label", themeAria);
  }

  const btnLang = document.getElementById("btn-lang");
  if (btnLang) {
    const langVisible = loc === "zh-CN" ? "EN" : "中文";
    const langTitle = t(loc, "switchLangTitle");
    btnLang.textContent = langVisible;
    btnLang.title = langTitle;
    btnLang.setAttribute("aria-label", `${langVisible} — ${langTitle}`);
  }

  const btnExport = document.getElementById("btn-open-export");
  if (btnExport) btnExport.textContent = t(loc, "exportBtn");

  const dialogTitle = document.getElementById("export-dialog-title");
  if (dialogTitle) dialogTitle.textContent = t(loc, "exportDialogTitle");

  const btnCloseExport = document.getElementById("btn-close-export");
  if (btnCloseExport) btnCloseExport.setAttribute("aria-label", t(loc, "closeBtn"));

  const tablist = document.getElementById("main-tablist");
  if (tablist) tablist.setAttribute("aria-label", t(loc, "auditSectionsAria"));

  const btnPin = document.getElementById("btn-pin-sidebar");
  if (btnPin) {
    btnPin.textContent = t(loc, useSidePanelTerm ? "pinSidePanel" : "pinSidebar");
    btnPin.title = t(loc, useSidePanelTerm ? "pinSidePanelTitle" : "pinSidebarTitle");
  }

  const btnRescan = document.getElementById("btn-rescan");
  if (btnRescan) {
    btnRescan.title = t(loc, "rescanAria");
    btnRescan.setAttribute("aria-label", t(loc, "rescanAria"));
  }

  const footerNote = document.getElementById("footer-note");
  if (footerNote) {
    const noteText = t(loc, "footerNote");
    footerNote.textContent = noteText;
    footerNote.title = noteText;
  }

  const isotLinks = getIsotLinks(loc);
  const footerHomeLink = document.getElementById("footer-home-link") as HTMLAnchorElement | null;
  if (footerHomeLink) {
    footerHomeLink.href = isotLinks.home;
    footerHomeLink.textContent = "isot.si/serphop";
  }

  const footerPrivacyLink = document.getElementById("footer-privacy-link") as HTMLAnchorElement | null;
  if (footerPrivacyLink) {
    footerPrivacyLink.href = isotLinks.privacy;
    footerPrivacyLink.textContent = t(loc, "footerPrivacy");
  }

  const tabMap: Array<[string, Parameters<typeof t>[1]]> = [
    ["tab-btn-overview", "tabOverview"],
    ["tab-btn-hops", "tabHops"],
    ["tab-btn-ssr", "tabSsr"],
    ["tab-btn-geo", "tabGeo"],
    ["tab-btn-outline", "tabOutline"],
    ["tab-btn-media", "tabMedia"],
  ];
  for (const [id, key] of tabMap) {
    const tabEl = document.getElementById(id);
    if (tabEl) tabEl.textContent = t(loc, key);
  }
}

function setupSidebarPinButton(): void {
  const btnPin = document.getElementById("btn-pin-sidebar") as HTMLButtonElement | null;
  if (!btnPin) return;

  // Hide inside panel.html itself
  if (document.body.dataset.view === "panel") {
    btnPin.hidden = true;
    return;
  }

  const g = globalThis as AnyApi;
  const ffSidebarOpen = g.browser?.sidebarAction?.open;
  const crSidePanelOpen = g.chrome?.sidePanel?.open;

  // Hide gracefully when neither sidebarAction.open nor sidePanel.open exists (e.g. Firefox for Android)
  if (typeof ffSidebarOpen !== "function" && typeof crSidePanelOpen !== "function") {
    btnPin.hidden = true;
    return;
  }

  // On Chromium, sidePanel.open requires windowId synchronously — disable until cachedWindowId is populated
  if (typeof ffSidebarOpen !== "function" && typeof crSidePanelOpen === "function") {
    btnPin.disabled = state.cachedWindowId === null;
  }

  const api = getRawExtensionApi();
  if (api?.windows?.getCurrent) {
    void Promise.resolve(api.windows.getCurrent())
      .then((win: { id?: number } | undefined) => {
        if (typeof win?.id === "number") {
          state.cachedWindowId = win.id;
          btnPin.disabled = false;
        }
      })
      .catch(() => {});
  }

  // CRITICAL: Synchronous click handler with ZERO `await` before `.open()` to preserve user gesture!
  btnPin.addEventListener("click", () => {
    if (typeof ffSidebarOpen === "function") {
      const p = ffSidebarOpen.call(g.browser.sidebarAction);
      void Promise.resolve(p)
        .then(() => window.close())
        .catch((err: unknown) => showStatus(String(err)));
      return;
    }
    if (typeof crSidePanelOpen === "function" && state.cachedWindowId !== null) {
      const p = crSidePanelOpen.call(g.chrome.sidePanel, { windowId: state.cachedWindowId });
      void Promise.resolve(p)
        .then(() => window.close())
        .catch((err: unknown) => showStatus(String(err)));
    }
  });
}

function setupAccessibleTabs(): void {
  const tablist = document.getElementById("main-tablist");
  if (!tablist) return;

  const tabs = Array.from(tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const panels = tabs.map((btn) => {
    const slug = btn.dataset.tab ?? "";
    return document.getElementById(`panel-${slug}`);
  });

  function activateTab(targetBtn: HTMLButtonElement, moveFocus: boolean): void {
    tabs.forEach((btn, idx) => {
      const isSelected = btn === targetBtn;
      btn.setAttribute("aria-selected", isSelected ? "true" : "false");
      btn.tabIndex = isSelected ? 0 : -1;
      const panel = panels[idx];
      if (panel) {
        if (isSelected) {
          panel.hidden = false;
          panel.tabIndex = 0;
        } else {
          panel.hidden = true;
          panel.removeAttribute("tabindex");
        }
      }
    });

    targetBtn.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (moveFocus) {
      targetBtn.focus();
    }
  }

  for (const btn of tabs) {
    btn.addEventListener("click", () => activateTab(btn, false));
  }

  tablist.addEventListener("keydown", (ev: KeyboardEvent) => {
    const currentIdx = tabs.findIndex((b) => b.getAttribute("aria-selected") === "true");
    if (currentIdx < 0) return;

    let nextIdx = -1;
    if (ev.key === "ArrowRight") {
      nextIdx = (currentIdx + 1) % tabs.length;
    } else if (ev.key === "ArrowLeft") {
      nextIdx = (currentIdx - 1 + tabs.length) % tabs.length;
    } else if (ev.key === "Home") {
      nextIdx = 0;
    } else if (ev.key === "End") {
      nextIdx = tabs.length - 1;
    }

    if (nextIdx >= 0 && tabs[nextIdx]) {
      ev.preventDefault();
      activateTab(tabs[nextIdx]!, true);
    }
  });
}

function setupExportDialog(): void {
  const dialog = document.getElementById("export-dialog") as HTMLDialogElement | null;
  const btnOpen = document.getElementById("btn-open-export");
  const btnClose = document.getElementById("btn-close-export");
  const bodyContainer = document.getElementById("export-dialog-body");
  if (!dialog || !btnOpen || !btnClose || !bodyContainer) return;

  btnClose.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (ev) => {
    if (ev.target === dialog) {
      dialog.close();
    }
  });

  btnOpen.addEventListener("click", () => {
    const bundle = buildReportBundle();
    const ctx = createUiContext();
    const loc = state.locale;

    if (!bundle) {
      mountSafeChildren(bodyContainer, el("div", { className: "muted" }, [t(loc, "nonHttpDesc")]));
      if (!dialog.open) dialog.showModal();
      return;
    }

    const mdReport = exportMarkdownReport(bundle, loc);
    const jsonReport = exportJsonReport(bundle);
    const curlSnippet = buildCurlSnippet(state.session?.initialUrl || state.activeUrl);

    mountSafeChildren(
      bodyContainer,
      el(
        "button",
        {
          type: "button",
          className: "btn btn-accent",
          onClick: () => {
            void ctx.copyText(mdReport, "Markdown");
            dialog.close();
          },
        },
        [`${t(loc, "copyMd")} (GitHub / Linear / Agent Ticket)`]
      ),
      el(
        "button",
        {
          type: "button",
          className: "btn",
          onClick: () => {
            ctx.downloadFile(
              mdReport,
              buildSlugFilename(state.activeUrl, "seo-audit", "md"),
              "text/markdown;charset=utf-8"
            );
            dialog.close();
          },
        },
        [t(loc, "downloadMd")]
      ),
      el(
        "button",
        {
          type: "button",
          className: "btn",
          onClick: () => {
            ctx.downloadFile(
              jsonReport,
              buildSlugFilename(state.activeUrl, "snapshot", "json"),
              "application/json;charset=utf-8"
            );
            dialog.close();
          },
        },
        [t(loc, "downloadJson")]
      ),
      el(
        "button",
        {
          type: "button",
          className: "btn",
          onClick: () => {
            void ctx.copyText(curlSnippet, "curl -IL");
            dialog.close();
          },
        },
        [t(loc, "copyCurl")]
      ),
      el("div", { className: "filter-group" }, [
        state.session && state.session.hops.length > 0
          ? el(
              "button",
              {
                type: "button",
                className: "btn btn-xs",
                onClick: () => {
                  ctx.downloadFile(
                    exportCsvRedirects(state.session!.hops),
                    buildSlugFilename(state.activeUrl, "hops", "csv"),
                    "text/csv;charset=utf-8"
                  );
                  dialog.close();
                },
              },
              [t(loc, "exportHopsCsv")]
            )
          : null,
        state.snapshot
          ? el(
              "button",
              {
                type: "button",
                className: "btn btn-xs",
                onClick: () => {
                  ctx.downloadFile(
                    exportCsvHeadings(state.snapshot!.headings),
                    buildSlugFilename(state.activeUrl, "headings", "csv"),
                    "text/csv;charset=utf-8"
                  );
                  dialog.close();
                },
              },
              [t(loc, "exportHeadingsCsv")]
            )
          : null,
        state.snapshot
          ? el(
              "button",
              {
                type: "button",
                className: "btn btn-xs",
                onClick: () => {
                  ctx.downloadFile(
                    exportCsvLinks(state.snapshot!.links),
                    buildSlugFilename(state.activeUrl, "links", "csv"),
                    "text/csv;charset=utf-8"
                  );
                  dialog.close();
                },
              },
              [t(loc, "exportLinksCsv")]
            )
          : null,
      ])
    );

    if (!dialog.open) dialog.showModal();
  });
}

function updateTopSummaryBar(): void {
  const urlBar = document.getElementById("inspected-url-bar");
  const netPill = document.getElementById("net-summary-pill");
  const scorePill = document.getElementById("header-score-pill");

  if (urlBar) {
    urlBar.textContent = state.activeUrl || "—";
    urlBar.title = state.activeUrl || "";
  }

  if (netPill) {
    const hops = state.session?.hops ?? [];
    if (!isInspectablePageUrl(state.activeUrl) || hops.length === 0) {
      netPill.textContent = isBrowserRestrictedStoreUrl(state.activeUrl)
        ? "RESTRICTED"
        : isHttpUrl(state.activeUrl)
          ? "200"
          : "LOCAL";
      netPill.className = "pill pill-neutral";
    } else {
      const redirects = hops.filter(
        (h) =>
          h.kind === "server_redirect" ||
          h.kind === "hsts_upgrade" ||
          h.kind === "meta_refresh" ||
          h.kind === "js_redirect"
      );
      const authHop = getAuthoritativeHttpHop(state.session);
      const isNetError = authHop?.kind === "error";
      const finalCode = isNetError ? 0 : authHop?.statusCode || 200;
      const finalLabel = isNetError ? "ERR" : String(finalCode);

      if (redirects.length === 0) {
        const spaNote =
          (state.session?.spaNavCount ?? 0) > 0 ? ` · SPA×${state.session!.spaNavCount}` : "";
        netPill.textContent = `${finalLabel} · ${state.session?.totalLatencyMs ?? 0}ms${spaNote}`;
        netPill.className = isNetError || finalCode >= 400 ? "pill pill-crit" : "pill pill-ok";
      } else {
        const first = redirects[0]!;
        const firstLabel =
          first.kind === "meta_refresh"
            ? "META"
            : first.kind === "js_redirect"
              ? "JS"
              : String(first.statusCode);
        netPill.textContent = `${firstLabel}→${finalLabel} · ${redirects.length} hop${redirects.length > 1 ? "s" : ""} · ${state.session?.totalLatencyMs ?? 0}ms`;
        netPill.className =
          isNetError || finalCode >= 400
            ? "pill pill-crit"
            : redirects.length >= 2
              ? "pill pill-warn"
              : "pill pill-accent";
      }
    }
  }

  if (scorePill) {
    if (!state.health) {
      scorePill.hidden = true;
    } else {
      scorePill.hidden = false;
      scorePill.textContent = `${state.health.score} (${state.health.grade})`;
      scorePill.className =
        state.health.score >= 80
          ? "pill pill-ok"
          : state.health.score >= 55
            ? "pill pill-warn"
            : "pill pill-crit";
    }
  }
}

function renderNonHttpPlaceholder(): void {
  const loc = state.locale;
  const isStoreRestricted = isBrowserRestrictedStoreUrl(state.activeUrl);
  const titleKey = isStoreRestricted ? "restrictedStoreTitle" : "nonHttpTitle";
  const descKey = isStoreRestricted ? "restrictedStoreDesc" : "nonHttpDesc";
  const panelIds = [
    "panel-overview",
    "panel-hops",
    "panel-ssr",
    "panel-geo",
    "panel-outline",
    "panel-media",
  ];
  for (const id of panelIds) {
    const p = document.getElementById(id);
    if (!p) continue;
    mountSafeChildren(
      p,
      el("div", { className: "panel-inner" }, [
        el("div", { className: "card" }, [
          el("h2", { className: "section-title" }, [t(loc, titleKey)]),
          el("div", { className: "muted" }, [t(loc, descKey)]),
        ]),
      ])
    );
  }
}

function renderAllTabs(): void {
  updateTopSummaryBar();

  if (!isInspectablePageUrl(state.activeUrl) || !state.health) {
    renderNonHttpPlaceholder();
    return;
  }

  const ctx = createUiContext();

  const pOverview = document.getElementById("panel-overview");
  if (pOverview) {
    renderOverviewTab(
      pOverview,
      {
        health: state.health,
        session: state.session,
        snapshot: state.snapshot,
        geo: state.geo,
      },
      ctx
    );
  }

  const pHops = document.getElementById("panel-hops");
  if (pHops) {
    renderRedirectsTab(
      pHops,
      {
        pageUrl: state.activeUrl,
        session: state.session,
        headerIssues: state.headerIssues,
      },
      ctx
    );
  }

  const pSsr = document.getElementById("panel-ssr");
  if (pSsr) {
    renderSsrDiffTab(
      pSsr,
      {
        ssrDiff: state.ssrDiff,
        currentMode: state.ssrMode,
      },
      ctx
    );
  }

  const pGeo = document.getElementById("panel-geo");
  if (pGeo) {
    renderGeoSchemaTab(
      pGeo,
      {
        geo: state.geo,
        snapshot: state.snapshot,
      },
      ctx
    );
  }

  const pOutline = document.getElementById("panel-outline");
  if (pOutline) {
    renderContentOutlineTab(
      pOutline,
      {
        snapshot: state.snapshot,
        checkingBrokenLinks: state.checkingBrokenLinks,
        brokenCheckProgress: state.brokenCheckProgress,
      },
      ctx
    );
  }

  const pMedia = document.getElementById("panel-media");
  if (pMedia) {
    renderMediaSocialTab(pMedia, { snapshot: state.snapshot }, ctx);
  }
}

async function ensureContentProbeAndExtract(tabId: number): Promise<DomSeoSnapshot | null> {
  try {
    const res = await sendTabMessage<{ ok: boolean; snapshot?: DomSeoSnapshot }>(tabId, {
      type: "SERPHOP_EXTRACT_DOM",
    });
    if (res?.ok && res.snapshot) return res.snapshot;
  } catch {
    // Content script may not be injected yet if tab was opened prior to extension install
    const api = getRawExtensionApi();
    if (api?.scripting?.executeScript) {
      try {
        await api.scripting.executeScript({
          target: { tabId },
          files: ["content-probe.js"],
        });
        const retry = await sendTabMessage<{ ok: boolean; snapshot?: DomSeoSnapshot }>(tabId, {
          type: "SERPHOP_EXTRACT_DOM",
        });
        if (retry?.ok && retry.snapshot) return retry.snapshot;
      } catch {
        return null;
      }
    }
  }
  return null;
}

function recomputeDerivedScores(geoBundle: GeoResourceBundle | null): void {
  state.headerIssues = detectHeaderConflicts(state.session, state.snapshot);

  const finalHop = getAuthoritativeHttpHop(state.session);
  const xRobotsTag = finalHop?.importantHeaders["x-robots-tag"] ?? "";

  if (geoBundle) {
    const robots = evaluateRobotsForUrl({
      pageUrl: state.activeUrl,
      robotsStatus: geoBundle.robotsTxt.status,
      robotsBody: geoBundle.robotsTxt.body,
      robotsContentType: geoBundle.robotsTxt.contentType,
      metaRobots: state.snapshot?.metaRobots ?? "",
      metaGooglebot: state.snapshot?.metaGooglebot ?? "",
      xRobotsTag,
    });

    const llmsTxt = validateLlmsDocument({
      kind: "llms.txt",
      fetchedUrl: geoBundle.llmsTxt.fetchedUrl,
      httpStatus: geoBundle.llmsTxt.status,
      contentType: geoBundle.llmsTxt.contentType,
      body: geoBundle.llmsTxt.body,
      truncatedBytes: geoBundle.llmsTxt.truncatedBytes,
    });

    const llmsFullTxt = validateLlmsDocument({
      kind: "llms-full.txt",
      fetchedUrl: geoBundle.llmsFullTxt.fetchedUrl,
      httpStatus: geoBundle.llmsFullTxt.status,
      contentType: geoBundle.llmsFullTxt.contentType,
      body: geoBundle.llmsFullTxt.body,
      truncatedBytes: geoBundle.llmsFullTxt.truncatedBytes,
    });

    const sitemap = geoBundle.sitemapXml
      ? validateSitemapDocument({
          fetchedUrl: geoBundle.sitemapXml.fetchedUrl,
          source: geoBundle.sitemapSource ?? "default",
          httpStatus: geoBundle.sitemapXml.status,
          contentType: geoBundle.sitemapXml.contentType,
          body: geoBundle.sitemapXml.body,
          truncatedBytes: geoBundle.sitemapXml.truncatedBytes,
        })
      : undefined;

    const schema = auditJsonLdBlocks(state.snapshot?.jsonLdBlocks ?? []);
    state.geo = computeGeoAuditScore({
      robots,
      llmsTxt,
      llmsFullTxt,
      sitemap,
      schema,
      ssrDiff: state.ssrDiff,
    });
  } else if (state.geo) {
    state.geo = computeGeoAuditScore({
      robots: state.geo.robots,
      llmsTxt: state.geo.llmsTxt,
      llmsFullTxt: state.geo.llmsFullTxt,
      sitemap: state.geo.sitemap,
      schema: state.geo.schema,
      ssrDiff: state.ssrDiff,
    });
  }

  state.health = computeOverallHealthScore({
    session: state.session,
    snapshot: state.snapshot,
    headerIssues: state.headerIssues,
    ssrDiff: state.ssrDiff,
    geo: state.geo,
  });
}

async function refreshSsrDiffOnly(): Promise<void> {
  if (state.activeTabId === null || !isHttpUrl(state.activeUrl)) return;
  const gen = currentAuditGen;
  const ssrGen = ++currentSsrGen;
  const targetTabId = state.activeTabId;
  const mode = state.ssrMode;
  renderAllTabs();

  try {
    const res = await sendTabMessage<{ ok: boolean; ssrDiff?: SsrDiffResult }>(targetTabId, {
      type: "SERPHOP_RUN_SSR_DIFF",
      mode,
    });
    if (gen !== currentAuditGen || ssrGen !== currentSsrGen) return;
    if (res?.ok && res.ssrDiff) {
      state.ssrDiff = res.ssrDiff;
      recomputeDerivedScores(null);
      renderAllTabs();
    }
  } catch {
    // Ignore
  }
}

async function runRateLimitedBrokenLinkCheck(): Promise<void> {
  if (!state.snapshot || state.checkingBrokenLinks) return;

  const snapshotRef = state.snapshot;
  const gen = currentAuditGen;
  const candidates = snapshotRef.links.filter(
    (l) => !l.isJsPseudo && isHttpUrl(l.resolvedUrl)
  );
  const uniqueUrls = Array.from(new Set(candidates.map((c) => c.resolvedUrl))).slice(0, 50);
  if (uniqueUrls.length === 0) return;

  const abortController = new AbortController();
  activeBrokenLinkAbort = abortController;
  state.checkingBrokenLinks = true;
  state.brokenCheckProgress = `(0/${uniqueUrls.length})`;
  for (const link of candidates) {
    if (uniqueUrls.includes(link.resolvedUrl)) {
      link.checkStatus = "checking";
    }
  }
  renderAllTabs();

  let completed = 0;
  for (const targetUrl of uniqueUrls) {
    if (
      abortController.signal.aborted ||
      activeBrokenLinkAbort !== abortController ||
      gen !== currentAuditGen
    ) {
      break;
    }

    const started = Date.now();
    let statusResult: number | "error" = "error";
    try {
      const res = await sendRuntimeMessage<{
        ok: boolean;
        probe?: { status: number; ok: boolean };
      }>({
        type: "SERPHOP_CHECK_SINGLE_LINK",
        url: targetUrl,
      });
      if (res?.ok && res.probe && res.probe.status > 0) {
        statusResult = res.probe.status;
      }
    } catch {
      statusResult = "error";
    }

    if (
      abortController.signal.aborted ||
      activeBrokenLinkAbort !== abortController ||
      gen !== currentAuditGen
    ) {
      break;
    }

    for (const link of snapshotRef.links) {
      if (link.resolvedUrl === targetUrl) {
        link.checkStatus = statusResult;
      }
    }

    completed++;
    state.brokenCheckProgress = `(${completed}/${uniqueUrls.length})`;
    const pOutline = document.getElementById("panel-outline");
    if (pOutline) {
      renderContentOutlineTab(
        pOutline,
        {
          snapshot: snapshotRef,
          checkingBrokenLinks: true,
          brokenCheckProgress: state.brokenCheckProgress,
        },
        createUiContext()
      );
    }

    // Rate-limit strictly to 5 req/s (200ms spacing between requests), abortable immediately
    const elapsed = Date.now() - started;
    if (elapsed < BROKEN_LINK_INTERVAL_MS && completed < uniqueUrls.length) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, BROKEN_LINK_INTERVAL_MS - elapsed);
        abortController.signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true }
        );
      });
    }
  }

  // Only the currently active scan may clean up shared UI/link statuses;
  // an aborted earlier run must never clobber a newly restarted scan!
  if (activeBrokenLinkAbort === abortController) {
    activeBrokenLinkAbort = null;
    for (const link of snapshotRef.links) {
      if (link.checkStatus === "checking") {
        link.checkStatus = undefined;
      }
    }
    if (gen === currentAuditGen && state.checkingBrokenLinks) {
      state.checkingBrokenLinks = false;
      state.brokenCheckProgress = "";
      renderAllTabs();
    }
  }
}

export function syncLiveProbedSessionNoindex(
  session: TabHopSession | null,
  snapshot: DomSeoSnapshot | null
): TabHopSession | null {
  if (!session || !session.isLiveProbed || !snapshot) return session;
  const htmlHasNoindex = parsePageAiDirectives(
    snapshot.metaRobots,
    snapshot.metaGooglebot,
    ""
  ).noindex;
  if (htmlHasNoindex) {
    session.htmlNoindex = true;
  } else if (session.htmlNoindex === undefined) {
    session.htmlNoindex = false;
  }
  return session;
}

export function getAppStateSnapshotForTest(): Readonly<AppState> {
  return state;
}

export async function runFullAudit(options?: {
  forceCancelLinks?: boolean;
  preserveActiveLinkScanOnSamePage?: boolean;
}): Promise<void> {
  const api = getRawExtensionApi();
  if (!api?.tabs?.query) return;

  if (options?.forceCancelLinks) {
    cancelBrokenLinkCheck(true);
  }

  const reqSeq = ++latestAuditRequestSeq;
  let tabs: Array<{
    id?: number;
    windowId?: number;
    url?: string;
  }>;
  try {
    tabs = (await api.tabs.query({ active: true, currentWindow: true })) as Array<{
      id?: number;
      windowId?: number;
      url?: string;
    }>;
  } catch {
    return;
  }
  const activeTab = tabs[0];
  if (!activeTab || typeof activeTab.id !== "number") return;

  // If a newer runFullAudit call entered while we awaited tabs.query, yield so the latest trigger wins.
  if (reqSeq !== latestAuditRequestSeq) return;

  const tabUrl = activeTab.url ?? "";
  const isSamePage = activeTab.id === state.activeTabId && tabUrl === state.activeUrl;

  // When returning window focus to the exact same page while a broken-link check is running, don't interrupt it
  if (options?.preserveActiveLinkScanOnSamePage && isSamePage && state.checkingBrokenLinks) {
    return;
  }

  const gen = ++currentAuditGen;
  const ssrGen = ++currentSsrGen;

  if (!isSamePage || options?.forceCancelLinks) {
    cancelBrokenLinkCheck(true);
  }

  state.activeTabId = activeTab.id;
  if (typeof activeTab.windowId === "number") {
    state.cachedWindowId = activeTab.windowId;
    const btnPin = document.getElementById("btn-pin-sidebar") as HTMLButtonElement | null;
    if (btnPin) btnPin.disabled = false;
  }
  state.activeUrl = tabUrl;

  if (!isInspectablePageUrl(tabUrl)) {
    cancelBrokenLinkCheck(true);
    state.session = null;
    state.snapshot = null;
    state.ssrDiff = null;
    state.geo = null;
    state.headerIssues = [];
    state.health = null;
    renderAllTabs();
    return;
  }

  if (!isSamePage) {
    state.ssrDiff = null;
    state.geo = null;
  }

  const targetTabId = activeTab.id;
  const [sessionRes, snapshot] = await Promise.all([
    sendRuntimeMessage<{ ok: boolean; session: TabHopSession | null }>({
      type: "SERPHOP_GET_TAB_SESSION",
      tabId: targetTabId,
    }).catch(() => ({ ok: false, session: null })),
    ensureContentProbeAndExtract(targetTabId),
  ]);

  if (gen !== currentAuditGen) return;

  // Guard against stale sessions from a prior page (e.g. bfcache back/forward or blocked webRequest)
  const rawSession = sessionRes.session ?? null;
  const matchingSession =
    rawSession &&
    normalizeUrlForCompare(rawSession.currentUrl) === normalizeUrlForCompare(tabUrl)
      ? rawSession
      : null;

  state.session = syncLiveProbedSessionNoindex(matchingSession, snapshot);
  state.snapshot = snapshot;

  // Render first frame immediately (< 80ms) before network GEO, Live Header Probe & SSR Diff settle
  recomputeDerivedScores(null);
  renderAllTabs();

  const needsLiveHeaderProbe = !state.session || state.session.hops.length === 0;
  const liveProbePromise = needsLiveHeaderProbe
    ? sendRuntimeMessage<{ ok: boolean; session?: TabHopSession | null }>({
        type: "SERPHOP_PROBE_LIVE_HEADERS",
        url: tabUrl,
        tabId: targetTabId,
      }).then((res) => {
        if (gen !== currentAuditGen) return { ok: false, session: null };
        return res;
      }).catch(() => ({ ok: false, session: null }))
    : Promise.resolve({ ok: false, session: null });

  // Fetch Live Header Fallback (when tab predates tracking), SSR vs CSR semantic diff & 2026 GEO resources in parallel
  const [liveProbeRes, ssrRes, geoRes] = await Promise.all([
    liveProbePromise,
    sendTabMessage<{ ok: boolean; ssrDiff?: SsrDiffResult }>(targetTabId, {
      type: "SERPHOP_RUN_SSR_DIFF",
      mode: state.ssrMode,
    }).catch(() => ({ ok: false, ssrDiff: undefined })),
    sendRuntimeMessage<{ ok: boolean; bundle?: GeoResourceBundle }>({
      type: "SERPHOP_FETCH_GEO_RESOURCES",
      url: tabUrl,
    }).catch(() => ({ ok: false, bundle: undefined })),
  ]);

  if (gen !== currentAuditGen) return;

  if (
    (!state.session || state.session.hops.length === 0) &&
    liveProbeRes?.ok &&
    liveProbeRes.session
  ) {
    state.session = syncLiveProbedSessionNoindex(liveProbeRes.session, state.snapshot);
  } else if (state.session?.isLiveProbed) {
    syncLiveProbedSessionNoindex(state.session, state.snapshot);
  }

  if (ssrGen === currentSsrGen) {
    state.ssrDiff = ssrRes.ssrDiff ?? null;
  }
  recomputeDerivedScores(geoRes.bundle ?? null);
  renderAllTabs();
}

async function initApp(): Promise<void> {
  // 0. Fit popup body cleanly when browser clamps action popup below 600px (prevents double scrollbar & hidden footer)
  if (document.body?.dataset?.view === "popup") {
    const syncPopupViewportHeight = () => {
      const ih = window.innerHeight;
      if (ih >= 320 && ih < 600) {
        document.body.style.height = `${ih}px`;
      } else if (ih >= 600 && document.body.style.height) {
        document.body.style.height = "";
      }
    };
    requestAnimationFrame(syncPopupViewportHeight);
    window.addEventListener("resize", syncPopupViewportHeight);
  }

  // 1. Setup synchronous gesture-safe Sidebar pin button & accessible tab bar immediately
  setupSidebarPinButton();
  setupAccessibleTabs();
  setupExportDialog();

  // 2. Restore saved locale & theme preferences if present
  const localArea = getLocalStorageArea();
  if (localArea) {
    try {
      const saved = await localArea.get([LANG_STORAGE_KEY, THEME_STORAGE_KEY]);
      if (saved[LANG_STORAGE_KEY] === "en" || saved[LANG_STORAGE_KEY] === "zh-CN") {
        state.locale = saved[LANG_STORAGE_KEY];
      }
      if (
        saved[THEME_STORAGE_KEY] === "auto" ||
        saved[THEME_STORAGE_KEY] === "light" ||
        saved[THEME_STORAGE_KEY] === "dark"
      ) {
        state.theme = saved[THEME_STORAGE_KEY];
      }
    } catch {
      // Ignore
    }
  }
  applyThemeToDom(state.theme);
  syncStaticChromeLabels();

  // 3. Theme toggle, Language switcher & Rescan buttons
  const btnTheme = document.getElementById("btn-theme");
  btnTheme?.addEventListener("click", () => {
    state.theme = nextThemeInCycle(state.theme);
    applyThemeToDom(state.theme);
    syncStaticChromeLabels();
    if (localArea) {
      void localArea.set({ [THEME_STORAGE_KEY]: state.theme }).catch(() => {});
    }
  });

  const btnLang = document.getElementById("btn-lang");
  btnLang?.addEventListener("click", () => {
    state.locale = state.locale === "zh-CN" ? "en" : "zh-CN";
    syncStaticChromeLabels();
    renderAllTabs();
    if (localArea) {
      void localArea.set({ [LANG_STORAGE_KEY]: state.locale }).catch(() => {});
    }
  });

  const btnRescan = document.getElementById("btn-rescan");
  btnRescan?.addEventListener("click", () => {
    void runFullAudit({ forceCancelLinks: true });
  });

  // 4. Live updates on SPA navigation, reload-to-trace completion, storage preference changes, or active tab/window switch
  const api = getRawExtensionApi();
  if (api?.storage?.onChanged) {
    api.storage.onChanged.addListener(
      (changes: Record<string, { newValue?: unknown }>, areaName?: string) => {
        if (areaName && areaName !== "local") return;
        let localeChanged = false;
        let themeChanged = false;
        const nextLang = changes?.[LANG_STORAGE_KEY]?.newValue;
        if ((nextLang === "en" || nextLang === "zh-CN") && nextLang !== state.locale) {
          state.locale = nextLang;
          localeChanged = true;
        }
        const nextTheme = changes?.[THEME_STORAGE_KEY]?.newValue;
        if (
          (nextTheme === "auto" || nextTheme === "light" || nextTheme === "dark") &&
          nextTheme !== state.theme
        ) {
          state.theme = nextTheme;
          themeChanged = true;
        }
        if (themeChanged) {
          applyThemeToDom(state.theme);
        }
        if (localeChanged || themeChanged) {
          syncStaticChromeLabels();
        }
        if (localeChanged) {
          renderAllTabs();
        }
      }
    );
  }
  if (api?.runtime?.onMessage) {
    api.runtime.onMessage.addListener((msg: AnyApi) => {
      if (msg?.type === "SERPHOP_SESSION_UPDATED" && msg.tabId === state.activeTabId) {
        void runFullAudit();
      }
    });
  }

  api?.tabs?.onUpdated?.addListener(
    (tabId: number, changeInfo: { status?: string; url?: string }) => {
      if (
        tabId === state.activeTabId &&
        (changeInfo.status === "complete" || typeof changeInfo.url === "string")
      ) {
        void runFullAudit({ forceCancelLinks: typeof changeInfo.url === "string" });
      }
    }
  );

  if (document.body.dataset.view === "panel") {
    api?.tabs?.onActivated?.addListener(() => {
      void runFullAudit({ forceCancelLinks: true });
    });
    api?.windows?.onFocusChanged?.addListener((windowId: number) => {
      const noneId = api?.windows?.WINDOW_ID_NONE ?? -1;
      if (typeof windowId === "number" && windowId !== noneId) {
        void runFullAudit({ preserveActiveLinkScanOnSamePage: true });
      }
    });
  }

  // 5. Kick off initial 1-click audit
  await runFullAudit();
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  void initApp();
}
