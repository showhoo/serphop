/**
 * Standards-compliant RFC 9309 `/robots.txt` parser & 2026 AI Search / Training Bot evaluator.
 * Supports `*` wildcards, `$` end-of-path anchors, longest-path match precedence,
 * tie-breaking in favor of `Allow`, specific bot group override over `*`, and `Sitemap:` extraction.
 */
import { LIVE_RETRIEVAL_BOTS, MODEL_TRAINING_BOTS, type AiBotDefinition } from "../shared/constants.js";
import type { BotAccessEvaluation, PageAiDirectives, RobotsEvalResult } from "../shared/types.js";

export interface RobotsRule {
  allow: boolean;
  pattern: string;
  regex: RegExp;
  precedenceLength: number;
}

export interface ParsedRobotsTxt {
  groups: Map<string, RobotsRule[]>;
  sitemaps: string[];
}

const UTF8_ENCODER = new TextEncoder();

function isRfc3986UnreservedByte(byte: number): boolean {
  return (
    (byte >= 0x41 && byte <= 0x5a) || // A-Z
    (byte >= 0x61 && byte <= 0x7a) || // a-z
    (byte >= 0x30 && byte <= 0x39) || // 0-9
    byte === 0x2d || // -
    byte === 0x2e || // .
    byte === 0x5f || // _
    byte === 0x7e // ~
  );
}

/**
 * RFC 9309 §2.2.2 URI path & rule pattern percent-encoding normalizer:
 * - Encodes non-ASCII code points (> 0x7F) and raw control/space octets to uppercase UTF-8 `%XX`.
 * - Decodes percent-encoded RFC 3986 unreserved ASCII octets (`A-Z`, `a-z`, `0-9`, `-`, `.`, `_`, `~`)
 *   to literal characters (so `/%7Euser` and `/~user` match identically), and uppercases hex digits
 *   on all other `%XX` sequences (`%e4` -> `%E4`).
 * - Preserves `robots.txt` `*` wildcards and trailing `$` end anchors untouched when `isPattern` is true.
 */
export function normalizeRobotsUriOctets(str: string, isPattern = false): string {
  if (!str) return "";
  let out = "";
  for (let i = 0; i < str.length; ) {
    const cp = str.codePointAt(i)!;
    const charLen = cp > 0xffff ? 2 : 1;

    if (isPattern && (cp === 0x2a /* * */ || (cp === 0x24 /* $ */ && i === str.length - 1))) {
      out += str[i]!;
      i += 1;
      continue;
    }

    if (cp === 0x25 /* % */ && i + 2 < str.length) {
      const hex = str.slice(i + 1, i + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        const byteVal = parseInt(hex, 16);
        if (isRfc3986UnreservedByte(byteVal)) {
          out += String.fromCharCode(byteVal);
        } else {
          out += `%${hex.toUpperCase()}`;
        }
        i += 3;
        continue;
      }
    }

    if (cp > 0x7f || cp <= 0x20 || cp === 0x7f) {
      const ch = str.slice(i, i + charLen);
      const bytes = UTF8_ENCODER.encode(ch);
      for (const b of bytes) {
        out += `%${b.toString(16).toUpperCase().padStart(2, "0")}`;
      }
      i += charLen;
      continue;
    }

    out += str[i]!;
    i += 1;
  }
  return out;
}

function compileRobotsPattern(pattern: string): RegExp {
  let expr = "^";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === "*") {
      while (i + 1 < pattern.length && pattern[i + 1] === "*") {
        i++;
      }
      expr += ".*";
    } else if (ch === "$" && i === pattern.length - 1) {
      expr += "$";
    } else if ("\\^$.|+?()[]{}".includes(ch)) {
      expr += "\\" + ch;
    } else {
      expr += ch;
    }
  }
  return new RegExp(expr);
}

/**
 * Linear-time two-pointer RFC 9309 wildcard (`*`) + end-anchor (`$`) matcher.
 * Immune to exponential regex backtracking on untrusted `robots.txt` rules with many `*` wildcards.
 */
