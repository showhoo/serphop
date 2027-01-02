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

function clearExistingHighlight(doc: Document): void {
  if (cleanupHighlightTimer !== null) {
    clearTimeout(cleanupHighlightTimer);
    cleanupHighlightTimer = null;
  }
  for (const banner of Array.from(doc.querySelectorAll("[data-serphop-highlight-banner]"))) {
    banner.remove();
  }
  for (const el of Array.from(doc.querySelectorAll("[data-serphop-highlight]"))) {
    if (el instanceof HTMLElement || el instanceof SVGElement) {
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
    target!.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
    target!.setAttribute("data-serphop-highlight", "true");

    if (target instanceof HTMLElement || target instanceof SVGElement) {
      target.dataset.serphopPrevOutline = target.style.outline;
      target.dataset.serphopPrevOutlineOffset = target.style.outlineOffset;
      target.dataset.serphopPrevBoxShadow = target.style.boxShadow;
      target.style.outline = "3px solid #f97316";
      target.style.outlineOffset = "3px";
      target.style.boxShadow = "0 0 0 6px rgba(249, 115, 22, 0.28)";
    }

    const banner = doc.createElement("div");
    banner.setAttribute("data-serphop-highlight-banner", "true");
    banner.textContent = `SerpHop · ${label} (${target!.tagName.toLowerCase()})`;
    banner.style.position = "fixed";
    banner.style.top = "14px";
    banner.style.right = "14px";
    banner.style.zIndex = "2147483646";
    banner.style.padding = "6px 12px";
    banner.style.borderRadius = "6px";
    banner.style.backgroundColor = "#0f172a";
    banner.style.color = "#f8fafc";
    banner.style.border = "2px solid #f97316";
    banner.style.fontFamily = 'ui-monospace, "Cascadia Mono", Consolas, monospace';
    banner.style.fontSize = "12px";
    banner.style.fontWeight = "600";
    banner.style.boxShadow = "0 8px 24px rgba(0, 0, 0, 0.35)";
    banner.style.pointerEvents = "none";
    doc.body?.appendChild(banner);

    cleanupHighlightTimer = setTimeout(() => {
      clearExistingHighlight(doc);
    }, 3600);
  };

  // Apply synchronously so Side Panel / unfocused / non-VSync Chromium tabs never stall highlight rendering.
  applyFrame();

  return { found: true, tagName: target.tagName.toLowerCase() };
}
