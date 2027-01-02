/**
 * Tab 6 — Media & Social: Open Graph & X / Twitter Card Visual Previews
 * (strict `https?://` check + `referrerPolicy="no-referrer"` + inert SVG fallback)
 * and Missing Alt / LCP `loading="lazy"` Media Audit with Click-to-Highlight.
 */
import {
  createSocialFallbackSvgDataUri,
  el,
  mountSafeChildren,
  sanitizeImageSrc,
} from "../../shared/dom-safe.js";
import { pickText, t } from "../../shared/i18n.js";
import type { DomSeoSnapshot } from "../../shared/types.js";
import type { UiActionContext } from "../ui-helpers.js";

function buildSocialPreviewCard(params: {
  networkLabel: string;
  imageUrl: string | null;
  domain: string;
  title: string;
  description: string;
  cardTypeBadge: string;
  locale: "en" | "zh-CN";
}): HTMLElement {
  const fallbackUri = createSocialFallbackSvgDataUri(
    params.imageUrl
      ? pickText(params.locale, "Image blocked or unreachable", "图片无法加载或被拦截")
      : pickText(params.locale, "No og:image / twitter:image", "未声明社交预览图")
  );

  const imgEl = el("img", {
    className: "social-img",
    src: params.imageUrl ?? undefined,
    alt: params.title || pickText(params.locale, "Social preview", "社交卡片预览"),
    referrerPolicy: "no-referrer",
  });
  if (!params.imageUrl) {
    // Assign internal trusted SVG data URI directly without loosening sanitizeImageSrc for untrusted webpages
    imgEl.src = fallbackUri;
  }
  imgEl.addEventListener("error", () => {
    if (imgEl.src !== fallbackUri) {
      imgEl.src = fallbackUri;
    }
  });

  return el("div", { className: "social-preview" }, [
    imgEl,
    el("div", { className: "social-meta" }, [
      el("div", { className: "kv-head" }, [
        el("span", { className: "social-domain" }, [`${params.networkLabel} · ${params.domain}`]),
        el("span", { className: "pill pill-neutral" }, [params.cardTypeBadge]),
      ]),
      el("div", { className: "social-title" }, [
        params.title || pickText(params.locale, "(missing social title)", "（缺失社交卡片标题）"),
      ]),
      el("div", { className: "social-desc" }, [
        (
          params.description ||
          pickText(params.locale, "(missing social description)", "（缺失社交卡片描述）")
        ).slice(0, 160),
      ]),
    ]),
  ]);
}