function matchesRobotsPattern(pattern: string, path: string): boolean {
  const hasEndAnchor = pattern.endsWith("$");
  const core = hasEndAnchor ? pattern.slice(0, -1) : pattern;
  if (!hasEndAnchor && core.length === 0) return true;

  let pi = 0;
  let ti = 0;
  let starIdx = -1;
  let matchIdx = 0;

  while (ti < path.length) {
    if (!hasEndAnchor && pi === core.length) {
      return true;
    }
    if (pi < core.length && core[pi] === "*") {
      starIdx = pi;
      matchIdx = ti;
      pi++;
    } else if (pi < core.length && core[pi] === path[ti]) {
      pi++;
      ti++;
    } else if (starIdx !== -1) {
      pi = starIdx + 1;
      matchIdx++;
      ti = matchIdx;
    } else {
      return false;
    }
    if (!hasEndAnchor && pi === core.length) {
      return true;
    }
  }

  while (pi < core.length && core[pi] === "*") {
    pi++;
  }
  return pi === core.length;
}

export function parseRobotsTxt(rawText: string): ParsedRobotsTxt {
  const cleaned = rawText.replace(/^\uFEFF/, "");
  const lines = cleaned.split(/\r?\n|\r/);

  const groups = new Map<string, RobotsRule[]>();
  const sitemaps: string[] = [];

  let activeAgents: string[] = [];
  let seenRuleInCurrentGroup = false;

  for (const rawLine of lines) {
    const hashIdx = rawLine.indexOf("#");
    const withoutComment = (hashIdx >= 0 ? rawLine.slice(0, hashIdx) : rawLine).trim();
    if (!withoutComment) continue;

    const colonIdx = withoutComment.indexOf(":");
    if (colonIdx < 0) continue;

    const field = withoutComment.slice(0, colonIdx).trim().toLowerCase();
    const value = withoutComment.slice(colonIdx + 1).trim();

    if (field === "sitemap") {
      if (value && !sitemaps.includes(value)) {
        sitemaps.push(value);
      }
      continue;
    }

    if (field === "user-agent") {
      const agentToken = value.toLowerCase();
      if (!agentToken) continue;
      if (seenRuleInCurrentGroup) {
        activeAgents = [];
        seenRuleInCurrentGroup = false;
      }
      if (!activeAgents.includes(agentToken)) {
        activeAgents.push(agentToken);
      }
      for (const ag of activeAgents) {
        if (!groups.has(ag)) {
          groups.set(ag, []);
        }
      }
      continue;
    }

    if (field === "allow" || field === "disallow") {
      if (activeAgents.length === 0) continue;
      seenRuleInCurrentGroup = true;

      // Per RFC 9309: empty Disallow means allow everything (no blocking rule)
      if (!value) continue;

      const prefixedPattern = value.startsWith("/") || value.startsWith("*") ? value : "/" + value;
      const normalizedPattern = normalizeRobotsUriOctets(prefixedPattern, true);
      const rule: RobotsRule = {
        allow: field === "allow",
        pattern: normalizedPattern,
        regex: compileRobotsPattern(normalizedPattern),
        precedenceLength: BufferLikeByteLength(normalizedPattern),
      };

      for (const ag of activeAgents) {
        const list = groups.get(ag) ?? [];
        list.push(rule);
        groups.set(ag, list);
      }
    }
  }

  return { groups, sitemaps };
}

function BufferLikeByteLength(str: string): number {
  return UTF8_ENCODER.encode(str).length;
}

