/**
 * Tab 5 — Outline & Links: H1-H6 Indented Outline Tree (Skipped-Level Badges, Click-to-Highlight,
 * Copy Markdown Outline, CSV Export) + Links Filter, Rate-Limited Broken Link Checker (5 req/s), and CSV Export.
 */
import {
  exportCsvHeadings,
  exportCsvLinks,
  formatHeadingsMarkdownOutline,
} from "../../analyzers/report-exporter.js";
import { el, mountSafeChildren } from "../../shared/dom-safe.js";
import { t } from "../../shared/i18n.js";
import type { DomSeoSnapshot, LinkItem } from "../../shared/types.js";
import { buildSlugFilename, type UiActionContext } from "../ui-helpers.js";

type LinkFilterKind = "all" | "internal" | "external" | "nofollow" | "empty";
let activeLinkFilter: LinkFilterKind = "all";
let activeLinkQuery = "";

function filterLinks(links: LinkItem[], filter: LinkFilterKind, rawQuery = ""): LinkItem[] {
  let base = links;
  if (filter === "internal") base = links.filter((l) => l.isInternal);
  else if (filter === "external") base = links.filter((l) => l.isExternal);
  else if (filter === "nofollow") base = links.filter((l) => l.isNofollow);
  else if (filter === "empty") base = links.filter((l) => l.isEmptyAnchor || l.isJsPseudo);

  const q = rawQuery.trim().toLowerCase();
  if (!q) return base;

  return base.filter((l) => {
    const text = `${l.anchorText} ${l.ariaLabel} ${l.imgAlt} ${l.resolvedUrl} ${l.href} ${l.rel.join(" ")}`.toLowerCase();
    return text.includes(q);
  });
}

