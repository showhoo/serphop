/**
 * Tab 1 — Overview: SEO Health Score (0-100), Priority Critical/Warning Issue Cards,
 * Title & Description Pixel/Char Meters, Canonical & Indexability Verdict, Live CWV, and Hreflang Table.
 */
import { extractCanonicalFromLinkHeader } from "../../analyzers/header-conflicts.js";
import { CWV_THRESHOLDS, SERP_LIMITS } from "../../shared/constants.js";
import { el, mountSafeChildren } from "../../shared/dom-safe.js";
import { pickText, t } from "../../shared/i18n.js";
import type { DomSeoSnapshot, GeoAuditResult, HealthScoreResult, TabHopSession } from "../../shared/types.js";
import { severityToPillClass, type UiActionContext } from "../ui-helpers.js";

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

  // 3. Core Meta & Canonical / Robots Card
  const finalHop = session?.hops[session.hops.length - 1];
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

  const coreMetaCard = el("div", { className: "card" }, [
    el("h2", { className: "section-title" }, [t(loc, "onPageCore")]),
    el("div", { className: "kv-list" }, [
      el("div", { className: "kv-item" }, [
        el("div", { className: "kv-head" }, [
          el("span", {}, [t(loc, "labelTitle")]),
          el("span", { className: titleBadgeTone }, [
            `${snapshot.titleLength} ${t(loc, "chars")} · ${snapshot.titlePixelWidth}/${SERP_LIMITS.titleMaxDesktopPx}${t(loc, "pxEst")}`,
          ]),
        ]),
        el("div", { className: "kv-val" }, [snapshot.title || "(missing)"]),
        createMeterBar(snapshot.titlePixelWidth, SERP_LIMITS.titleMaxDesktopPx, !snapshot.title),
      ]),

      el("div", { className: "kv-item" }, [
        el("div", { className: "kv-head" }, [
          el("span", {}, [t(loc, "labelDesc")]),
          el("span", { className: descBadgeTone }, [
            `${snapshot.metaDescriptionLength} ${t(loc, "chars")} · ${snapshot.metaDescriptionPixelWidth}/${SERP_LIMITS.descMaxDesktopPx}${t(loc, "pxEst")}`,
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
          el(
            "span",
            {
              className:
                snapshot.canonicalCount === 1
                  ? snapshot.canonical === snapshot.url
                    ? "pill pill-ok"
                    : "pill pill-accent"
                  : "pill pill-warn",
            },
            [
              snapshot.canonicalCount === 0
                ? "MISSING"
                : snapshot.canonicalCount > 1
                  ? `MULTI (${snapshot.canonicalCount})`
                  : snapshot.canonical === snapshot.url
                    ? "SELF"
                    : "EXTERNAL/ALT",
            ]
          ),
        ]),
        el("div", { className: "kv-val" }, [snapshot.canonical || "(none)"]),
        headerCanon
          ? el("div", { className: "muted mono" }, [`HTTP Link: ${headerCanon}`])
          : null,
      ]),

      el("div", { className: "kv-item" }, [
        el("div", { className: "kv-head" }, [
          el("span", {}, [t(loc, "labelRobots")]),
          el(
            "span",
            { className: geo?.robots.pageDirectives.noindex ? "pill pill-crit" : "pill pill-ok" },
            [geo?.robots.pageDirectives.noindex ? "NOINDEX" : "ALLOW"]
          ),
        ]),
        el("div", { className: "kv-val" }, [
          `HTML: ${snapshot.metaRobots || "(default index,follow)"} · X-Robots-Tag: ${xRobotsHeader || "(none)"}`,
        ]),
      ]),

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

  // 5. Hreflang Matrix
  const hasXDefault = snapshot.hreflangs.some((h) => h.isXDefault);
  const hreflangCard = el("div", { className: "card" }, [
    el("h2", { className: "section-title" }, [
      t(loc, "hreflangHeading"),
      snapshot.hreflangs.length > 0
        ? el("span", { className: hasXDefault ? "pill pill-ok" : "pill pill-warn" }, [
            hasXDefault ? `${snapshot.hreflangs.length} · x-default OK` : `${snapshot.hreflangs.length} · No x-default`,
          ])
        : el("span", { className: "pill pill-neutral" }, ["0"]),
    ]),
    snapshot.hreflangs.length === 0
      ? el("div", { className: "muted" }, [t(loc, "noHreflang")])
      : el("table", { className: "data-table" }, [
          el("thead", {}, [
            el("tr", {}, [
              el("th", {}, ["Code"]),
              el("th", {}, ["ISO"]),
              el("th", {}, ["Target URL"]),
            ]),
          ]),
          el(
            "tbody",
            {},
            snapshot.hreflangs.map((hl) =>
              el("tr", {}, [
                el("td", { className: "mono" }, [hl.hreflang]),
                el("td", {}, [
                  el("span", { className: hl.validCode ? "pill pill-ok" : "pill pill-crit" }, [
                    hl.validCode ? "VALID" : "INVALID",
                  ]),
                ]),
                el("td", { className: "mono" }, [hl.href]),
              ])
            )
          ),
        ]),
  ]);

  mountSafeChildren(
    container,
    el("div", { className: "panel-inner" }, [
      healthCard,
      issuesSection,
      coreMetaCard,
      cwvCard,
      hreflangCard,
    ])
  );
}