export function renderMediaSocialTab(
  container: HTMLElement,
  data: {
    snapshot: DomSeoSnapshot | null;
  },
  ctx: UiActionContext
): void {
  const { snapshot } = data;
  const loc = ctx.locale;

  if (!snapshot) {
    mountSafeChildren(
      container,
      el("div", { className: "panel-inner" }, [
        el("div", { className: "card muted" }, [t(loc, "noMediaSnapshot")]),
      ])
    );
    return;
  }

  let domain = snapshot.origin;
  try {
    domain = new URL(snapshot.url).hostname;
  } catch {
    domain = snapshot.url;
  }

  const og = snapshot.social.og;
  const tw = snapshot.social.twitter;

  const ogImgSafe = sanitizeImageSrc(og["og:image"] || og["og:image:url"], snapshot.url);
  const twImgSafe = sanitizeImageSrc(tw["twitter:image"] || tw["twitter:image:src"], snapshot.url) ?? ogImgSafe;

  // 1. Open Graph & X Card Visual Previews
  const socialCard = el("div", { className: "card" }, [
    el("h2", { className: "section-title" }, [t(loc, "socialHeading")]),
    el("div", { className: "kv-list" }, [
      buildSocialPreviewCard({
        networkLabel: "Open Graph",
        imageUrl: ogImgSafe,
        domain,
        title: og["og:title"] || snapshot.title,
        description: og["og:description"] || snapshot.metaDescription,
        cardTypeBadge: og["og:type"] || "website",
        locale: loc,
      }),
      buildSocialPreviewCard({
        networkLabel: "X / Twitter",
        imageUrl: twImgSafe,
        domain,
        title: tw["twitter:title"] || og["og:title"] || snapshot.title,
        description: tw["twitter:description"] || og["og:description"] || snapshot.metaDescription,
        cardTypeBadge: tw["twitter:card"] || "summary_large_image",
        locale: loc,
      }),
    ]),
  ]);

  // 2. Images, Alt Attributes & LCP Media Audit
  const ic = snapshot.imageCounts;
  const prioritizedImages = [...snapshot.images].sort((a, b) => {
    const scoreA = (a.isMissingAlt ? 4 : 0) + (a.lazyAboveFoldWarning ? 4 : 0) + (a.isOversized ? 2 : 0);
    const scoreB = (b.isMissingAlt ? 4 : 0) + (b.lazyAboveFoldWarning ? 4 : 0) + (b.isOversized ? 2 : 0);
    return scoreB - scoreA;
  });

  const mediaCard = el("div", { className: "card" }, [
    el("h2", { className: "section-title" }, [
      t(loc, "mediaHeading"),
      el("span", { className: "pill pill-neutral" }, [
        pickText(loc, `${ic.total} imgs`, `${ic.total} 张`),
      ]),
    ]),
    el("div", { className: "filter-group" }, [
      el("span", { className: ic.missingAlt > 0 ? "pill pill-crit" : "pill pill-ok" }, [
        `${t(loc, "mediaMissingAlt")}: ${ic.missingAlt}`,
      ]),
      el("span", { className: ic.lazyAboveFold > 0 ? "pill pill-warn" : "pill pill-ok" }, [
        `${t(loc, "mediaAboveFoldLazy")}: ${ic.lazyAboveFold}`,
      ]),
      el("span", { className: ic.oversized > 0 ? "pill pill-warn" : "pill pill-neutral" }, [
        `${t(loc, "mediaOversized")}: ${ic.oversized}`,
      ]),
      el("span", { className: "pill pill-neutral" }, [
        `${t(loc, "mediaDecorative")}: ${ic.decorative}`,
      ]),
    ]),
    el(
      "div",
      { className: "kv-list" },
      prioritizedImages.slice(0, 100).map((img) => {
        const badges: HTMLElement[] = [];
        if (img.isMissingAlt) badges.push(el("span", { className: "pill pill-crit" }, ["MISSING ALT"]));
        else if (img.isDecorative) badges.push(el("span", { className: "pill pill-neutral" }, ['alt=""']));
        else badges.push(el("span", { className: "pill pill-ok" }, ["ALT OK"]));

        if (img.lazyAboveFoldWarning) {
          badges.push(el("span", { className: "pill pill-crit" }, ['LCP HAZARD: loading="lazy"']));
        }
        if (img.missingHighPriorityWarning) {
          badges.push(el("span", { className: "pill pill-warn" }, ["suggest fetchpriority=high"]));
        }
        if (img.isOversized) {
          badges.push(
            el("span", { className: "pill pill-warn" }, [
              `${img.naturalWidth}×${img.naturalHeight} → ${img.renderedWidth}×${img.renderedHeight}`,
            ])
          );
        }
        if (img.isLegacyFormat) {
          badges.push(el("span", { className: "pill pill-neutral" }, [img.format.toUpperCase()]));
        }

        return el("div", { className: "kv-item" }, [
          el("div", { className: "kv-head" }, [
            el("div", { className: "filter-group" }, badges),
            img.selector
              ? el(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-xs",
                    onClick: () => void ctx.highlightSelector(img.selector, "Image"),
                  },
                  [t(loc, "locateInPage")]
                )
              : null,
          ]),
          img.alt ? el("div", {}, [`alt="${img.alt.slice(0, 90)}"`]) : null,
          el("div", { className: "mono muted" }, [(img.resolvedUrl || img.src || "(inline)").slice(0, 110)]),
        ]);
      })
    ),
  ]);

  mountSafeChildren(
    container,
    el("div", { className: "panel-inner" }, [socialCard, mediaCard])
  );
}
