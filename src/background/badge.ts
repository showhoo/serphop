/**
 * 4-Character Crisp Dynamic Toolbar Badge Encoder & Action Tooltip Updater.
 *
 * Visual Encoding Table:
 * - Direct 200 OK        -> "200"  (#16A34A Emerald)
 * - 1-hop redirect       -> "301" / "302" / "307" / "308" / "META" / "JS" (#D97706 Amber)
 * - Multi-hop chain      -> "301²" / "301³" / "301+" (#EA580C Deep Orange)
 * - 4xx / 5xx / noindex  -> "404" / "410" / "500" / "NOIX" / "ERR" (#DC2626 Alert Red)
 * - Non-HTTP(S) pages    -> "" (Cleared)
 */
import {
  getAuthoritativeHttpHop,
} from "../analyzers/header-conflicts.js";
import { extractApplicableXRobotsDirectives } from "../analyzers/robots-parser.js";
import { getRawExtensionApi, isHttpUrl } from "../shared/browser-api.js";
import { BADGE_COLORS } from "../shared/constants.js";
import type { BadgeDescriptor, RedirectHop, TabHopSession } from "../shared/types.js";

const DEFAULT_TITLE = "SerpHop — Technical SEO & Redirect Tracer";

function hasNoindexHeader(xRobotsTag: string | undefined): boolean {
  const applicable = extractApplicableXRobotsDirectives(xRobotsTag ?? "");
  if (!applicable) return false;
  return /(?:^|[\s,;])(?:noindex|none)(?:$|[\s,;])/i.test(applicable);
}

export function computeBadgeDescriptor(session: TabHopSession | null): BadgeDescriptor {
  if (!session || !isHttpUrl(session.currentUrl) || session.hops.length === 0) {
    return {
      text: "",
      color: BADGE_COLORS.OK,
      textColor: BADGE_COLORS.TEXT,
      title: DEFAULT_TITLE,
    };
  }

  const redirectHops: RedirectHop[] = [];
  for (const hop of session.hops) {
    if (
      hop.kind === "server_redirect" ||
      hop.kind === "hsts_upgrade" ||
      hop.kind === "meta_refresh" ||
      hop.kind === "js_redirect"
    ) {
      redirectHops.push(hop);
    }
  }

  const finalHop = getAuthoritativeHttpHop(session);

  if (!finalHop) {
    return {
      text: "",
      color: BADGE_COLORS.OK,
      textColor: BADGE_COLORS.TEXT,
      title: DEFAULT_TITLE,
    };
  }

  // 1. Network error
  if (finalHop.kind === "error") {
    return {
      text: "ERR",
      color: BADGE_COLORS.ERROR,
      textColor: BADGE_COLORS.TEXT,
      title: `SerpHop: Network Error (${finalHop.errorText || "failed"})`,
    };
  }

  const finalStatus = finalHop.statusCode || 200;

  // 2. HTTP 4xx / 5xx error takes priority over NOIX
  if (finalStatus >= 400) {
    const codeText = String(finalStatus).slice(0, 4);
    const hopNote = redirectHops.length > 0 ? `${redirectHops.length} hop(s) → ` : "";
    return {
      text: codeText,
      color: BADGE_COLORS.ERROR,
      textColor: BADGE_COLORS.TEXT,
      title: `SerpHop: ${hopNote}HTTP ${finalStatus} (${session.totalLatencyMs}ms)`,
    };
  }

  // 3. Noindex via X-Robots-Tag or HTML <meta name="robots">
  const headerNoindex = hasNoindexHeader(finalHop.importantHeaders["x-robots-tag"]);
  if (headerNoindex || session.htmlNoindex) {
    return {
      text: "NOIX",
      color: BADGE_COLORS.ERROR,
      textColor: BADGE_COLORS.TEXT,
      title: `SerpHop: HTTP ${finalStatus} [NOINDEX Blocked] (${session.totalLatencyMs}ms)`,
    };
  }

  // 4. Direct 200 OK (no redirects)
  if (redirectHops.length === 0) {
    const codeText = String(finalStatus).slice(0, 4);
    const spaSuffix = session.spaNavCount > 0 ? ` · SPA ×${session.spaNavCount}` : "";
    return {
      text: codeText,
      color: BADGE_COLORS.OK,
      textColor: BADGE_COLORS.TEXT,
      title: `SerpHop: ${finalStatus} OK — Direct (${session.totalLatencyMs}ms)${spaSuffix}`,
    };
  }

  // 5. Single or multi-hop redirect chain
  const firstHop = redirectHops[0]!;
  const hopCount = redirectHops.length;

  if (firstHop.kind === "meta_refresh" || firstHop.kind === "js_redirect") {
    const label = firstHop.kind === "meta_refresh" ? "META" : "JS";
    const color = hopCount >= 2 ? BADGE_COLORS.MULTI_HOP : BADGE_COLORS.SINGLE_HOP;
    return {
      text: label,
      color,
      textColor: BADGE_COLORS.TEXT,
      title: `SerpHop: ${label} Redirect × ${hopCount} hop(s) → ${finalStatus} (${session.totalLatencyMs}ms)`,
    };
  }

  const baseCode = String(firstHop.statusCode || 301).slice(0, 3);
  let text = baseCode;
  let color: string = BADGE_COLORS.SINGLE_HOP;

  if (hopCount === 1) {
    text = baseCode;
    color = BADGE_COLORS.SINGLE_HOP;
  } else if (hopCount === 2) {
    text = `${baseCode}²`;
    color = BADGE_COLORS.MULTI_HOP;
  } else if (hopCount === 3) {
    text = `${baseCode}³`;
    color = BADGE_COLORS.MULTI_HOP;
  } else {
    text = `${baseCode}+`;
    color = BADGE_COLORS.MULTI_HOP;
  }

  const loopSuffix = session.truncated ? " [TRUNCATED LOOP]" : "";
  return {
    text,
    color,
    textColor: BADGE_COLORS.TEXT,
    title: `SerpHop: ${baseCode} × ${hopCount} hop${hopCount > 1 ? "s" : ""} → ${finalStatus} (${session.totalLatencyMs}ms)${loopSuffix}`,
  };
}

export async function applyBadgeToTab(tabId: number, badge: BadgeDescriptor): Promise<void> {
  if (tabId < 0) return;
  const api = getRawExtensionApi();
  const action = api?.action;
  if (!action) return;

  try {
    await action.setBadgeText({ tabId, text: badge.text });
    if (badge.text) {
      await action.setBadgeBackgroundColor({ tabId, color: badge.color });
      if (typeof action.setBadgeTextColor === "function") {
        await action.setBadgeTextColor({ tabId, color: badge.textColor });
      }
    }
    if (typeof action.setTitle === "function") {
      await action.setTitle({ tabId, title: badge.title });
    }
  } catch {
    // Tab may have been closed before badge update settled
  }
}
