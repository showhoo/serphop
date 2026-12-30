/**
 * Shared Google SERP Pixel Width Measurement, Clamping & Breadcrumb Formatter (`src/shared/serp-metrics.ts`).
 * Safe across Content Scripts, Popup/Sidebar UI, and headless Node.js unit tests.
 */

/**
 * Estimates SERP pixel width via offscreen Canvas 2D with deterministic character-width fallback.
 */
export function measureSerpPixelWidth(text: string, kind: "title" | "description"): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;

  const fontSize = kind === "title" ? 20 : 14;
  try {
    if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.font = `${fontSize}px Arial, sans-serif`;
        const measured = Math.round(ctx.measureText(trimmed).width);
        if (measured > 0) {
          return measured;
        }
      }
    }
  } catch {
    // Fallback below
  }

  // Deterministic fallback when Canvas 2D is unavailable
  let width = 0;
  for (const ch of trimmed) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0x2e80) {
      width += fontSize; // Full-width CJK glyph
    } else if ("ilI1.,:;'!| ".includes(ch)) {
      width += fontSize * 0.28;
    } else if ("MWQ@%".includes(ch)) {
      width += fontSize * 0.82;
    } else if (ch >= "A" && ch <= "Z") {
      width += fontSize * 0.66;
    } else {
      width += fontSize * 0.53;
    }
  }
  return Math.round(width);
}

/**
 * Clamps a SERP title or meta description smoothly to a target pixel width budget, appending "…" when truncated.
 */
export function truncateToSerpPixelBudget(
  rawText: string,
  budgetPx: number,
  kind: "title" | "description"
): { display: string; truncated: boolean; measuredPx: number } {
  const cleaned = rawText.replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return { display: "", truncated: false, measuredPx: 0 };
  }

  const measuredPx = measureSerpPixelWidth(cleaned, kind);
  if (measuredPx <= budgetPx) {
    return { display: cleaned, truncated: false, measuredPx };
  }

  const glyphs = Array.from(cleaned);
  let low = 1;
  let high = glyphs.length;
  let best = glyphs[0] ?? "";

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const slice = glyphs.slice(0, mid).join("").trimEnd();
    const candidate = `${slice}…`;
    if (measureSerpPixelWidth(candidate, kind) <= budgetPx) {
      best = slice;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  // Prefer clean word boundary for Latin spaces when within last 12 chars
  const lastSpace = best.lastIndexOf(" ");
  if (lastSpace > best.length - 14 && lastSpace > Math.floor(best.length * 0.65)) {
    best = best.slice(0, lastSpace).trimEnd();
  }

  return {
    display: `${best}…`,
    truncated: true,
    measuredPx,
  };
}

/**
 * Formats a URL into Google SERP attribution parts: monogram letter, host, and `origin › path` breadcrumb.
 */
export function formatSerpBreadcrumb(rawUrl: string): {
  monogram: string;
  hostname: string;
  breadcrumb: string;
} {
  try {
    const parsed = new URL(rawUrl);
    const hostname = parsed.hostname || rawUrl;
    const cleanHost = hostname.replace(/^www\./i, "");
    const monogram = (Array.from(cleanHost)[0] ?? "W").toUpperCase();
    const rawSegments = parsed.pathname
      .split("/")
      .filter(Boolean)
      .slice(0, 4)
      .map((seg) => {
        try {
          return decodeURIComponent(seg);
        } catch {
          return seg;
        }
      });

    const baseOrigin = `${parsed.protocol}//${hostname}`;
    const breadcrumb =
      rawSegments.length > 0 ? `${baseOrigin} › ${rawSegments.join(" › ")}` : baseOrigin;
    return { monogram, hostname, breadcrumb };
  } catch {
    return { monogram: "W", hostname: rawUrl || "example.com", breadcrumb: rawUrl || "—" };
  }
}
