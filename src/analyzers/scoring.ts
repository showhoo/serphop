/**
 * Overall SEO Health Score (0-100) & 2026 AI/GEO Readiness Score (0-100) calculators.
 */
import { CWV_THRESHOLDS, SERP_LIMITS } from "../shared/constants.js";
import type {
  AuditIssueCard,
  DomSeoSnapshot,
  GeoAuditResult,
  HeaderConflictIssue,
  HealthScoreResult,
  LlmsValidationResult,
  RobotsEvalResult,
  SchemaAuditResult,
  SsrDiffResult,
  TabHopSession,
} from "../shared/types.js";

function scoreToGrade(score: number): "A" | "B" | "C" | "D" | "F" {
  if (score >= 90) return "A";
  if (score >= 78) return "B";
  if (score >= 62) return "C";
  if (score >= 45) return "D";
  return "F";
}

export function computeGeoAuditScore(params: {
  robots: RobotsEvalResult;
  llmsTxt: LlmsValidationResult;
  llmsFullTxt: LlmsValidationResult;
  schema: SchemaAuditResult;
  ssrDiff: SsrDiffResult | null;
}): GeoAuditResult {
  const { robots, llmsTxt, llmsFullTxt, schema, ssrDiff } = params;
  let score = 100;
  const notesEn: string[] = [];
  const notesZh: string[] = [];

  // 1. Live AI retrieval bots (up to -40 pts)
  if (robots.blockedRetrievalCount > 0) {
    const penalty = Math.min(40, robots.blockedRetrievalCount * 8);
    score -= penalty;
    notesEn.push(`${robots.blockedRetrievalCount}/8 Live AI Retrieval bots are blocked by robots.txt (-${penalty} pts).`);
    notesZh.push(`${robots.blockedRetrievalCount}/8 个实时 AI 检索与引用爬虫被 robots.txt 拦截（-${penalty} 分）。`);
  } else {
    notesEn.push("All 8 Live AI Search & Citation bots (OAI-SearchBot, PerplexityBot, Claude-SearchBot, Googlebot, Bingbot) are ALLOWED.");
    notesZh.push("全部 8 类实时 AI 搜索与引用爬虫均已放行（ALLOW）。");
  }

  // 2. Page-level AI blocking directives
  const pd = robots.pageDirectives;
  if (pd.noindex) {
    score -= 35;
    notesEn.push("Page carries noindex directive, excluding it from search & AI grounding indexes (-35 pts).");
    notesZh.push("页面携带 noindex 指令，无法进入搜索与 AI 检索接地索引（-35 分）。");
  }
  if (pd.nosnippet || pd.maxSnippetZero) {
    score -= 25;
    notesEn.push("nosnippet / max-snippet:0 blocks Google AI Overviews and Bing Copilot citations (-25 pts).");
    notesZh.push("nosnippet / max-snippet:0 会直接阻断 Google AI Overviews 与 Copilot 摘要引用（-25 分）。");
  }
  if (pd.noai) {
    score -= 10;
    notesEn.push("noai directive declared in meta/headers (-10 pts).");
    notesZh.push("页面声明了 noai 限制指令（-10 分）。");
  }

  // 3. /llms.txt & /llms-full.txt verification
  if (llmsTxt.status === "INVALID_SOFT_404") {
    score -= 12;
    notesEn.push("/llms.txt returns an SPA HTML soft-404 shell instead of Markdown (-12 pts).");
    notesZh.push("/llms.txt 返回了 SPA HTML 软 404 壳页面，易误导大模型代理抓取（-12 分）。");
  } else if (llmsTxt.status !== "VALID") {
    score -= 8;
    notesEn.push("Publish a clean Markdown /llms.txt index to guide LLM agents (+8 pts potential).");
    notesZh.push("建议发布标准 Markdown 格式的 /llms.txt 站点导航索引（可提升 8 分）。");
  } else {
    notesEn.push(`/llms.txt verified (${llmsTxt.markdownLinkCount} curated links).`);
    notesZh.push(`/llms.txt 校验通过（含 ${llmsTxt.markdownLinkCount} 条精选链接）。`);
  }

  if (llmsFullTxt.status === "INVALID_SOFT_404") {
    score -= 5;
    notesEn.push("/llms-full.txt returns an HTML soft-404 shell (-5 pts).");
    notesZh.push("/llms-full.txt 存在 HTML 软 404 假阳性（-5 分）。");
  }

  // 4. Schema.org JSON-LD & Entity Authority
  if (schema.syntaxErrors.length > 0) {
    score -= 15;
    notesEn.push(`${schema.syntaxErrors.length} JSON-LD syntax error(s) invalidate structured entity extraction (-15 pts).`);
    notesZh.push(`存在 ${schema.syntaxErrors.length} 处 JSON-LD 语法错误，导致结构化实体失效（-15 分）。`);
  } else if (schema.entities.length === 0) {
    score -= 12;
    notesEn.push("No JSON-LD structured data entities found (-12 pts).");
    notesZh.push("页面未部署 Schema.org JSON-LD 结构化数据（-12 分）。");
  } else if (schema.totalSameAsCount === 0) {
    score -= 5;
    notesEn.push("Add sameAs links (Wikidata/Wikipedia/GitHub/LinkedIn) to anchor brand entities (+5 pts potential).");
    notesZh.push("建议在 JSON-LD 中补充 sameAs 权威外部实体链接以增强知识图谱消歧（可提升 5 分）。");
  }

  // 5. SSR vs CSR readability for non-JS AI crawlers
  if (ssrDiff && !ssrDiff.error) {
    if (ssrDiff.csrReliancePct > 75) {
      score -= 22;
      notesEn.push(`High CSR Reliance (${ssrDiff.csrReliancePct}%): non-JS AI crawlers see an almost empty page (-22 pts).`);
      notesZh.push(`客户端渲染依赖率高达 ${ssrDiff.csrReliancePct}%：不执行 JS 的 AI 检索爬虫几乎只能读到白板（-22 分）。`);
    } else if (ssrDiff.csrReliancePct > 40) {
      score -= 10;
      notesEn.push(`Moderate CSR Reliance (${ssrDiff.csrReliancePct}%): partial content missing from raw SSR HTML (-10 pts).`);
      notesZh.push(`客户端渲染依赖率为 ${ssrDiff.csrReliancePct}%：部分正文未在 SSR 原始 HTML 直出（-10 分）。`);
    }
  }

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  return {
    score: clamped,
    grade: scoreToGrade(clamped),
    robots,
    llmsTxt,
    llmsFullTxt,
    schema,
    notesEn,
    notesZh,
  };
}