export function renderContentOutlineTab(
  container: HTMLElement,
  data: {
    snapshot: DomSeoSnapshot | null;
    checkingBrokenLinks: boolean;
    brokenCheckProgress: string;
  },
  ctx: UiActionContext
): void {
  const { snapshot, checkingBrokenLinks, brokenCheckProgress } = data;
  const loc = ctx.locale;

  if (!snapshot) {
    mountSafeChildren(
      container,
      el("div", { className: "panel-inner" }, [
        el("div", { className: "card muted" }, [t(loc, "noDomSnapshot")]),
      ])
    );
    return;
  }

  // 1. Headings H1-H6 Outline Tree
  const countPills = (["h1", "h2", "h3", "h4", "h5", "h6"] as const).map((tag) =>
    el(
      "span",
      {
        className:
          tag === "h1" && (snapshot.headingCounts.h1 ?? 0) === 0
            ? "pill pill-crit"
            : "pill pill-neutral",
      },
      [`${tag.toUpperCase()}:${snapshot.headingCounts[tag] ?? 0}`]
    )
  );

  const headingsCard = el("div", { className: "card" }, [
    el("div", { className: "toolbar-row" }, [
      el("h2", { className: "section-title" }, [t(loc, "outlineHeading")]),
      el("div", { className: "filter-group" }, [
        el(
          "button",
          {
            type: "button",
            className: "btn btn-xs",
            onClick: () =>
              void ctx.copyText(formatHeadingsMarkdownOutline(snapshot.headings), "Outline"),
          },
          [t(loc, "copyOutlineMd")]
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-xs",
            onClick: () =>
              ctx.downloadFile(
                exportCsvHeadings(snapshot.headings),
                buildSlugFilename(snapshot.url, "headings", "csv"),
                "text/csv;charset=utf-8"
              ),
          },
          [t(loc, "exportHeadingsCsv")]
        ),
      ]),
    ]),
    el("div", { className: "filter-group", style: { width: "100%" } }, countPills),
    el(
      "div",
      { className: "kv-list" },
      snapshot.headings.slice(0, 180).map((h) =>
        el(
          "div",
          {
            className: "kv-item",
            style: { paddingInlineStart: `${(h.level - 1) * 12}px` },
          },
          [
            el("div", { className: "kv-head" }, [
              el("div", { className: "filter-group" }, [
                el("span", { className: h.level === 1 ? "pill pill-accent" : "pill pill-neutral" }, [
                  `H${h.level}`,
                ]),
                h.skippedFrom !== undefined
                  ? el("span", { className: "pill pill-warn" }, [
                      `SKIP H${h.skippedFrom}→H${h.level}`,
                    ])
                  : null,
                h.hidden ? el("span", { className: "pill pill-neutral" }, ["HIDDEN"]) : null,
                el("span", {}, [h.text || "(empty heading)"]),
              ]),
              h.selector
                ? el(
                    "button",
                    {
                      type: "button",
                      className: "btn btn-xs",
                      onClick: () => void ctx.highlightSelector(h.selector, `H${h.level}`),
                    },
                    [t(loc, "locateInPage")]
                  )
                : null,
            ]),
          ]
        )
      )
    ),
  ]);

  // 2. Links Audit, Instant Keyword Filter & User-Triggered Broken Link Checker
  const lc = snapshot.linkCounts;
  const linksTbody = el("tbody");
  const matchCountBadge = el("span", { className: "pill pill-neutral" }, ["0"]);

  function renderLinkRows(): void {
    const filteredLinks = filterLinks(snapshot!.links, activeLinkFilter, activeLinkQuery);
    matchCountBadge.textContent = `${filteredLinks.length}`;

    if (filteredLinks.length === 0) {
      mountSafeChildren(
        linksTbody,
        el("tr", {}, [
          el("td", { className: "muted", attrs: { colspan: 3 } }, [t(loc, "noMatchingLinks")]),
        ])
      );
      return;
    }

    mountSafeChildren(
      linksTbody,
      ...filteredLinks.slice(0, 150).map((lnk) => {
        const flags: HTMLElement[] = [];
        if (typeof lnk.checkStatus === "number") {
          const st = lnk.checkStatus;
          const cls = st >= 200 && st < 400 ? "pill pill-ok" : "pill pill-crit";
          flags.push(el("span", { className: cls }, [st > 0 ? String(st) : "ERR"]));
        } else if (lnk.checkStatus === "checking") {
          flags.push(el("span", { className: "pill pill-neutral" }, ["…"]));
        } else if (lnk.checkStatus === "error") {
          flags.push(el("span", { className: "pill pill-crit" }, ["ERR"]));
        }

        if (lnk.isJsPseudo) flags.push(el("span", { className: "pill pill-warn" }, ["JS/PSEUDO"]));
        else if (lnk.isExternal) flags.push(el("span", { className: "pill pill-accent" }, ["EXT"]));
        else flags.push(el("span", { className: "pill pill-neutral" }, ["INT"]));

        if (lnk.isNofollow) flags.push(el("span", { className: "pill pill-warn" }, ["nofollow"]));
        if (lnk.isEmptyAnchor) flags.push(el("span", { className: "pill pill-crit" }, ["EMPTY"]));

        const label = lnk.anchorText || lnk.ariaLabel || lnk.imgAlt || "(no anchor text)";

        return el("tr", {}, [
          el("td", {}, [el("div", { className: "filter-group" }, flags)]),
          el("td", {}, [
            el("div", {}, [label.slice(0, 80)]),
            el("div", { className: "mono muted" }, [(lnk.resolvedUrl || lnk.href).slice(0, 100)]),
          ]),
          el("td", {}, [
            lnk.selector
              ? el(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-xs",
                    title: t(loc, "locateInPage"),
                    attrs: { "aria-label": t(loc, "locateInPage") },
                    onClick: () => void ctx.highlightSelector(lnk.selector, "Link"),
                  },
                  ["⌖"]
                )
              : null,
          ]),
        ]);
      })
    );
  }

  function makeFilterBtn(kind: LinkFilterKind, label: string, count: number): HTMLElement {
    return el(
      "button",
      {
        type: "button",
        className: `btn btn-xs ${activeLinkFilter === kind ? "btn-active" : ""}`,
        onClick: () => {
          activeLinkFilter = kind;
          renderContentOutlineTab(container, data, ctx);
        },
      },
      [`${label} (${count})`]
    );
  }

  renderLinkRows();

  const emptyOrPseudoCount = snapshot.links.filter(
    (l) => l.isEmptyAnchor || l.isJsPseudo
  ).length;

  const linksCard = el("div", { className: "card" }, [
    el("div", { className: "toolbar-row" }, [
      el("h2", { className: "section-title" }, [t(loc, "linksHeading")]),
      el("div", { className: "filter-group" }, [
        el(
          "button",
          {
            type: "button",
            className: "btn btn-xs btn-accent",
            disabled: checkingBrokenLinks,
            onClick: () => void ctx.onRunBrokenLinkCheck(),
          },
          [
            checkingBrokenLinks
              ? `${t(loc, "checkingLinks")} ${brokenCheckProgress}`
              : t(loc, "checkBrokenLinks"),
          ]
        ),
        checkingBrokenLinks
          ? el(
              "button",
              {
                type: "button",
                className: "btn btn-xs btn-danger",
                onClick: () => ctx.onCancelBrokenLinkCheck(),
              },
              [t(loc, "stopBrokenLinks")]
            )
          : null,
        el(
          "button",
          {
            type: "button",
            className: "btn btn-xs",
            onClick: () =>
              ctx.downloadFile(
                exportCsvLinks(snapshot.links),
                buildSlugFilename(snapshot.url, "links", "csv"),
                "text/csv;charset=utf-8"
              ),
          },
          [t(loc, "exportLinksCsv")]
        ),
      ]),
    ]),
    el("div", { className: "filter-group" }, [
      makeFilterBtn("all", t(loc, "filterAll"), lc.total),
      makeFilterBtn("internal", t(loc, "filterInternal"), lc.internal),
      makeFilterBtn("external", t(loc, "filterExternal"), lc.external),
      makeFilterBtn("nofollow", t(loc, "filterNofollow"), lc.nofollow),
      makeFilterBtn("empty", t(loc, "filterEmptyAnchor"), emptyOrPseudoCount),
    ]),
    el("div", { className: "toolbar-row", style: { width: "100%" } }, [
      el("input", {
        type: "search",
        className: "filter-input",
        placeholder: t(loc, "filterLinksPlaceholder"),
        value: activeLinkQuery,
        attrs: { "aria-label": t(loc, "filterLinksPlaceholder") },
        onInput: (ev) => {
          activeLinkQuery = (ev.currentTarget as HTMLInputElement | null)?.value ?? "";
          renderLinkRows();
        },
      }),
      matchCountBadge,
    ]),
    el("table", { className: "data-table" }, [
      el("thead", {}, [
        el("tr", {}, [
          el("th", {}, [t(loc, "colStatusFlags")]),
          el("th", {}, [t(loc, "colAnchorUrl")]),
          el("th", {}, [""]),
        ]),
      ]),
      linksTbody,
    ]),
  ]);

  mountSafeChildren(
    container,
    el("div", { className: "panel-inner" }, [headingsCard, linksCard])
  );
}
