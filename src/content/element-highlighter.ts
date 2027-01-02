/**
 * Unique CSS selector builder & non-intrusive in-page element highlighter (`data-serphop-highlight`).
 * Uses `requestAnimationFrame` and `document.createElement` + `textContent` (zero `innerHTML`).
 */

const MAX_SELECTOR_DEPTH = 64;

function escapeCssIdent(ident: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(ident);
  }
  return ident.replace(/([^a-zA-Z0-9_-])/g, "\\$1");
}

function isUniqueSelectorMatch(
  doc: Document | null | undefined,
  selector: string,
  expected: Element
): boolean {
  if (
    !doc ||
    typeof doc.querySelectorAll !== "function" ||
    typeof doc.querySelector !== "function"
  ) {
    return false;
  }
  try {
    return doc.querySelectorAll(selector).length === 1 && doc.querySelector(selector) === expected;
  } catch {
    return false;
  }
}

export function buildUniqueSelector(target: Element | null | undefined): string {
  if (!target || target.nodeType !== 1) return "";

  const doc = target.ownerDocument;

  if (target.id && doc) {
    const escapedId = `#${escapeCssIdent(target.id)}`;
    try {
      if (
        doc.querySelectorAll(escapedId).length === 1 &&
        (typeof doc.querySelector !== "function" || doc.querySelector(escapedId) === target)
      ) {
        return escapedId;
      }
    } catch {
      // Fall through to path selector
    }
  }

  const segments: string[] = [];
  let cur: Element | null = target;
  let depth = 0;

  while (cur && cur.nodeType === 1 && depth < MAX_SELECTOR_DEPTH) {
    const tag = cur.tagName.toLowerCase();
    if (tag === "html" || tag === "body") {
      segments.unshift(tag);
      break;
    }

    if (cur.id && doc) {
      const escapedAncestorId: string = `#${escapeCssIdent(cur.id)}`;
      try {
        if (
          doc.querySelectorAll(escapedAncestorId).length === 1 &&
          (typeof doc.querySelector !== "function" || doc.querySelector(escapedAncestorId) === cur)
        ) {
          segments.unshift(escapedAncestorId);
          break;
        }
      } catch {
        // Fall through to tag:nth-of-type
      }
    }

    let part = escapeCssIdent(tag);
    const parentEl: Element | null = cur.parentElement;
    if (parentEl) {
      const sameTagSiblings = Array.from(parentEl.children).filter(
        (sib: Element) => sib.tagName === cur!.tagName
      );
      if (sameTagSiblings.length > 1) {
        const idx = sameTagSiblings.indexOf(cur) + 1;
        part += `:nth-of-type(${idx})`;
      }
    }
    segments.unshift(part);

    const candidate = segments.join(" > ");
    if (isUniqueSelectorMatch(doc, candidate, target)) {
      return candidate;
    }

    cur = parentEl;
    depth++;
  }

  return segments.join(" > ");
}

let cleanupHighlightTimer: ReturnType<typeof setTimeout> | null = null;

function isStyleableElement(el: Element): el is HTMLElement | SVGElement {
  return (
    (typeof HTMLElement !== "undefined" && el instanceof HTMLElement) ||
    (typeof SVGElement !== "undefined" && el instanceof SVGElement)
  );
}

function clearExistingHighlight(doc: Document): void {
  if (cleanupHighlightTimer !== null) {
    clearTimeout(cleanupHighlightTimer);
    cleanupHighlightTimer = null;
  }
  for (const banner of Array.from(doc.querySelectorAll("[data-serphop-highlight-banner]"))) {
    banner.remove();
  }
  for (const el of Array.from(doc.querySelectorAll("[data-serphop-highlight]"))) {
    if (isStyleableElement(el)) {
      el.style.outline = el.dataset.serphopPrevOutline ?? "";
      el.style.outlineOffset = el.dataset.serphopPrevOutlineOffset ?? "";
      el.style.boxShadow = el.dataset.serphopPrevBoxShadow ?? "";
      delete el.dataset.serphopPrevOutline;
      delete el.dataset.serphopPrevOutlineOffset;
      delete el.dataset.serphopPrevBoxShadow;
    }
    el.removeAttribute("data-serphop-highlight");
  }
}

export function highlightElementInPage(
  selector: string,
  label = "SerpHop Target",
  doc: Document = document
): { found: boolean; tagName?: string } {
  if (!selector) return { found: false };

  let target: Element | null = null;
  try {
    target = doc.querySelector(selector);
  } catch {
    return { found: false };
  }
  if (!target) {
    return { found: false };
  }

  const applyFrame = () => {
    clearExistingHighlight(doc);
    if (typeof target!.scrollIntoView === "function") {
      try {
        target!.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
      } catch {
        // Ignore on non-scrollable non-HTML documents
      }
    }
    target!.setAttribute("data-serphop-highlight", "true");

    if (isStyleableElement(target!)) {
      target!.dataset.serphopPrevOutline = target!.style.outline;
      target!.dataset.serphopPrevOutlineOffset = target!.style.outlineOffset;
      target!.dataset.serphopPrevBoxShadow = target!.style.boxShadow;
      target!.style.outline = "3px solid #f97316";
      target!.style.outlineOffset = "3px";
      target!.style.boxShadow = "0 0 0 6px rgba(249, 115, 22, 0.28)";
    }

    if (doc.body) {
      // Use XHTML namespace when available so XMLDocument (application/xml) creates a true HTMLDivElement with `.style`
      const banner =
        typeof doc.createElementNS === "function"
          ? doc.createElementNS("http://www.w3.org/1999/xhtml", "div")
          : doc.createElement("div");
      const bannerStyle = (banner as { style?: CSSStyleDeclaration }).style;
      if (bannerStyle) {
        banner.setAttribute("data-serphop-highlight-banner", "true");
        banner.textContent = `SerpHop · ${label} (${target!.tagName.toLowerCase()})`;
        bannerStyle.position = "fixed";
        bannerStyle.top = "14px";
        bannerStyle.right = "14px";
        bannerStyle.zIndex = "2147483646";
        bannerStyle.padding = "6px 12px";
        bannerStyle.borderRadius = "6px";
        bannerStyle.backgroundColor = "#0f172a";
        bannerStyle.color = "#f8fafc";
        bannerStyle.border = "2px solid #f97316";
        bannerStyle.fontFamily = 'ui-monospace, "Cascadia Mono", Consolas, monospace';
        bannerStyle.fontSize = "12px";
        bannerStyle.fontWeight = "600";
        bannerStyle.boxShadow = "0 8px 24px rgba(0, 0, 0, 0.35)";
        bannerStyle.pointerEvents = "none";
        doc.body.appendChild(banner);
      }
    }

    cleanupHighlightTimer = setTimeout(() => {
      clearExistingHighlight(doc);
    }, 3600);
  };

  // Apply synchronously so Side Panel / unfocused / non-VSync Chromium tabs never stall highlight rendering.
  applyFrame();

  return { found: true, tagName: target.tagName.toLowerCase() };
}
