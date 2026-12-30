/**
 * Core data contracts shared across Background, Content Script, Analyzers, and UI.
 */

export type UiLocale = "en" | "zh-CN";

export type UiTheme = "auto" | "light" | "dark";

export type HopKind =
  | "server_redirect"
  | "hsts_upgrade"
  | "meta_refresh"
  | "js_redirect"
  | "spa_pushstate"
  | "final"
  | "error";

export interface HttpHeaderEntry {
  name: string;
  value: string;
}

export interface RedirectHop {
  index: number;
  requestId: string;
  kind: HopKind;
  url: string;
  targetUrl?: string;
  method: string;
  statusCode: number;
  statusLine?: string;
  ip?: string;
  fromCache: boolean;
  isHstsUpgrade: boolean;
  startedAt: number;
  endedAt: number;
  latencyMs: number;
  responseHeaders: HttpHeaderEntry[];
  requestHeaders?: HttpHeaderEntry[];
  importantHeaders: Record<string, string>;
  metaRefreshDelaySec?: number;
  dwellMs?: number;
  errorText?: string;
}

export interface ClientRedirectSignal {
  kind: "meta" | "js";
  fromUrl: string;
  targetUrl?: string;
  delaySec?: number;
  dwellMs?: number;
  userActivated: boolean;
  timestamp: number;
}

export interface ActiveRequestTracker {
  requestId: string;
  url: string;
  method: string;
  startedAt: number;
  lastHopStartedAt: number;
  requestHeaders?: HttpHeaderEntry[];
  lastResponseHeaders?: HttpHeaderEntry[];
  lastStatusCode?: number;
  lastStatusLine?: string;
}

export interface PreviousChainBackup {
  url: string;
  hops: RedirectHop[];
  completedAt: number;
}

export interface TabHopSession {
  tabId: number;
  initialUrl: string;
  currentUrl: string;
  hops: RedirectHop[];
  truncated: boolean;
  totalLatencyMs: number;
  updatedAt: number;
  htmlNoindex?: boolean;
  isLiveProbed?: boolean;
  spaNavCount: number;
  pendingClientSignal?: ClientRedirectSignal;
  activeRequest?: ActiveRequestTracker;
  previousChain?: PreviousChainBackup;
}

export interface BadgeDescriptor {
  text: string;
  color: string;
  textColor: string;
  title: string;
}

export interface CwvMetrics {
  ttfbMs: number | null;
  lcpMs: number | null;
  lcpSelector: string | null;
  clsScore: number | null;
  clsSelector: string | null;
  inpMs: number | null;
  inpSelector: string | null;
  collectedAt: number;
}

export interface HreflangItem {
  hreflang: string;
  href: string;
  validCode: boolean;
  isXDefault: boolean;
  source: "html" | "http" | "header";
}

export interface MetaRefreshInfo {
  raw: string;
  delaySec: number;
  targetUrl?: string;
}

export interface HeadingItem {
  level: 1 | 2 | 3 | 4 | 5 | 6;
  text: string;
  hidden: boolean;
  selector: string;
  skippedFrom?: number;
}

export interface LinkItem {
  href: string;
  resolvedUrl: string;
  anchorText: string;
  ariaLabel: string;
  imgAlt: string;
  rel: string[];
  isInternal: boolean;
  isExternal: boolean;
  isNofollow: boolean;
  isSponsored: boolean;
  isUgc: boolean;
  isEmptyAnchor: boolean;
  isJsPseudo: boolean;
  selector: string;
  checkStatus?: number | "checking" | "error";
}

export interface ImageItem {
  src: string;
  resolvedUrl: string;
  alt: string | null;
  isMissingAlt: boolean;
  isDecorative: boolean;
  naturalWidth: number;
  naturalHeight: number;
  renderedWidth: number;
  renderedHeight: number;
  isOversized: boolean;
  loading: string;
  fetchPriority: string;
  inInitialViewport: boolean;
  isLcpCandidate: boolean;
  lazyAboveFoldWarning: boolean;
  missingHighPriorityWarning: boolean;
  isLegacyFormat: boolean;
  format: string;
  selector: string;
}

export interface SocialTags {
  og: Record<string, string>;
  twitter: Record<string, string>;
}

export interface DomSeoSnapshot {
  url: string;
  origin: string;
  capturedAt: number;
  title: string;
  titleCount: number;
  titleLength: number;
  titlePixelWidth: number;
  metaDescription: string;
  metaDescriptionCount: number;
  metaDescriptionLength: number;
  metaDescriptionPixelWidth: number;
  canonical: string;
  canonicalCount: number;
  metaRobots: string;
  metaGooglebot: string;
  metaRefresh: MetaRefreshInfo | null;
  viewport: string;
  charset: string;
  lang: string;
  hreflangs: HreflangItem[];
  headings: HeadingItem[];
  headingCounts: Record<string, number>;
  links: LinkItem[];
  linkCounts: {
    total: number;
    internal: number;
    external: number;
    nofollow: number;
    sponsored: number;
    ugc: number;
    emptyAnchor: number;
    jsPseudo: number;
  };
  images: ImageItem[];
  imageCounts: {
    total: number;
    missingAlt: number;
    decorative: number;
    oversized: number;
    lazyAboveFold: number;
    legacyFormat: number;
  };
  social: SocialTags;
  jsonLdBlocks: string[];
  visibleWordCount: number;
  cwv: CwvMetrics;
}

export type SsrFetchMode = "same-origin" | "clean-crawler";

