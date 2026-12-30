/**
 * Tab 1 — Overview: SEO Health Score (0-100), Priority Critical/Warning Issue Cards,
 * Title & Description Pixel/Char Meters, Canonical & Indexability Verdict, Live CWV, and Hreflang Table.
 */
import {
  auditHreflangCluster,
  extractCanonicalFromLinkHeader,
  getAuthoritativeHttpHop,
  getMergedHreflangs,
  normalizeUrlForCompare,
} from "../../analyzers/header-conflicts.js";
import { parsePageAiDirectives } from "../../analyzers/robots-parser.js";
import { CWV_THRESHOLDS, SERP_LIMITS } from "../../shared/constants.js";
import { el, mountSafeChildren } from "../../shared/dom-safe.js";
import { pickText, t } from "../../shared/i18n.js";
import {
  formatSerpBreadcrumb,
  truncateToSerpPixelBudget,
} from "../../shared/serp-metrics.js";
import type { DomSeoSnapshot, GeoAuditResult, HealthScoreResult, TabHopSession } from "../../shared/types.js";
import { severityToPillClass, type UiActionContext } from "../ui-helpers.js";

let serpDeviceMode: "desktop" | "mobile" = "desktop";

function rateCwvMetric(
  value: number | null,
  goodMax: number,
  poorMin: number
): { pillClass: string; label: string } {
  if (value === null) return { pillClass: "pill pill-neutral", label: "—" };
  if (value <= goodMax) return { pillClass: "pill pill-ok", label: "GOOD" };
  if (value <= poorMin) return { pillClass: "pill pill-warn", label: "NEEDS IMP" };
  return { pillClass: "pill pill-crit", label: "POOR" };
}

function createMeterBar(currentPx: number, limitPx: number, empty: boolean): HTMLElement {
  const pct = empty ? 0 : Math.min(100, Math.round((currentPx / limitPx) * 100));
  const fillClass =
    empty || currentPx > limitPx
      ? "meter-fill meter-crit"
      : currentPx > limitPx * 0.9
        ? "meter-fill meter-warn"
        : "meter-fill meter-ok";

  return el("div", { className: "meter-track" }, [
    el("div", {
      className: fillClass,
      style: { width: `${pct}%` },
    }),
  ]);
}