export function evaluateAgentOnPath(
  parsed: ParsedRobotsTxt,
  agentToken: string,
  pathWithQuery: string
): { allowed: boolean; matchedAgentGroup: string; matchedRule: string } {
  const prefixedPath = pathWithQuery.startsWith("/") ? pathWithQuery : "/" + pathWithQuery;
  const normalizedPath = normalizeRobotsUriOctets(prefixedPath, false);
  const agentLower = agentToken.toLowerCase();

  let applicableRules: RobotsRule[] | undefined;
  let matchedAgentGroup = "(none)";

  if (parsed.groups.has(agentLower)) {
    applicableRules = parsed.groups.get(agentLower);
    matchedAgentGroup = agentToken;
  } else if (parsed.groups.has("*")) {
    applicableRules = parsed.groups.get("*");
    matchedAgentGroup = "*";
  }

  if (!applicableRules || applicableRules.length === 0) {
    return {
      allowed: true,
      matchedAgentGroup,
      matchedRule: matchedAgentGroup === "(none)" ? "No group (default ALLOW)" : "Empty rule set (ALLOW)",
    };
  }

  let bestRule: RobotsRule | null = null;
  for (const rule of applicableRules) {
    if (!matchesRobotsPattern(rule.pattern, normalizedPath)) continue;
    if (!bestRule) {
      bestRule = rule;
    } else if (rule.precedenceLength > bestRule.precedenceLength) {
      bestRule = rule;
    } else if (rule.precedenceLength === bestRule.precedenceLength && rule.allow && !bestRule.allow) {
      // RFC 9309 Section 2.2.2: Equal match length breaks ties in favor of Allow
      bestRule = rule;
    }
  }

  if (!bestRule) {
    return {
      allowed: true,
      matchedAgentGroup,
      matchedRule: "No matching path rule (ALLOW)",
    };
  }

  return {
    allowed: bestRule.allow,
    matchedAgentGroup,
    matchedRule: `${bestRule.allow ? "Allow" : "Disallow"}: ${bestRule.pattern}`,
  };
}

const VALUED_ROBOTS_DIRECTIVES = new Set([
  "max-snippet",
  "max-image-preview",
  "max-video-preview",
  "unavailable_after",
]);

const WEB_SEARCH_USER_AGENTS = new Set([
  "*",
  "googlebot",
  "bingbot",
  "oai-searchbot",
  "perplexitybot",
  "claude-searchbot",
]);

/**
 * Filters out X-Robots-Tag directives scoped strictly to non-web-search bots
 * (e.g. `ia_archiver: noindex`, `adsbot-google: noindex`, `googlebot-news: noindex`)
 * while preserving unscoped directives, valued directives (`max-snippet:0`), and `googlebot: noindex`.
 * Resets `activeBotScope` across separate HTTP header lines/clauses (`\n` or `;`).
 */
export function extractApplicableXRobotsDirectives(xRobotsTag = ""): string {
  const trimmed = xRobotsTag.trim();
  if (!trimmed) return "";

  const headerClauses = trimmed.split(/\r?\n|;/);
  const kept: string[] = [];

  for (const rawClause of headerClauses) {
    const clause = rawClause.trim();
    if (!clause) continue;

    let activeBotScope: string | null = null;
    const segments = clause.split(",");

    for (const rawSeg of segments) {
      const seg = rawSeg.trim();
      if (!seg) continue;

      const colonMatch = seg.match(/^([a-z0-9_*-]+)\s*:\s*(.+)$/i);
      if (colonMatch) {
        const prefix = colonMatch[1]!.toLowerCase();
        const rest = colonMatch[2]!.trim();
        if (VALUED_ROBOTS_DIRECTIVES.has(prefix)) {
          if (activeBotScope === null || WEB_SEARCH_USER_AGENTS.has(activeBotScope)) {
            kept.push(seg);
          }
        } else {
          activeBotScope = prefix;
          if (WEB_SEARCH_USER_AGENTS.has(prefix) && rest) {
            kept.push(rest);
          }
        }
      } else {
        if (activeBotScope === null || WEB_SEARCH_USER_AGENTS.has(activeBotScope)) {
          kept.push(seg);
        }
      }
    }
  }

  return kept.join(", ");
}