export function computeOverallHealthScore(params: {
  session: TabHopSession | null;
  snapshot: DomSeoSnapshot | null;
  headerIssues: HeaderConflictIssue[];
  ssrDiff: SsrDiffResult | null;
  geo: GeoAuditResult | null;
}): HealthScoreResult {
  const { session, snapshot, headerIssues, ssrDiff, geo } = params;
  let score = 100;
  const issues: AuditIssueCard[] = [];

  let indexable = true;
  let reasonEn = "Indexable (HTTP 200 & no blocking directives)";
  let reasonZh = "允许索引（HTTP 200 且无阻断指令）";

  // 1. HTTP status & Hop checks
  const finalHop = session?.hops[session.hops.length - 1];
  if (finalHop && finalHop.statusCode >= 400) {
    indexable = false;
    reasonEn = `Non-indexable HTTP ${finalHop.statusCode} response`;
    reasonZh = `HTTP ${finalHop.statusCode} 错误响应，无法被索引`;
    score -= 45;
    issues.push({
      id: "http-error-status",
      severity: "critical",
      category: "indexability",
      titleEn: `HTTP ${finalHop.statusCode} Error Status`,
      titleZh: `最终落地页返回 HTTP ${finalHop.statusCode} 错误状态码`,
      detailEn: `Page returned HTTP ${finalHop.statusCode} (${finalHop.url}). Search engines drop 4xx/5xx URLs.`,
      detailZh: `页面返回了 HTTP ${finalHop.statusCode}，搜索引擎会将 4xx/5xx 页面移出索引库。`,
    });
  }

  // 2. Fold in Header conflict issues
  for (const hi of headerIssues) {
    issues.push({
      id: hi.id,
      severity: hi.severity,
      category: hi.id.includes("robots") || hi.id.includes("canonical") ? "indexability" : "redirects",
      titleEn: hi.titleEn,
      titleZh: hi.titleZh,
      detailEn: hi.detailEn,
      detailZh: hi.detailZh,
    });
    if (hi.severity === "critical") score -= 22;
    else if (hi.severity === "warning") score -= 7;
  }

  // 3. Robots / Indexability check
  if (geo?.robots.pageDirectives.noindex) {
    indexable = false;
    reasonEn = `Blocked by noindex (${geo.robots.pageDirectives.rawCombined})`;
    reasonZh = `被 noindex 指令阻断索引（${geo.robots.pageDirectives.rawCombined}）`;
    score -= 30;
    if (!issues.some((i) => i.id === "x-robots-noindex-conflict")) {
      issues.push({
        id: "page-noindex",
        severity: "critical",
        category: "indexability",
        titleEn: "Page Blocked by noindex Directive",
        titleZh: "页面包含 noindex 禁止索引指令",
        detailEn: `Active directive: "${geo.robots.pageDirectives.rawCombined}".`,
        detailZh: `当前生效指令："${geo.robots.pageDirectives.rawCombined}"。`,
      });
    }
  }

  const googlebotEval = geo?.robots.retrievalBots.find((b) => b.token === "Googlebot");
  if (googlebotEval && !googlebotEval.allowed) {
    indexable = false;
    reasonEn = `Googlebot blocked by robots.txt (${googlebotEval.matchedRule})`;
    reasonZh = `Googlebot 被 robots.txt 拦截（${googlebotEval.matchedRule}）`;
    score -= 25;
    issues.push({
      id: "googlebot-blocked",
      severity: "critical",
      category: "indexability",
      titleEn: "Googlebot Disallowed in /robots.txt",
      titleZh: "/robots.txt 拦截了 Googlebot 抓取",
      detailEn: `Matched rule "${googlebotEval.matchedRule}" in group [${googlebotEval.matchedAgentGroup}].`,
      detailZh: `命中规则组 [${googlebotEval.matchedAgentGroup}] 中的 "${googlebotEval.matchedRule}"。`,
    });
  }

  // 4. On-page DOM snapshot checks
  if (snapshot) {
    if (!snapshot.title) {
      score -= 18;
      issues.push({
        id: "missing-title",
        severity: "critical",
        category: "onpage",
        titleEn: "Missing <title> Tag",
        titleZh: "缺失网页 <title> 标题标签",
        detailEn: "Every indexable page requires a descriptive, unique <title>.",
        detailZh: "任何可索引页面都必须包含唯一且描述清晰的 <title> 标签。",
      });
    } else if (snapshot.titlePixelWidth > SERP_LIMITS.titleMaxDesktopPx) {
      score -= 4;
      issues.push({
        id: "title-pixel-truncation",
        severity: "warning",
        category: "onpage",
        titleEn: `Title Exceeds SERP Pixel Limit (${snapshot.titlePixelWidth}px > ${SERP_LIMITS.titleMaxDesktopPx}px)`,
        titleZh: `Title 超出搜索结果像素宽度上限（${snapshot.titlePixelWidth}px > ${SERP_LIMITS.titleMaxDesktopPx}px）`,
        detailEn: `Title (${snapshot.titleLength} chars) will truncate with an ellipsis on Google Desktop/Mobile SERPs.`,
        detailZh: `当前标题（${snapshot.titleLength} 字符）在 Google 桌面与移动端搜索结果中会被省略号截断。`,
      });
    }

    if (!snapshot.metaDescription) {
      score -= 8;
      issues.push({
        id: "missing-meta-desc",
        severity: "warning",
        category: "onpage",
        titleEn: "Missing Meta Description",
        titleZh: "缺失 Meta Description 描述标签",
        detailEn: "Add a 70–160 character summary to control SERP snippets and AI grounding summaries.",
        detailZh: "建议补充 70–160 字符的摘要描述，提升搜索点击率与 AI 引用准确度。",
      });
    }

    if (!snapshot.canonical) {
      score -= 8;
      issues.push({
        id: "missing-canonical",
        severity: "warning",
        category: "onpage",
        titleEn: "Missing <link rel='canonical'> Tag",
        titleZh: "未声明 <link rel='canonical'> 规范链接",
        detailEn: "Declare a self-referencing or primary canonical URL to prevent parameter duplicate dilution.",
        detailZh: "建议声明自引用或主规范 URL，防止带参 URL 分散页面权重。",
      });
    } else if (snapshot.canonicalCount > 1) {
      score -= 12;
      issues.push({
        id: "multiple-canonicals",
        severity: "critical",
        category: "onpage",
        titleEn: `Multiple Canonical Tags Detected (${snapshot.canonicalCount})`,
        titleZh: `页面存在多个 <link rel="canonical"> 标签（${snapshot.canonicalCount} 个）`,
        detailEn: "Multiple canonical tags cause search engines to ignore canonical signals.",
        detailZh: "存在多个规范标签会导致搜索引擎放弃采信 Canonical 信号。",
      });
    }

    const h1Count = snapshot.headingCounts.h1 ?? 0;
    if (h1Count === 0) {
      score -= 8;
      issues.push({
        id: "missing-h1",
        severity: "warning",
        category: "onpage",
        titleEn: "Missing H1 Heading",
        titleZh: "页面缺少 H1 一级标题",
        detailEn: "Provide a clear primary <h1> heading matching page search intent.",
        detailZh: "建议设置明确的 <h1> 主标题以标识页面核心主题。",
      });
    } else if (h1Count > 1) {
      score -= 3;
      issues.push({
        id: "multiple-h1",
        severity: "info",
        category: "onpage",
        titleEn: `Multiple H1 Headings (${h1Count})`,
        titleZh: `存在多个 H1 一级标题（${h1Count} 个）`,
        detailEn: "Prefer a single primary H1 with nested H2–H6 subheadings.",
        detailZh: "建议保持单一主 H1 并使用 H2–H6 组织章节结构。",
      });
    }

    const skippedHeading = snapshot.headings.find((h) => h.skippedFrom !== undefined);
    if (skippedHeading) {
      score -= 3;
      issues.push({
        id: "skipped-heading-level",
        severity: "warning",
        category: "onpage",
        titleEn: `Heading Hierarchy Skipped (H${skippedHeading.skippedFrom} → H${skippedHeading.level})`,
        titleZh: `标题层级跳级（H${skippedHeading.skippedFrom} → H${skippedHeading.level}）`,
        detailEn: `Heading "${skippedHeading.text.slice(0, 50)}" jumps levels, hurting accessibility & document chunking.`,
        detailZh: `标题 "${skippedHeading.text.slice(0, 50)}" 存在跳级，影响无障碍阅读与 RAG 文档切片。`,
        selector: skippedHeading.selector,
      });
    }

    if (snapshot.imageCounts.missingAlt > 0) {
      score -= Math.min(8, snapshot.imageCounts.missingAlt * 2);
      const firstMissing = snapshot.images.find((img) => img.isMissingAlt);
      issues.push({
        id: "images-missing-alt",
        severity: "warning",
        category: "media",
        titleEn: `${snapshot.imageCounts.missingAlt} Image(s) Missing alt Attribute`,
        titleZh: `${snapshot.imageCounts.missingAlt} 张图片缺失 alt 替代文本属性`,
        detailEn: 'Use descriptive alt text for informative images or explicit alt="" for decorative graphics.',
        detailZh: '内容图片请补充描述性 alt，纯装饰图请显式声明空 alt=""。',
        selector: firstMissing?.selector,
      });
    }

    if (snapshot.imageCounts.lazyAboveFold > 0) {
      score -= 5;
      const firstLazy = snapshot.images.find((img) => img.lazyAboveFoldWarning);
      issues.push({
        id: "lcp-lazy-above-fold",
        severity: "warning",
        category: "cwv",
        titleEn: `${snapshot.imageCounts.lazyAboveFold} Above-the-Fold Image(s) Use loading="lazy"`,
        titleZh: `${snapshot.imageCounts.lazyAboveFold} 张首屏可视图片误用 loading="lazy"`,
        detailEn: 'Lazy-loading hero images delays LCP. Remove loading="lazy" and add fetchpriority="high".',
        detailZh: '首屏大图设置懒加载会严重拖慢 LCP，应移除 loading="lazy" 并添加 fetchpriority="high"。',
        selector: firstLazy?.selector,
      });
    }

    // CWV Poor thresholds
    if (snapshot.cwv.lcpMs !== null && snapshot.cwv.lcpMs > CWV_THRESHOLDS.lcp.poor) {
      score -= 8;
      issues.push({
        id: "cwv-poor-lcp",
        severity: "warning",
        category: "cwv",
        titleEn: `Poor LCP (${snapshot.cwv.lcpMs}ms > ${CWV_THRESHOLDS.lcp.poor}ms)`,
        titleZh: `LCP 最大内容绘制偏慢（${snapshot.cwv.lcpMs}ms > ${CWV_THRESHOLDS.lcp.poor}ms）`,
        detailEn: "Optimize hero media priority, server TTFB, and render-blocking assets.",
        detailZh: "建议优化首屏媒体优先级、服务端 TTFB 与阻塞渲染资源。",
        selector: snapshot.cwv.lcpSelector ?? undefined,
      });
    }
    if (snapshot.cwv.clsScore !== null && snapshot.cwv.clsScore > CWV_THRESHOLDS.cls.poor) {
      score -= 8;
      issues.push({
        id: "cwv-poor-cls",
        severity: "warning",
        category: "cwv",
        titleEn: `Poor CLS Layout Shift (${snapshot.cwv.clsScore.toFixed(3)} > ${CWV_THRESHOLDS.cls.poor})`,
        titleZh: `CLS 累积布局偏移超标（${snapshot.cwv.clsScore.toFixed(3)} > ${CWV_THRESHOLDS.cls.poor}）`,
        detailEn: "Reserve explicit width/height or aspect-ratio on shifted containers.",
        detailZh: "请为动态加载图片与容器显式预留宽高或 aspect-ratio。",
        selector: snapshot.cwv.clsSelector ?? undefined,
      });
    }
  }

  // 5. SSR vs CSR critical divergences
  if (ssrDiff && !ssrDiff.error) {
    if (ssrDiff.fatalNoindexDeadlock) {
      indexable = false;
      reasonEn = "Fatal SSR noindex + CSR index Deadlock";
      reasonZh = "致命死锁：SSR 原始 HTML 为 noindex，CSR 移除无效";
      score -= 35;
      issues.push({
        id: "ssr-noindex-deadlock",
        severity: "critical",
        category: "ssr",
        titleEn: "Fatal Deadlock: SSR Serves noindex While CSR Changes to index",
        titleZh: "致命死锁：SSR 原始响应为 noindex，前端 JS 改写为 index 无效",
        detailEn: "Search crawlers drop pages upon seeing noindex in initial SSR HTML before running JavaScript!",
        detailZh: "搜索引擎在首轮抓取 SSR HTML 看到 noindex 会立即放弃进入无头渲染队列，前端移除 noindex 永远不会生效！",
      });
    }

    const canonDiff = ssrDiff.items.find((i) => i.id === "canonical");
    if (canonDiff && (canonDiff.verdict === "CRITICAL" || canonDiff.verdict === "CSR_ONLY")) {
      score -= 14;
      issues.push({
        id: "csr-canonical-mutation",
        severity: "critical",
        category: "ssr",
        titleEn: `Canonical ${canonDiff.verdict === "CSR_ONLY" ? "Injected Only by Client JS" : "Mutated by Client JS"}`,
        titleZh: `Canonical 规范链接${canonDiff.verdict === "CSR_ONLY" ? "仅靠客户端 JS 注入" : "被客户端 JS 篡改"}`,
        detailEn: `SSR="${canonDiff.ssrValue}" vs CSR="${canonDiff.csrValue}". Always serve authoritative canonical in raw SSR HTML.`,
        detailZh: `SSR="${canonDiff.ssrValue}" vs CSR="${canonDiff.csrValue}"。规范链接必须在服务端 HTML 直出。`,
      });
    }
  }

  const severityOrder = { critical: 0, warning: 1, info: 2 };
  issues.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  return {
    score: clamped,
    grade: scoreToGrade(clamped),
    indexable,
    indexabilityReasonEn: reasonEn,
    indexabilityReasonZh: reasonZh,
    issues,
  };
}
