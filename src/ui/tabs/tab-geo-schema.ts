/**
 * Tab 4 — 2026 GEO & Schema: GEO Readiness Score (0-100), Path-Matched Live AI Retrieval Bots (8)
 * vs Model Training Crawlers (6), `/llms.txt` & `/llms-full.txt` Soft-404 Validator,
 * and Collapsible JSON-LD `@graph` Entity Tree.
 */
import { el, mountSafeChildren } from "../../shared/dom-safe.js";
import { pickText, t } from "../../shared/i18n.js";
import type {
  BotAccessEvaluation,
  DomSeoSnapshot,
  GeoAuditResult,
  LlmsValidationResult,
  SitemapValidationResult,
} from "../../shared/types.js";
import type { UiActionContext } from "../ui-helpers.js";

function renderBotTable(bots: BotAccessEvaluation[], isRetrieval: boolean, locale: "en" | "zh-CN"): HTMLElement {
  return el("table", { className: "data-table" }, [
    el("thead", {}, [
      el("tr", {}, [
        el("th", {}, [t(locale, "colBotToken")]),
        el("th", {}, [t(locale, "colAccess")]),
        el("th", {}, [t(locale, "colMatchedRule")]),
      ]),
    ]),
    el(
      "tbody",
      {},
      bots.map((bot) => {
        const pillClass = bot.allowed
          ? "pill pill-ok"
          : isRetrieval
            ? "pill pill-crit"
            : "pill pill-accent";
        return el("tr", {}, [
          el("td", {}, [
            el("div", { className: "mono" }, [el("strong", {}, [bot.token])]),
            el("div", { className: "muted" }, [pickText(locale, bot.purposeEn, bot.purposeZh)]),
          ]),
          el("td", {}, [el("span", { className: pillClass }, [bot.allowed ? "ALLOW" : "BLOCK"])]),
          el("td", { className: "mono" }, [`[${bot.matchedAgentGroup}] ${bot.matchedRule}`]),
        ]);
      })
    ),
  ]);
}

function renderLlmsRow(res: LlmsValidationResult, locale: "en" | "zh-CN"): HTMLElement {
  const pillClass =
    res.status === "VALID"
      ? "pill pill-ok"
      : res.status === "INVALID_SOFT_404" || res.status === "INVALID_FORMAT"
        ? "pill pill-crit"
        : "pill pill-neutral";

  return el("div", { className: "kv-item" }, [
    el("div", { className: "kv-head" }, [
      el("span", { className: "mono" }, [`/${res.kind}`]),
      el("span", { className: pillClass }, [res.status]),
    ]),
    res.h1Title ? el("div", { className: "mono" }, [`# ${res.h1Title}`]) : null,
    el("div", { className: "muted" }, [pickText(locale, res.reasonEn, res.reasonZh)]),
  ]);
}

function renderSitemapRow(res: SitemapValidationResult, locale: "en" | "zh-CN"): HTMLElement {
  const pillClass =
    res.status === "VALID_URLSET" || res.status === "VALID_INDEX"
      ? "pill pill-ok"
      : res.status === "INVALID_SOFT_404" || res.status === "INVALID_XML"
        ? "pill pill-crit"
        : "pill pill-neutral";

  return el("div", { className: "kv-item" }, [
    el("div", { className: "kv-head" }, [
      el("div", { className: "filter-group" }, [
        el("span", { className: "mono" }, ["Sitemap XML"]),
        el(
          "span",
          { className: res.source === "robots.txt" ? "pill pill-accent" : "pill pill-neutral" },
          [res.source === "robots.txt" ? "robots.txt" : "/sitemap.xml"]
        ),
      ]),
      el("span", { className: pillClass }, [res.status]),
    ]),
    el("div", { className: "mono" }, [res.fetchedUrl]),
    el("div", { className: "muted" }, [pickText(locale, res.reasonEn, res.reasonZh)]),
  ]);
}