export function renderOverviewTab(
  container: HTMLElement,
  data: {
    health: HealthScoreResult;
    session: TabHopSession | null;
    snapshot: DomSeoSnapshot | null;
    geo: GeoAuditResult | null;
  },
  ctx: UiActionContext
): void {
  const { health, session, snapshot, geo } = data;
  const loc = ctx.locale;

  const scoreToneClass =
    health.score >= 80 ? "pill-ok" : health.score >= 55 ? "pill-warn" : "pill-crit";

  // 1. Top Health Score & Indexability Card
  const healthCard = el("div", { className: "card" }, [
    el("div", { className: "score-banner" }, [
      el("div", {}, [
        el("div", { className: "section-title" }, [
          t(loc, "healthScore"),
          el(
            "span",
            { className: health.indexable ? "pill pill-ok" : "pill pill-crit" },
            [health.indexable ? t(loc, "indexableYes") : t(loc, "indexableNo")]
          ),
        ]),
        el("div", { style: { color: "var(--fg-primary)" } }, [
          pickText(loc, health.indexabilityReasonEn, health.indexabilityReasonZh),
        ]),
      ]),
      el("div", { className: `score-circle ${scoreToneClass}` }, [`${health.score}`]),
    ]),
  ]);

  // 2. Priority Diagnostic Issues
  const issueChildren: HTMLElement[] = [];
  if (health.issues.length === 0) {
    issueChildren.push(el("div", { className: "muted" }, [t(loc, "noIssues")]));
  } else {
    for (const issue of health.issues.slice(0, 12)) {
      const cardTone =
        issue.severity === "critical"
          ? "card card-crit"
          : issue.severity === "warning"
            ? "card card-warn"
            : "card";
      issueChildren.push(
        el("div", { className: cardTone }, [
          el("div", { className: "kv-head" }, [
            el("span", {}, [pickText(loc, issue.titleEn, issue.titleZh)]),
            el("div", { className: "filter-group" }, [
              issue.selector
                ? el(
                    "button",
                    {
                      type: "button",
                      className: "btn btn-xs",
                      onClick: () => void ctx.highlightSelector(issue.selector!, issue.id),
                    },
                    [t(loc, "locateInPage")]
                  )
                : null,
              el("span", { className: severityToPillClass(issue.severity) }, [
                issue.severity.toUpperCase(),
              ]),
            ]),
          ]),
          el("div", { className: "muted" }, [pickText(loc, issue.detailEn, issue.detailZh)]),
        ])
      );
    }
  }

  const issuesSection = el("div", { className: "card" }, [
    el("h2", { className: "section-title" }, [
      t(loc, "issuesHeading"),
      el("span", { className: "pill pill-neutral" }, [`${health.issues.length}`]),
    ]),
    el("div", { className: "kv-list" }, issueChildren),
  ]);

  if (!snapshot) {
    mountSafeChildren(container, el("div", { className: "panel-inner" }, [healthCard, issuesSection]));
    return;
  }

  // 2b. Live Visual Google SERP Snippet Preview (Desktop 600px / Mobile 540px Toggle)
  const serpMount = el("div");
  const btnDesktop = el(
    "button",
    {
      type: "button",
      id: "btn-serp-desktop",
      className: `btn btn-xs ${serpDeviceMode === "desktop" ? "btn-active" : ""}`,
      attrs: { "aria-pressed": serpDeviceMode === "desktop" ? "true" : "false" },
      onClick: () => {
        if (serpDeviceMode === "desktop") return;
        serpDeviceMode = "desktop";
        syncSerpPreview();
      },
    },
    [t(loc, "serpDesktopBtn")]
  );
  const btnMobile = el(
    "button",
    {
      type: "button",
      id: "btn-serp-mobile",
      className: `btn btn-xs ${serpDeviceMode === "mobile" ? "btn-active" : ""}`,
      attrs: { "aria-pressed": serpDeviceMode === "mobile" ? "true" : "false" },
      onClick: () => {
        if (serpDeviceMode === "mobile") return;
        serpDeviceMode = "mobile";
        syncSerpPreview();
      },
    },
    [t(loc, "serpMobileBtn")]
  );

  function syncSerpPreview(): void {
    btnDesktop.className = `btn btn-xs ${serpDeviceMode === "desktop" ? "btn-active" : ""}`;
    btnDesktop.setAttribute("aria-pressed", serpDeviceMode === "desktop" ? "true" : "false");
    btnMobile.className = `btn btn-xs ${serpDeviceMode === "mobile" ? "btn-active" : ""}`;
    btnMobile.setAttribute("aria-pressed", serpDeviceMode === "mobile" ? "true" : "false");

    const titleBudgetPx =
      serpDeviceMode === "desktop"
        ? SERP_LIMITS.titleMaxDesktopPx
        : SERP_LIMITS.titleMaxMobilePx;
    const descBudgetPx =
      serpDeviceMode === "desktop"
        ? SERP_LIMITS.descMaxDesktopPx
        : SERP_LIMITS.descMaxMobilePx;

    const { monogram, hostname, breadcrumb } = formatSerpBreadcrumb(
      snapshot!.canonical || snapshot!.url
    );
    const titleClamp = truncateToSerpPixelBudget(snapshot!.title, titleBudgetPx, "title");
    const descClamp = truncateToSerpPixelBudget(
      snapshot!.metaDescription,
      descBudgetPx,
      "description"
    );

    const statusPills: HTMLElement[] = [];
    if (!snapshot!.title) {
      statusPills.push(el("span", { className: "pill pill-crit" }, ["MISSING"]));
    } else if (titleClamp.truncated) {
      statusPills.push(
        el("span", { className: "pill pill-warn" }, [
          `${t(loc, "serpTruncated")} (${titleClamp.measuredPx}/${titleBudgetPx}px)`,
        ])
      );
    } else {
      statusPills.push(
        el("span", { className: "pill pill-ok" }, [
          `${t(loc, "serpFits")} (${titleClamp.measuredPx}/${titleBudgetPx}px)`,
        ])
      );
    }

    if (descClamp.truncated) {
      statusPills.push(
        el("span", { className: "pill pill-warn" }, [
          `${t(loc, "serpDescTruncated")} (${descClamp.measuredPx}/${descBudgetPx}px)`,
        ])
      );
    }

    mountSafeChildren(
      serpMount,
      el(
        "div",
        {
          className: `serp-preview-box ${serpDeviceMode === "mobile" ? "serp-preview-mobile" : ""}`,
        },
        [
          el("div", { className: "kv-head" }, [
            el("div", { className: "serp-site-row" }, [
              el("span", { className: "serp-favicon-badge", attrs: { "aria-hidden": "true" } }, [
                monogram,
              ]),
              el("div", { className: "serp-site-meta" }, [
                el("span", { className: "serp-host" }, [hostname]),
                el("span", { className: "serp-breadcrumb" }, [breadcrumb]),
              ]),
            ]),
            el("div", { className: "filter-group" }, statusPills),
          ]),
          snapshot!.title
            ? el("div", { className: "serp-title-link" }, [titleClamp.display])
            : el("div", { className: "serp-missing-highlight" }, [t(loc, "serpMissingTitle")]),
          snapshot!.metaDescription
            ? el("div", { className: "serp-desc-snippet" }, [descClamp.display])
            : el("div", { className: "serp-missing-highlight" }, [t(loc, "serpMissingDesc")]),
        ]
      )
    );
  }

  syncSerpPreview();

  const serpPreviewCard = el("div", { className: "card" }, [
    el("div", { className: "toolbar-row" }, [
      el("h2", { className: "section-title" }, [t(loc, "serpPreviewHeading")]),
      el("div", { className: "filter-group" }, [btnDesktop, btnMobile]),
    ]),
    serpMount,
  ]);

  // 3. Core Meta & Canonical / Robots Card
  const finalHop = getAuthoritativeHttpHop(session);
  const xRobotsHeader = finalHop?.importantHeaders["x-robots-tag"] ?? "";
  const headerCanon = extractCanonicalFromLinkHeader(finalHop?.importantHeaders["link"]);

  const titleBadgeTone =
    !snapshot.title || snapshot.titlePixelWidth > SERP_LIMITS.titleMaxDesktopPx
      ? "pill pill-warn"
      : "pill pill-ok";
  const descBadgeTone =
    !snapshot.metaDescription || snapshot.metaDescriptionPixelWidth > SERP_LIMITS.descMaxDesktopPx
      ? "pill pill-warn"
      : "pill pill-ok";

  const normPageUrl = normalizeUrlForCompare(snapshot.url);
  const normHtmlCanon = snapshot.canonical
    ? normalizeUrlForCompare(snapshot.canonical, snapshot.url)
    : "";

  function makeMetaCopyBtn(value: string, fieldLabel: string): HTMLElement | null {
    if (!value) return null;
    const copyLabel = t(loc, "copyBtn");
    return el(
      "button",
      {
        type: "button",
        className: "btn btn-xs",
        title: `${copyLabel} ${fieldLabel}`,
        attrs: { "aria-label": `${copyLabel} ${fieldLabel}` },
        onClick: () => void ctx.copyText(value, fieldLabel),
      },
      [copyLabel]
    );
  }

  const coreMetaCard = el("div", { className: "card" }, [
    el("h2", { className: "section-title" }, [t(loc, "onPageCore")]),
    el("div", { className: "kv-list" }, [
      el("div", { className: "kv-item" }, [
        el("div", { className: "kv-head" }, [
          el("span", {}, [t(loc, "labelTitle")]),
          el("div", { className: "filter-group" }, [
            makeMetaCopyBtn(snapshot.title, t(loc, "labelTitle")),
            (snapshot.titleCount ?? 0) > 1
              ? el("span", { className: "pill pill-warn" }, [`MULTI (${snapshot.titleCount})`])
              : null,
            el("span", { className: titleBadgeTone }, [
              `${snapshot.titleLength} ${t(loc, "chars")} · ${snapshot.titlePixelWidth}/${SERP_LIMITS.titleMaxDesktopPx}${t(loc, "pxEst")}`,
            ]),
          ]),
        ]),
        el("div", { className: "kv-val" }, [snapshot.title || "(missing)"]),
        createMeterBar(snapshot.titlePixelWidth, SERP_LIMITS.titleMaxDesktopPx, !snapshot.title),
      ]),

      el("div", { className: "kv-item" }, [
        el("div", { className: "kv-head" }, [
          el("span", {}, [t(loc, "labelDesc")]),
          el("div", { className: "filter-group" }, [
            makeMetaCopyBtn(snapshot.metaDescription, t(loc, "labelDesc")),
            (snapshot.metaDescriptionCount ?? 0) > 1
              ? el("span", { className: "pill pill-warn" }, [
                  `MULTI (${snapshot.metaDescriptionCount})`,
                ])
              : null,
            el("span", { className: descBadgeTone }, [
              `${snapshot.metaDescriptionLength} ${t(loc, "chars")} · ${snapshot.metaDescriptionPixelWidth}/${SERP_LIMITS.descMaxDesktopPx}${t(loc, "pxEst")}`,
            ]),
          ]),
        ]),
        el("div", { className: "kv-val" }, [snapshot.metaDescription || "(missing)"]),
        createMeterBar(
          snapshot.metaDescriptionPixelWidth,
          SERP_LIMITS.descMaxDesktopPx,
          !snapshot.metaDescription
        ),
      ]),

      el("div", { className: "kv-item" }, [
        el("div", { className: "kv-head" }, [
          el("span", {}, [t(loc, "labelCanonical")]),
          el("div", { className: "filter-group" }, [
            makeMetaCopyBtn(snapshot.canonical || headerCanon || "", t(loc, "labelCanonical")),
            el(
              "span",
              {
                className:
                  snapshot.canonicalCount === 1
                    ? normHtmlCanon === normPageUrl
                      ? "pill pill-ok"
                      : "pill pill-accent"
                    : "pill pill-warn",
              },
              [
                snapshot.canonicalCount === 0
                  ? "MISSING"
                  : snapshot.canonicalCount > 1
                    ? `MULTI (${snapshot.canonicalCount})`
                    : normHtmlCanon === normPageUrl
                      ? "SELF"
                      : "EXTERNAL/ALT",
              ]
            ),
          ]),
        ]),
        el("div", { className: "kv-val" }, [snapshot.canonical || "(none)"]),
        headerCanon
          ? el("div", { className: "muted mono" }, [`HTTP Link: ${headerCanon}`])
          : null,
      ]),

      el("div", { className: "kv-item" }, [
        el("div", { className: "kv-head" }, [
          el("span", {}, [t(loc, "labelRobots")]),
          (() => {
            const effectiveNoindex =
              geo?.robots.pageDirectives.noindex ??
              (parsePageAiDirectives(snapshot.metaRobots, snapshot.metaGooglebot, xRobotsHeader)
                .noindex ||
                Boolean(session?.htmlNoindex));
            return el("span", { className: effectiveNoindex ? "pill pill-crit" : "pill pill-ok" }, [
              effectiveNoindex ? "NOINDEX" : "ALLOW",
            ]);
          })(),
        ]),
        el("div", { className: "kv-val" }, [
          `HTML: ${snapshot.metaRobots || "(default index,follow)"}${snapshot.metaGooglebot ? ` · Googlebot: ${snapshot.metaGooglebot}` : ""} · X-Robots-Tag: ${xRobotsHeader || "(none)"}`,
        ]),
      ]),

      snapshot.metaRefresh
        ? el("div", { className: "kv-item" }, [
            el("div", { className: "kv-head" }, [
              el("span", {}, [t(loc, "labelMetaRefresh")]),
              el(
                "span",
                {
                  className:
                    snapshot.metaRefresh.delaySec > 15 ? "pill pill-crit" : "pill pill-warn",
                },
                [`${snapshot.metaRefresh.delaySec}s`]
              ),
            ]),
            el("div", { className: "kv-val" }, [
              snapshot.metaRefresh.targetUrl
                ? `${snapshot.metaRefresh.raw} → ${snapshot.metaRefresh.targetUrl}`
                : snapshot.metaRefresh.raw,
            ]),
          ])
        : null,

      geo?.sitemap
        ? el("div", { className: "kv-item" }, [
            el("div", { className: "kv-head" }, [
              el("span", {}, [t(loc, "labelSitemap")]),
              el(
                "span",
                {
                  className:
                    geo.sitemap.status === "VALID_URLSET" || geo.sitemap.status === "VALID_INDEX"
                      ? "pill pill-ok"
                      : geo.sitemap.status === "INVALID_SOFT_404" ||
                          geo.sitemap.status === "INVALID_XML"
                        ? "pill pill-crit"
                        : "pill pill-neutral",
                },
                [geo.sitemap.status]
              ),
            ]),
            el("div", { className: "kv-val" }, [geo.sitemap.fetchedUrl]),
            el("div", { className: "muted" }, [
              pickText(loc, geo.sitemap.reasonEn, geo.sitemap.reasonZh),
            ]),
          ])
        : null,

      el("div", { className: "kv-item" }, [
        el("div", { className: "kv-head" }, [el("span", {}, [t(loc, "labelLangViewport")])]),
        el("div", { className: "kv-val" }, [
          `lang="${snapshot.lang || "—"}" · charset=${snapshot.charset} · viewport="${snapshot.viewport || "missing"}"`,
        ]),
      ]),
    ]),
  ]);

  // 4. Live Core Web Vitals 4-Card Grid
  const cwv = snapshot.cwv;
  const ttfbRate = rateCwvMetric(cwv.ttfbMs, CWV_THRESHOLDS.ttfb.good, CWV_THRESHOLDS.ttfb.poor);
  const lcpRate = rateCwvMetric(cwv.lcpMs, CWV_THRESHOLDS.lcp.good, CWV_THRESHOLDS.lcp.poor);
  const clsRate = rateCwvMetric(cwv.clsScore, CWV_THRESHOLDS.cls.good, CWV_THRESHOLDS.cls.poor);
  const inpRate = rateCwvMetric(cwv.inpMs, CWV_THRESHOLDS.inp.good, CWV_THRESHOLDS.inp.poor);

  function buildCwvCard(
    metric: string,
    formattedValue: string,
    rating: { pillClass: string; label: string },
    selector: string | null
  ): HTMLElement {
    return el("div", { className: "cwv-card" }, [
      el("div", { className: "cwv-header" }, [
        el("strong", {}, [metric]),
        el("span", { className: rating.pillClass }, [rating.label]),
      ]),
      el("div", { className: "cwv-val" }, [formattedValue]),
      selector
        ? el(
            "button",
            {
              type: "button",
              className: "btn btn-xs",
              title: selector,
              onClick: () => void ctx.highlightSelector(selector, metric),
            },
            [`${t(loc, "locateInPage")}: ${selector.slice(0, 22)}`]
          )
        : null,
    ]);
  }

  const cwvCard = el("div", { className: "card" }, [
    el("h2", { className: "section-title" }, [t(loc, "cwvHeading")]),
    el("div", { className: "cwv-grid" }, [
      buildCwvCard("TTFB", cwv.ttfbMs !== null ? `${cwv.ttfbMs} ms` : "—", ttfbRate, null),
      buildCwvCard("LCP", cwv.lcpMs !== null ? `${cwv.lcpMs} ms` : "—", lcpRate, cwv.lcpSelector),
      buildCwvCard(
        "CLS",
        cwv.clsScore !== null ? cwv.clsScore.toFixed(3) : "0.000",
        clsRate,
        cwv.clsSelector
      ),
      buildCwvCard("INP", cwv.inpMs !== null ? `${cwv.inpMs} ms` : "—", inpRate, cwv.inpSelector),
    ]),
  ]);

  // 5. Hreflang Matrix (Merged HTML <link> + RFC 8288 HTTP Link Header)
  const mergedHreflangs = getMergedHreflangs(session, snapshot);
  const hlAudit = auditHreflangCluster({
    hreflangs: mergedHreflangs,
    pageUrl: snapshot.url,
    canonicalUrl: snapshot.canonical || headerCanon,
  });

  const hreflangSummaryPills: HTMLElement[] = [];
  if (mergedHreflangs.length === 0) {
    hreflangSummaryPills.push(el("span", { className: "pill pill-neutral" }, ["0"]));
  } else {
    hreflangSummaryPills.push(
      el("span", { className: hlAudit.hasSelfReference ? "pill pill-ok" : "pill pill-crit" }, [
        hlAudit.hasSelfReference ? "SELF OK" : "NO SELF-REF",
      ])
    );
    if (hlAudit.conflictingCodes.length > 0) {
      hreflangSummaryPills.push(
        el("span", { className: "pill pill-crit" }, [
          `CONFLICT ×${hlAudit.conflictingCodes.length}`,
        ])
      );
    }
    hreflangSummaryPills.push(
      el("span", { className: hlAudit.hasXDefault ? "pill pill-ok" : "pill pill-warn" }, [
        hlAudit.hasXDefault ? `${mergedHreflangs.length} · x-default` : `${mergedHreflangs.length} · no x-default`,
      ])
    );
  }

  const hreflangCard = el("div", { className: "card" }, [
    el("h2", { className: "section-title" }, [
      t(loc, "hreflangHeading"),
      el("div", { className: "filter-group" }, hreflangSummaryPills),
    ]),
    mergedHreflangs.length === 0
      ? el("div", { className: "muted" }, [t(loc, "noHreflang")])
      : el("table", { className: "data-table" }, [
          el("thead", {}, [
            el("tr", {}, [
              el("th", {}, [t(loc, "colCode")]),
              el("th", {}, [t(loc, "colIso")]),
              el("th", {}, [t(loc, "colTargetUrl")]),
            ]),
          ]),
          el(
            "tbody",
            {},
            mergedHreflangs.map((hl, idx) => {
              const isSelf = hlAudit.selfReferencedIndices.has(idx);
              const isConflict = hlAudit.conflictingCodeSet.has(hl.hreflang.trim().toLowerCase());
              const srcLabel = hl.source === "http" || hl.source === "header" ? "HTTP" : "HTML";
              return el("tr", {}, [
                el("td", { className: "mono" }, [
                  el("div", { className: "filter-group" }, [
                    el("strong", {}, [hl.hreflang || "(empty)"]),
                    el(
                      "span",
                      { className: srcLabel === "HTTP" ? "pill pill-accent" : "pill pill-neutral" },
                      [srcLabel]
                    ),
                  ]),
                ]),
                el("td", {}, [
                  el("div", { className: "filter-group" }, [
                    el("span", { className: hl.validCode ? "pill pill-ok" : "pill pill-crit" }, [
                      hl.validCode ? "VALID" : "INVALID",
                    ]),
                    isSelf ? el("span", { className: "pill pill-ok" }, ["SELF"]) : null,
                    isConflict ? el("span", { className: "pill pill-crit" }, ["CONFLICT"]) : null,
                  ]),
                ]),
                el("td", { className: "mono" }, [hl.href]),
              ]);
            })
          ),
        ]),
  ]);

  mountSafeChildren(
    container,
    el("div", { className: "panel-inner" }, [
      healthCard,
      issuesSection,
      serpPreviewCard,
      coreMetaCard,
      cwvCard,
      hreflangCard,
    ])
  );
}
