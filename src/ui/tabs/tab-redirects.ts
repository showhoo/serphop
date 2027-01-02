/**
 * Tab 2 — Hops & Headers: Visual Hop-by-Hop Waterfall, Latency Bars, HSTS/Cache Badges,
 * HTTP Header vs HTML Conflict Alerts, Expandable Response Headers, and 1-Click `curl -IL` Copy.
 */
import { buildCurlSnippet, exportCsvRedirects } from "../../analyzers/report-exporter.js";
import { parsePageAiDirectives } from "../../analyzers/robots-parser.js";
import { IMPORTANT_SEO_HEADERS } from "../../shared/constants.js";
import { el, mountSafeChildren } from "../../shared/dom-safe.js";
import { pickText, t } from "../../shared/i18n.js";
import type { HeaderConflictIssue, RedirectHop, TabHopSession } from "../../shared/types.js";
import { buildSlugFilename, severityToPillClass, type UiActionContext } from "../ui-helpers.js";

const SEO_HEADER_SET = new Set<string>(IMPORTANT_SEO_HEADERS);

function formatHopBadge(hop: RedirectHop): { label: string; pillClass: string } {
  if (hop.isHstsUpgrade || hop.kind === "hsts_upgrade") {
    return { label: "307 HSTS Upgrade", pillClass: "pill pill-accent" };
  }
  if (hop.kind === "meta_refresh") {
    return {
      label: `META REFRESH (${hop.metaRefreshDelaySec ?? 0}s)`,
      pillClass: "pill pill-warn",
    };
  }
  if (hop.kind === "js_redirect") {
    return {
      label: `JS REDIRECT (${hop.dwellMs ?? hop.latencyMs}ms)`,
      pillClass: "pill pill-warn",
    };
  }
  if (hop.kind === "spa_pushstate") {
    return { label: "SPA Route (pushState)", pillClass: "pill pill-accent" };
  }
  if (hop.kind === "error") {
    return { label: `ERROR (${hop.errorText || "failed"})`, pillClass: "pill pill-crit" };
  }
  if (hop.statusCode >= 400) {
    return { label: `HTTP ${hop.statusCode}`, pillClass: "pill pill-crit" };
  }
  if (hop.statusCode >= 300) {
    return { label: `HTTP ${hop.statusCode}`, pillClass: "pill pill-warn" };
  }
  return { label: `HTTP ${hop.statusCode || 200} OK`, pillClass: "pill pill-ok" };
}