export function parsePageAiDirectives(
  metaRobots = "",
  metaGooglebot = "",
  xRobotsTag = ""
): PageAiDirectives {
  const applicableXRobots = extractApplicableXRobotsDirectives(xRobotsTag);
  const combined = [metaRobots, metaGooglebot, applicableXRobots]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(", ");
  const rawCombined = [metaRobots, metaGooglebot, xRobotsTag.replace(/\s*\r?\n\s*/g, "; ")]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(", ");
  const lower = combined.toLowerCase();

  const hasToken = (token: string): boolean => {
    const re = new RegExp(`(?:^|[\\s,;])${token}(?:$|[\\s,;])`, "i");
    return re.test(lower);
  };

  const maxSnippetMatch = lower.match(/max-snippet\s*:\s*(-?\d+)/i);
  const maxSnippetZero = maxSnippetMatch !== null && Number(maxSnippetMatch[1]) === 0;

  return {
    noindex: hasToken("noindex") || hasToken("none"),
    noai: hasToken("noai"),
    noimageai: hasToken("noimageai"),
    nosnippet: hasToken("nosnippet"),
    maxSnippetZero,
    rawCombined: rawCombined || combined,
  };
}

function evaluateBotList(
  bots: readonly AiBotDefinition[],
  parsed: ParsedRobotsTxt | null,
  pathWithQuery: string,
  robotsAvailable: boolean
): BotAccessEvaluation[] {
  return bots.map((bot) => {
    if (!robotsAvailable || !parsed) {
      return {
        token: bot.token,
        vendor: bot.vendor,
        category: bot.category,
        allowed: true,
        matchedAgentGroup: "(no robots.txt)",
        matchedRule: "Default ALLOW (HTTP 404 / unreachable)",
        purposeEn: bot.purposeEn,
        purposeZh: bot.purposeZh,
      };
    }
    const res = evaluateAgentOnPath(parsed, bot.token, pathWithQuery);
    return {
      token: bot.token,
      vendor: bot.vendor,
      category: bot.category,
      allowed: res.allowed,
      matchedAgentGroup: res.matchedAgentGroup,
      matchedRule: res.matchedRule,
      purposeEn: bot.purposeEn,
      purposeZh: bot.purposeZh,
    };
  });
}

export function evaluateRobotsForUrl(params: {
  pageUrl: string;
  robotsStatus: number;
  robotsBody: string;
  robotsContentType?: string;
  metaRobots?: string;
  metaGooglebot?: string;
  xRobotsTag?: string;
}): RobotsEvalResult {
  let origin = "";
  let pathWithQuery = "/";
  try {
    const u = new URL(params.pageUrl);
    origin = u.origin;
    pathWithQuery = normalizeRobotsUriOctets((u.pathname || "/") + (u.search || ""), false);
  } catch {
    pathWithQuery = "/";
  }

  const isHtmlSoft404 =
    (params.robotsContentType ?? "").toLowerCase().includes("text/html") ||
    /^\s*<!doctype\s+html/i.test(params.robotsBody) ||
    /^\s*<html[\s>]/i.test(params.robotsBody);

  const validFound = params.robotsStatus === 200 && !isHtmlSoft404;
  const parsed = validFound ? parseRobotsTxt(params.robotsBody) : null;

  const retrievalBots = evaluateBotList(LIVE_RETRIEVAL_BOTS, parsed, pathWithQuery, validFound);
  const trainingBots = evaluateBotList(MODEL_TRAINING_BOTS, parsed, pathWithQuery, validFound);
  const pageDirectives = parsePageAiDirectives(
    params.metaRobots,
    params.metaGooglebot,
    params.xRobotsTag
  );

  return {
    status: params.robotsStatus,
    found: validFound,
    fetchedUrl: origin ? `${origin}/robots.txt` : "/robots.txt",
    sitemaps: parsed ? parsed.sitemaps : [],
    retrievalBots,
    trainingBots,
    blockedRetrievalCount: retrievalBots.filter((b) => !b.allowed).length,
    blockedTrainingCount: trainingBots.filter((b) => !b.allowed).length,
    pageDirectives,
  };
}
