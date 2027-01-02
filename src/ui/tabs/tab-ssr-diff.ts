/**
 * Tab 3 — SSR vs CSR Semantic Differ: CSR Reliance Ratio %, Same-Origin Session vs
 * Clean Crawler (Cookie-less) toggle, Mismatch filter, and 9-Signal Semantic Diff Cards.
 */
import { el, mountSafeChildren } from "../../shared/dom-safe.js";
import { pickText, t, type I18nKey } from "../../shared/i18n.js";
import type { SsrDiffResult, SsrDiffVerdict, SsrFetchMode } from "../../shared/types.js";
import type { UiActionContext } from "../ui-helpers.js";

let showMismatchesOnly = false;

function verdictPillClass(verdict: SsrDiffVerdict): string {
  if (verdict === "CRITICAL" || verdict === "CSR_ONLY") return "pill pill-crit";
  if (verdict === "MODIFIED" || verdict === "SSR_ONLY") return "pill pill-warn";
  return "pill pill-ok";
}

export function renderSsrDiffTab(
  container: HTMLElement,
  data: {
    ssrDiff: SsrDiffResult | null;
    currentMode: SsrFetchMode;
  },
  ctx: UiActionContext
): void {
  const { ssrDiff, currentMode } = data;
  const loc = ctx.locale;

  // 1. Mode & Filter Controls + CSR Reliance Ratio Card
  const reliancePct = ssrDiff?.csrReliancePct ?? 0;
  const relianceTone =
    reliancePct > 75 ? "pill-crit" : reliancePct > 40 ? "pill-warn" : "pill-ok";

  const headerCard = el("div", { className: "card" }, [
    el("div", { className: "score-banner" }, [
      el("div", {}, [
        el("div", { className: "section-title" }, [t(loc, "ssrRelianceTitle")]),
        ssrDiff && !ssrDiff.error
          ? el("div", { className: "mono" }, [
              pickText(
                loc,
                `SSR: ${ssrDiff.ssrWordCount} words · CSR: ${ssrDiff.csrWordCount} words`,
                `SSR: ${ssrDiff.ssrWordCount} 词 · CSR: ${ssrDiff.csrWordCount} 词`
              ),
            ])
          : el("div", { className: "muted" }, [ssrDiff?.error ?? "—"]),
      ]),
      el("div", { className: `score-circle ${relianceTone}` }, [`${reliancePct}%`]),
    ]),
    el("div", { className: "meter-track" }, [
      el("div", {
        className:
          reliancePct > 75
            ? "meter-fill meter-crit"
            : reliancePct > 40
              ? "meter-fill meter-warn"
              : "meter-fill meter-ok",
        style: { width: `${Math.min(100, reliancePct)}%` },
      }),
    ]),
    el("div", { className: "toolbar-row", style: { width: "100%" } }, [
      el("div", { className: "filter-group" }, [
        el(
          "button",
          {
            type: "button",
            className: `btn btn-xs ${currentMode === "same-origin" ? "btn-active" : ""}`,
            onClick: () => void ctx.onSsrModeChange("same-origin"),
          },
          [t(loc, "modeSameOrigin")]
        ),
        el(
          "button",
          {
            type: "button",
            className: `btn btn-xs ${currentMode === "clean-crawler" ? "btn-active" : ""}`,
            onClick: () => void ctx.onSsrModeChange("clean-crawler"),
          },
          [t(loc, "modeCleanCrawler")]
        ),
      ]),
      el("div", { className: "filter-group" }, [
        el(
          "button",
          {
            type: "button",
            className: `btn btn-xs ${!showMismatchesOnly ? "btn-active" : ""}`,
            onClick: () => {
              showMismatchesOnly = false;
              renderSsrDiffTab(container, data, ctx);
            },
          },
          [t(loc, "filterAllSignals")]
        ),
        el(
          "button",
          {
            type: "button",
            className: `btn btn-xs ${showMismatchesOnly ? "btn-active" : ""}`,
            onClick: () => {
              showMismatchesOnly = true;
              renderSsrDiffTab(container, data, ctx);
            },
          },
          [t(loc, "filterDiffOnly")]
        ),
      ]),
    ]),
  ]);

  const nodes: HTMLElement[] = [headerCard];

  if (ssrDiff?.fatalNoindexDeadlock) {
    nodes.push(
      el("div", { className: "card card-crit" }, [
        el("strong", {}, [
          pickText(
            loc,
            "FATAL DEADLOCK: Raw SSR HTML declares noindex while CSR removes it! Search engines abort before rendering JS.",
            "致命死锁：SSR 原始 HTML 包含 noindex，爬虫在首轮抓取时直接放弃页面，不会进入无头 JS 渲染队列！"
          ),
        ]),
      ])
    );
  }

  if (ssrDiff && !ssrDiff.error) {
    const visibleItems = showMismatchesOnly
      ? ssrDiff.items.filter((item) => item.verdict !== "MATCH")
      : ssrDiff.items;

    for (const item of visibleItems) {
      const labelKey = `sig_${item.id}` as I18nKey;
      const cardTone =
        item.severity === "critical"
          ? "card card-crit"
          : item.severity === "warning"
            ? "card card-warn"
            : "card";

      nodes.push(
        el("div", { className: cardTone }, [
          el("div", { className: "kv-head" }, [
            el("span", {}, [t(loc, labelKey)]),
            el("span", { className: verdictPillClass(item.verdict) }, [item.verdict]),
          ]),
          el("div", { className: "diff-cols" }, [
            el("div", { className: "diff-box" }, [
              el("div", { className: "diff-box-label" }, [t(loc, "colSsr")]),
              el("div", {}, [item.ssrValue]),
            ]),
            el("div", { className: "diff-box" }, [
              el("div", { className: "diff-box-label" }, [t(loc, "colCsr")]),
              el("div", {}, [item.csrValue]),
            ]),
          ]),
          el("div", { className: "muted" }, [pickText(loc, item.detailEn, item.detailZh)]),
        ])
      );
    }
  }

  mountSafeChildren(container, el("div", { className: "panel-inner" }, nodes));
}