export function renderRedirectsTab(
  container: HTMLElement,
  data: {
    pageUrl: string;
    session: TabHopSession | null;
    headerIssues: HeaderConflictIssue[];
  },
  ctx: UiActionContext
): void {
  const { pageUrl, session, headerIssues } = data;
  const loc = ctx.locale;
  const hops = session?.hops ?? [];
  const initialUrl = session?.initialUrl || pageUrl;
  const curlCmd = buildCurlSnippet(initialUrl);

  // 1. Toolbar & Summary
  const toolbarCard = el("div", { className: "card" }, [
    el("div", { className: "toolbar-row" }, [
      el("div", {}, [
        el("strong", {}, [t(loc, "hopsSummary")]),
        el("div", { className: "muted mono" }, [
          hops.length <= 1
            ? `${t(loc, "directHit")} · ${session?.totalLatencyMs ?? 0}ms`
            : pickText(
                loc,
                `${hops.length} steps · ${session?.totalLatencyMs ?? 0}ms total`,
                `共 ${hops.length} 步 · 总耗时 ${session?.totalLatencyMs ?? 0}ms`
              ),
        ]),
      ]),
      el("div", { className: "filter-group" }, [
        el(
          "button",
          {
            type: "button",
            className: "btn btn-xs",
            onClick: () => void ctx.copyText(curlCmd, "curl -IL"),
          },
          [t(loc, "copyCurl")]
        ),
        hops.length > 0
          ? el(
              "button",
              {
                type: "button",
                className: "btn btn-xs",
                onClick: () =>
                  ctx.downloadFile(
                    exportCsvRedirects(hops),
                    buildSlugFilename(pageUrl, "hops", "csv"),
                    "text/csv;charset=utf-8"
                  ),
              },
              [t(loc, "exportHopsCsv")]
            )
          : null,
      ]),
    ]),
    session?.truncated
      ? el("div", { className: "card card-crit", style: { width: "100%" } }, [
          el("strong", {}, [t(loc, "truncatedLoopAlert")]),
        ])
      : null,
  ]);

  const liveProbeNoticeCard =
    session?.isLiveProbed || hops.length === 0
      ? el("div", { className: "card card-warn live-probe-banner" }, [
          el("div", { className: "toolbar-row" }, [
            el("div", { className: "filter-group" }, [
              session?.isLiveProbed
                ? el("span", { className: "pill pill-accent" }, [t(loc, "liveProbedBadge")])
                : null,
              el("span", {}, [
                session?.isLiveProbed ? t(loc, "liveProbedNotice") : t(loc, "untrackedTabNotice"),
              ]),
            ]),
            el(
              "button",
              {
                type: "button",
                id: "btn-reload-trace-hops",
                className: "btn btn-xs btn-accent",
                onClick: () => void ctx.onReloadTabToTrace(),
              },
              [t(loc, "reloadToTraceBtn")]
            ),
          ]),
        ])
      : null;

  // 2. Hop-by-Hop Waterfall
  const maxLatency = Math.max(1, ...hops.map((h) => h.latencyMs || 1));
  const hopNodes = hops.map((hop) => {
    const badge = formatHopBadge(hop);
    const barPct = Math.max(4, Math.min(100, Math.round((hop.latencyMs / maxLatency) * 100)));

    // Sort headers so SEO-critical headers appear at the top
    const sortedHeaders = [...hop.responseHeaders].sort((a, b) => {
      const aSeo = SEO_HEADER_SET.has(a.name.toLowerCase()) ? 0 : 1;
      const bSeo = SEO_HEADER_SET.has(b.name.toLowerCase()) ? 0 : 1;
      return aSeo - bSeo || a.name.localeCompare(b.name);
    });

    const metaBadges: HTMLElement[] = [];
    if (session?.isLiveProbed) {
      metaBadges.push(el("span", { className: "pill pill-accent" }, [t(loc, "liveProbedBadge")]));
    }
    if (hop.ip) {
      metaBadges.push(el("span", { className: "pill pill-neutral" }, [`IP ${hop.ip}`]));
    }
    if (hop.fromCache) {
      metaBadges.push(el("span", { className: "pill pill-accent" }, ["CACHE"]));
    }
    if (hop.importantHeaders["strict-transport-security"]) {
      metaBadges.push(el("span", { className: "pill pill-ok" }, ["HSTS"]));
    }
    if (hop.importantHeaders["x-robots-tag"]) {
      const xRobotsVal = hop.importantHeaders["x-robots-tag"];
      const xRobotsText = `X-Robots: ${xRobotsVal}`;
      const directives = parsePageAiDirectives("", "", xRobotsVal);
      const isCrit = directives.noindex || directives.nosnippet || directives.maxSnippetZero;
      const isWarn =
        directives.noai ||
        directives.noimageai ||
        /(?:^|[\s,;:])(?:nofollow|noarchive|unavailable_after)(?:$|[\s,;:])/i.test(xRobotsVal);
      const xRobotsPillClass = isCrit
        ? "pill pill-crit"
        : isWarn
          ? "pill pill-warn"
          : "pill pill-ok";
      metaBadges.push(
        el("span", { className: xRobotsPillClass, title: xRobotsText }, [xRobotsText])
      );
    }

    return el("div", { className: "hop-item" }, [
      el("div", { className: "hop-top" }, [
        el("div", { className: "filter-group" }, [
          el("span", { className: "pill pill-neutral" }, [`#${hop.index + 1}`]),
          el("span", { className: badge.pillClass }, [badge.label]),
          ...metaBadges,
        ]),
        el("span", { className: "mono muted" }, [`${hop.latencyMs} ms`]),
      ]),
      el("div", { className: "hop-url" }, [hop.url]),
      hop.targetUrl && hop.targetUrl !== hop.url
        ? el("div", { className: "hop-url muted" }, [`↳ ${hop.targetUrl}`])
        : null,
      el("div", { className: "meter-track" }, [
        el("div", {
          className: hop.statusCode >= 400 ? "meter-fill meter-crit" : hop.statusCode >= 300 ? "meter-fill meter-warn" : "meter-fill meter-ok",
          style: { width: `${barPct}%` },
        }),
      ]),
      sortedHeaders.length > 0
        ? (() => {
            const headersTbody = el("tbody");
            const countBadge = el("span", { className: "pill pill-neutral" }, [
              `${sortedHeaders.length}`,
            ]);

            const updateHeaderRows = (rawQuery: string) => {
              const q = rawQuery.trim().toLowerCase();
              const matched = q
                ? sortedHeaders.filter(
                    (hdr) =>
                      hdr.name.toLowerCase().includes(q) || hdr.value.toLowerCase().includes(q)
                  )
                : sortedHeaders;

              countBadge.textContent = q
                ? `${matched.length}/${sortedHeaders.length}`
                : `${sortedHeaders.length}`;

              if (matched.length === 0) {
                mountSafeChildren(
                  headersTbody,
                  el("tr", {}, [
                    el("td", { className: "muted", attrs: { colspan: 2 } }, [
                      t(loc, "noMatchingHeaders"),
                    ]),
                  ])
                );
                return;
              }

              mountSafeChildren(
                headersTbody,
                ...matched.map((hdr) => {
                  const isKey = SEO_HEADER_SET.has(hdr.name.toLowerCase());
                  return el("tr", {}, [
                    el("td", { className: "mono" }, [
                      isKey ? el("strong", {}, [hdr.name]) : hdr.name,
                    ]),
                    el("td", { className: "mono" }, [hdr.value]),
                  ]);
                })
              );
            };

            updateHeaderRows("");

            return el("details", { className: "compact-details" }, [
              el("summary", {}, [`${t(loc, "expandHeaders")} (${sortedHeaders.length})`]),
              el("div", { className: "kv-list", style: { width: "100%" } }, [
                el("div", { className: "toolbar-row" }, [
                  el("input", {
                    type: "search",
                    className: "filter-input",
                    placeholder: t(loc, "filterHeadersPlaceholder"),
                    attrs: { "aria-label": t(loc, "filterHeadersPlaceholder") },
                    onInput: (ev) => {
                      const val = (ev.currentTarget as HTMLInputElement | null)?.value ?? "";
                      updateHeaderRows(val);
                    },
                  }),
                  countBadge,
                ]),
                el("table", { className: "data-table" }, [headersTbody]),
              ]),
            ]);
          })()
        : null,
    ]);
  });

  // 3. HTTP Header vs HTML Cross-Audit Conflicts
  const conflictsSection = el("div", { className: "card" }, [
    el("h2", { className: "section-title" }, [
      t(loc, "headerConflictsHeading"),
      el("span", { className: "pill pill-neutral" }, [`${headerIssues.length}`]),
    ]),
    headerIssues.length === 0
      ? el("div", { className: "muted" }, [t(loc, "noHeaderConflicts")])
      : el(
          "div",
          { className: "kv-list" },
          headerIssues.map((hi) =>
            el(
              "div",
              {
                className:
                  hi.severity === "critical"
                    ? "card card-crit"
                    : hi.severity === "warning"
                      ? "card card-warn"
                      : "card",
              },
              [
                el("div", { className: "kv-head" }, [
                  el("span", {}, [pickText(loc, hi.titleEn, hi.titleZh)]),
                  el("span", { className: severityToPillClass(hi.severity) }, [
                    hi.severity.toUpperCase(),
                  ]),
                ]),
                el("div", { className: "muted" }, [pickText(loc, hi.detailEn, hi.detailZh)]),
              ]
            )
          )
        ),
  ]);

  mountSafeChildren(
    container,
    el("div", { className: "panel-inner" }, [
      toolbarCard,
      liveProbeNoticeCard,
      ...hopNodes,
      conflictsSection,
    ])
  );
}