export function renderGeoSchemaTab(
  container: HTMLElement,
  data: {
    geo: GeoAuditResult | null;
    snapshot: DomSeoSnapshot | null;
  },
  ctx: UiActionContext
): void {
  const { geo, snapshot } = data;
  const loc = ctx.locale;

  if (!geo) {
    mountSafeChildren(
      container,
      el("div", { className: "panel-inner" }, [
        el("div", { className: "card muted" }, [t(loc, "loadingGeo")]),
      ])
    );
    return;
  }

  const toneClass = geo.score >= 80 ? "pill-ok" : geo.score >= 55 ? "pill-warn" : "pill-crit";
  const pd = geo.robots.pageDirectives;

  const directiveBadges: HTMLElement[] = [];
  if (pd.noai) directiveBadges.push(el("span", { className: "pill pill-warn" }, ["noai"]));
  if (pd.noimageai) directiveBadges.push(el("span", { className: "pill pill-warn" }, ["noimageai"]));
  if (pd.nosnippet) directiveBadges.push(el("span", { className: "pill pill-crit" }, ["nosnippet"]));
  if (pd.maxSnippetZero) directiveBadges.push(el("span", { className: "pill pill-crit" }, ["max-snippet:0"]));

  // 1. GEO Score Summary
  const scoreCard = el("div", { className: "card" }, [
    el("div", { className: "score-banner" }, [
      el("div", {}, [
        el("div", { className: "section-title" }, [
          t(loc, "geoScoreTitle"),
          ...directiveBadges,
        ]),
        el(
          "div",
          { className: "kv-list" },
          (loc === "zh-CN" ? geo.notesZh : geo.notesEn).map((note) =>
            el("div", { className: "muted" }, [`• ${note}`])
          )
        ),
      ]),
      el("div", { className: `score-circle ${toneClass}` }, [`${geo.score}`]),
    ]),
  ]);

  // 2. Live AI Retrieval Bots (8)
  const retrievalCard = el("div", { className: "card" }, [
    el("h2", { className: "section-title" }, [
      t(loc, "retrievalBotsHeading"),
      el(
        "span",
        { className: geo.robots.blockedRetrievalCount === 0 ? "pill pill-ok" : "pill pill-crit" },
        [`${8 - geo.robots.blockedRetrievalCount}/8 ALLOW`]
      ),
    ]),
    renderBotTable(geo.robots.retrievalBots, true, loc),
  ]);

  // 3. Model Training Crawlers (6)
  const trainingCard = el("div", { className: "card" }, [
    el("h2", { className: "section-title" }, [
      t(loc, "trainingBotsHeading"),
      el("span", { className: "pill pill-neutral" }, [
        `${geo.robots.blockedTrainingCount}/6 BLOCKED`,
      ]),
    ]),
    renderBotTable(geo.robots.trainingBots, false, loc),
  ]);

  // 4. /llms.txt, /llms-full.txt & Primary Sitemap XML Verification
  const llmsCard = el("div", { className: "card" }, [
    el("h2", { className: "section-title" }, [t(loc, "llmsHeading")]),
    el("div", { className: "kv-list" }, [
      renderLlmsRow(geo.llmsTxt, loc),
      renderLlmsRow(geo.llmsFullTxt, loc),
      geo.sitemap ? renderSitemapRow(geo.sitemap, loc) : null,
    ]),
  ]);

  // 5. Schema.org JSON-LD @graph Entity Tree
  const rawBlocksFormatted = (snapshot?.jsonLdBlocks ?? [])
    .map((b) => {
      try {
        return JSON.stringify(JSON.parse(b), null, 2);
      } catch {
        return b;
      }
    })
    .join("\n\n");

  const schemaChildren: HTMLElement[] = [];

  for (const err of geo.schema.syntaxErrors) {
    schemaChildren.push(
      el("div", { className: "card card-crit" }, [
        el("div", { className: "kv-head" }, [
          el("span", {}, [
            pickText(
              loc,
              `Block #${err.blockIndex} Syntax Error (Line ${err.line}, Col ${err.column})`,
              `第 #${err.blockIndex} 块语法错误（第 ${err.line} 行，第 ${err.column} 列）`
            ),
          ]),
          el("span", { className: "pill pill-crit" }, [`offset ${err.offset}`]),
        ]),
        el("div", { className: "mono muted" }, [err.message]),
        err.snippet ? el("div", { className: "diff-box mono" }, [err.snippet]) : null,
      ])
    );
  }

  if (geo.schema.entities.length === 0 && geo.schema.syntaxErrors.length === 0) {
    schemaChildren.push(el("div", { className: "muted" }, [t(loc, "noSchema")]));
  } else {
    for (const ent of geo.schema.entities) {
      schemaChildren.push(
        el("details", { className: "compact-details card" }, [
          el("summary", {}, [
            `${ent.types.join(", ")} — ${ent.name.slice(0, 48)} `,
            ent.missingFields.length > 0
              ? el("span", { className: "pill pill-warn" }, [
                  pickText(loc, `-${ent.missingFields.length} fields`, `缺 ${ent.missingFields.length} 项`),
                ])
              : el("span", { className: "pill pill-ok" }, [pickText(loc, "COMPLETE", "完整")]),
            ent.authoritySameAs.length > 0
              ? el("span", { className: "pill pill-accent" }, [`sameAs ×${ent.authoritySameAs.length}`])
              : null,
          ]),
          el("div", { className: "kv-list", style: { width: "100%" } }, [
            ent.id ? el("div", { className: "mono muted" }, [`@id: ${ent.id}`]) : null,
            ent.missingFields.length > 0
              ? el("div", { className: "mono", style: { color: "var(--warn-fg)" } }, [
                  `${t(loc, "missingRecommendedFields")}: ${ent.missingFields.join(", ")}`,
                ])
              : null,
            ent.sameAs.length > 0
              ? el("div", { className: "mono" }, [`sameAs: ${ent.sameAs.join(", ")}`])
              : null,
            el("pre", { className: "diff-box mono" }, [
              JSON.stringify(ent.raw, null, 2).slice(0, 2400),
            ]),
          ]),
        ])
      );
    }
  }

  const schemaCard = el("div", { className: "card" }, [
    el("div", { className: "toolbar-row" }, [
      el("h2", { className: "section-title" }, [
        t(loc, "schemaHeading"),
        el("span", { className: "pill pill-neutral" }, [`${geo.schema.entities.length}`]),
      ]),
      rawBlocksFormatted
        ? el(
            "button",
            {
              type: "button",
              className: "btn btn-xs",
              onClick: () => void ctx.copyText(rawBlocksFormatted, "JSON-LD"),
            },
            [t(loc, "copyJsonLd")]
          )
        : null,
    ]),
    el("div", { className: "kv-list" }, schemaChildren),
  ]);

  mountSafeChildren(
    container,
    el("div", { className: "panel-inner" }, [
      scoreCard,
      retrievalCard,
      trainingCard,
      llmsCard,
      schemaCard,
    ])
  );
}
