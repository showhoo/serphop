/**
 * 2026 SEO, CWV, HTTP Hop & GEO Readiness constants for SerpHop.
 */

export const EXTENSION_VERSION = "0.1.0";

export const MAX_HOPS_PER_TAB = 20;
export const MAX_TABS_LRU = 60;
export const MAX_HEADER_VALUE_LEN = 1024;
export const JS_REDIRECT_MAX_DWELL_MS = 5000;
export const CLIENT_SIGNAL_STITCH_WINDOW_MS = 6500;
export const BROKEN_LINK_CONCURRENCY = 5;
export const BROKEN_LINK_INTERVAL_MS = 200; // 5 req/s rate limit
export const MAX_FETCH_BODY_BYTES = 2 * 1024 * 1024; // 2 MB streaming memory cap

export const BADGE_COLORS = {
  OK: "#16A34A", // Emerald Green (Direct 200)
  SINGLE_HOP: "#D97706", // Amber (Single 301/302/META/JS)
  MULTI_HOP: "#EA580C", // Deep Orange (2+ hops: 301², 301³, 301+)
  ERROR: "#DC2626", // Alert Red (4xx, 5xx, NOIX, ERR)
  TEXT: "#FFFFFF",
} as const;

export const CWV_THRESHOLDS = {
  ttfb: { good: 800, poor: 1800, unit: "ms" },
  lcp: { good: 2500, poor: 4000, unit: "ms" },
  cls: { good: 0.1, poor: 0.25, unit: "" },
  inp: { good: 200, poor: 500, unit: "ms" },
} as const;

export const SERP_LIMITS = {
  titleMinChars: 15,
  titleMaxChars: 60,
  titleMaxDesktopPx: 600,
  titleMaxMobilePx: 540,
  descMinChars: 70,
  descMaxChars: 160,
  descMaxDesktopPx: 960,
  descMaxMobilePx: 680,
} as const;

export const IMPORTANT_SEO_HEADERS = [
  "location",
  "x-robots-tag",
  "link",
  "cache-control",
  "strict-transport-security",
  "content-type",
  "content-encoding",
  "server",
  "age",
  "vary",
  "x-cache",
  "cf-cache-status",
  "non-authoritative-reason",
] as const;

export interface AiBotDefinition {
  readonly token: string;
  readonly vendor: string;
  readonly category: "retrieval" | "training";
  readonly purposeEn: string;
  readonly purposeZh: string;
}

/**
 * 8 Live AI Retrieval & Search Citation Bots (Recommended: ALLOW for AI search visibility)
 */
export const LIVE_RETRIEVAL_BOTS: readonly AiBotDefinition[] = [
  {
    token: "OAI-SearchBot",
    vendor: "OpenAI",
    category: "retrieval",
    purposeEn: "ChatGPT Search live web index & citations",
    purposeZh: "ChatGPT Search 实时网页检索与引用",
  },
  {
    token: "ChatGPT-User",
    vendor: "OpenAI",
    category: "retrieval",
    purposeEn: "ChatGPT user-initiated live page browsing",
    purposeZh: "ChatGPT 用户主动发起的实时网页访问",
  },
  {
    token: "PerplexityBot",
    vendor: "Perplexity",
    category: "retrieval",
    purposeEn: "Perplexity AI answer engine indexing",
    purposeZh: "Perplexity 实时答案引擎索引",
  },
  {
    token: "Perplexity-User",
    vendor: "Perplexity",
    category: "retrieval",
    purposeEn: "Perplexity user-triggered citation fetch",
    purposeZh: "Perplexity 用户实时提问抓取",
  },
  {
    token: "Claude-SearchBot",
    vendor: "Anthropic",
    category: "retrieval",
    purposeEn: "Claude live web search citations",
    purposeZh: "Claude 实时搜索引用爬虫",
  },
  {
    token: "Claude-User",
    vendor: "Anthropic",
    category: "retrieval",
    purposeEn: "Claude user-requested URL fetch",
    purposeZh: "Claude 用户指令实时读取",
  },
  {
    token: "Googlebot",
    vendor: "Google",
    category: "retrieval",
    purposeEn: "Google Search & AI Overviews core index",
    purposeZh: "Google 搜索与 AI Overviews 核心索引",
  },
  {
    token: "Bingbot",
    vendor: "Microsoft",
    category: "retrieval",
    purposeEn: "Bing Search & Microsoft Copilot grounding",
    purposeZh: "Bing 搜索与 Copilot 实时检索底座",
  },
] as const;

/**
 * 6 Foundation Model Training Crawlers / Control Tokens (Policy choice: Allow or Block without hurting live search)
 */
export const MODEL_TRAINING_BOTS: readonly AiBotDefinition[] = [
  {
    token: "GPTBot",
    vendor: "OpenAI",
    category: "training",
    purposeEn: "OpenAI foundation model training corpus",
    purposeZh: "OpenAI 基础大模型预训练语料采集",
  },
  {
    token: "ClaudeBot",
    vendor: "Anthropic",
    category: "training",
    purposeEn: "Anthropic model training crawler",
    purposeZh: "Anthropic 大模型训练抓取",
  },
  {
    token: "Google-Extended",
    vendor: "Google",
    category: "training",
    purposeEn: "Gemini training & grounding opt-out token",
    purposeZh: "Gemini 模型训练控制令牌",
  },
  {
    token: "CCBot",
    vendor: "Common Crawl",
    category: "training",
    purposeEn: "Open web archive used by LLM datasets",
    purposeZh: "Common Crawl 开源大模型语料库",
  },
  {
    token: "Applebot-Extended",
    vendor: "Apple",
    category: "training",
    purposeEn: "Apple Intelligence generative model training",
    purposeZh: "Apple Intelligence 生成式模型训练控制",
  },
  {
    token: "Bytespider",
    vendor: "ByteDance",
    category: "training",
    purposeEn: "ByteDance LLM corpus crawler",
    purposeZh: "字节跳动大模型语料爬虫",
  },
] as const;

export const ALL_AI_BOTS: readonly AiBotDefinition[] = [
  ...LIVE_RETRIEVAL_BOTS,
  ...MODEL_TRAINING_BOTS,
];

export const AUTHORITY_DOMAINS = [
  "wikipedia.org",
  "wikidata.org",
  "github.com",
  "linkedin.com",
  "x.com",
  "twitter.com",
  "crunchbase.com",
  "youtube.com",
  "npmjs.com",
  "pypi.org",
  "addons.mozilla.org",
  "chromewebstore.google.com",
] as const;