export type SsrDiffSignalId =
  | "title"
  | "metaDescription"
  | "canonical"
  | "metaRobots"
  | "hreflang"
  | "headings"
  | "wordCount"
  | "links"
  | "jsonLd";

export type SsrDiffVerdict = "MATCH" | "MODIFIED" | "CSR_ONLY" | "SSR_ONLY" | "CRITICAL";

export interface SsrDiffItem {
  id: SsrDiffSignalId;
  ssrValue: string;
  csrValue: string;
  verdict: SsrDiffVerdict;
  severity: "ok" | "info" | "warning" | "critical";
  detailEn: string;
  detailZh: string;
}

export interface SsrDiffResult {
  mode: SsrFetchMode;
  fetchedUrl: string;
  httpStatus: number;
  ssrWordCount: number;
  csrWordCount: number;
  csrReliancePct: number;
  relianceSeverity: "ok" | "warning" | "critical";
  fatalNoindexDeadlock: boolean;
  items: SsrDiffItem[];
  fetchedAt: number;
  error?: string;
}

export interface BotAccessEvaluation {
  token: string;
  vendor: string;
  category: "retrieval" | "training";
  allowed: boolean;
  matchedAgentGroup: string;
  matchedRule: string;
  purposeEn: string;
  purposeZh: string;
}

export interface PageAiDirectives {
  noindex: boolean;
  noai: boolean;
  noimageai: boolean;
  nosnippet: boolean;
  maxSnippetZero: boolean;
  rawCombined: string;
}

export interface RobotsEvalResult {
  status: number;
  found: boolean;
  fetchedUrl: string;
  sitemaps: string[];
  retrievalBots: BotAccessEvaluation[];
  trainingBots: BotAccessEvaluation[];
  blockedRetrievalCount: number;
  blockedTrainingCount: number;
  pageDirectives: PageAiDirectives;
}

export type LlmsValidationStatus =
  | "VALID"
  | "MISSING"
  | "INVALID_SOFT_404"
  | "INVALID_EMPTY"
  | "INVALID_FORMAT"
  | "HTTP_ERROR";

export interface LlmsValidationResult {
  kind: "llms.txt" | "llms-full.txt";
  fetchedUrl: string;
  httpStatus: number;
  contentType: string;
  status: LlmsValidationStatus;
  h1Title: string | null;
  summaryQuote: string | null;
  sectionCount: number;
  markdownLinkCount: number;
  byteSize: number;
  reasonEn: string;
  reasonZh: string;
}

export interface SchemaSyntaxError {
  blockIndex: number;
  message: string;
  line: number;
  column: number;
  offset: number;
  snippet: string;
}

export interface SchemaEntityAudit {
  id: string;
  types: string[];
  name: string;
  sameAs: string[];
  authoritySameAs: string[];
  missingFields: string[];
  presentFields: string[];
  raw: Record<string, unknown>;
}

export interface SchemaAuditResult {
  blockCount: number;
  entities: SchemaEntityAudit[];
  allTypes: string[];
  syntaxErrors: SchemaSyntaxError[];
  totalSameAsCount: number;
  authorityDomains: string[];
  warningsEn: string[];
  warningsZh: string[];
}

export interface HeaderConflictIssue {
  id: string;
  severity: "critical" | "warning" | "info";
  titleEn: string;
  titleZh: string;
  detailEn: string;
  detailZh: string;
  headerValue?: string;
  htmlValue?: string;
}

export type SitemapValidationStatus =
  | "VALID_URLSET"
  | "VALID_INDEX"
  | "MISSING"
  | "INVALID_SOFT_404"
  | "INVALID_XML"
  | "HTTP_ERROR";

export interface SitemapValidationResult {
  fetchedUrl: string;
  source: "robots.txt" | "default";
  httpStatus: number;
  contentType: string;
  status: SitemapValidationStatus;
  urlCount: number;
  childSitemapCount: number;
  byteSize: number;
  truncatedBytes?: boolean;
  reasonEn: string;
  reasonZh: string;
}

export interface GeoAuditResult {
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  robots: RobotsEvalResult;
  llmsTxt: LlmsValidationResult;
  llmsFullTxt: LlmsValidationResult;
  sitemap?: SitemapValidationResult;
  schema: SchemaAuditResult;
  notesEn: string[];
  notesZh: string[];
}

export interface AuditIssueCard {
  id: string;
  severity: "critical" | "warning" | "info";
  category: "indexability" | "redirects" | "onpage" | "ssr" | "geo" | "cwv" | "media";
  titleEn: string;
  titleZh: string;
  detailEn: string;
  detailZh: string;
  selector?: string;
}

export interface HealthScoreResult {
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  indexable: boolean;
  indexabilityReasonEn: string;
  indexabilityReasonZh: string;
  issues: AuditIssueCard[];
}

export interface RawFetchedResource {
  fetchedUrl: string;
  status: number;
  contentType: string;
  body: string;
  byteLength: number;
  truncatedBytes?: boolean;
  error?: string;
}

export interface GeoResourceBundle {
  origin: string;
  robotsTxt: RawFetchedResource;
  llmsTxt: RawFetchedResource;
  llmsFullTxt: RawFetchedResource;
  sitemapXml?: RawFetchedResource;
  sitemapSource?: "robots.txt" | "default";
}

export interface FullAuditReportBundle {
  generatedAt: string;
  version: string;
  url: string;
  health: HealthScoreResult;
  session: TabHopSession | null;
  headerIssues: HeaderConflictIssue[];
  snapshot: DomSeoSnapshot | null;
  ssrDiff: SsrDiffResult | null;
  geo: GeoAuditResult | null;
}
