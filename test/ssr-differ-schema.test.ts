import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { auditJsonLdBlocks } from "../src/analyzers/schema-auditor.js";
import { computeSsrCsrDiff } from "../src/content/ssr-differ.js";
import type { DomSeoSnapshot } from "../src/shared/types.js";

function makeHydratedSnapshot(overrides: Partial<DomSeoSnapshot> = {}): DomSeoSnapshot {
  return {
    url: "https://app.example.com/solutions",
    origin: "https://app.example.com",
    capturedAt: Date.now(),
    title: "Enterprise AI Search Platform | Example",
    titleCount: 1,
    titleLength: 39,
    titlePixelWidth: 340,
    metaDescription: "Comprehensive AI search analytics and technical SEO automation.",
    metaDescriptionCount: 1,
    metaDescriptionLength: 63,
    metaDescriptionPixelWidth: 410,
    canonical: "https://app.example.com/solutions",
    canonicalCount: 1,
    metaRobots: "index, follow",
    metaGooglebot: "",
    metaRefresh: null,
    viewport: "width=device-width, initial-scale=1",
    charset: "UTF-8",
    lang: "en",
    hreflangs: [
      {
        hreflang: "en",
        href: "https://app.example.com/solutions",
        validCode: true,
        isXDefault: false,
        source: "html",
      },
    ],
    headings: [
      { level: 1, text: "Enterprise AI Search Platform", hidden: false, selector: "h1" },
      { level: 2, text: "Core Capabilities", hidden: false, selector: "h2" },
    ],
    headingCounts: { h1: 1, h2: 1, h3: 0, h4: 0, h5: 0, h6: 0 },
    links: [],
    linkCounts: {
      total: 18,
      internal: 14,
      external: 2,
      nofollow: 0,
      sponsored: 0,
      ugc: 0,
      emptyAnchor: 0,
      jsPseudo: 2,
    },
    images: [],
    imageCounts: {
      total: 0,
      missingAlt: 0,
      decorative: 0,
      oversized: 0,
      lazyAboveFold: 0,
      legacyFormat: 0,
    },
    social: { og: {}, twitter: {} },
    jsonLdBlocks: [
      JSON.stringify({
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: [{ "@type": "Question", name: "What is GEO?" }],
      }),
    ],
    visibleWordCount: 240,
    cwv: {
      ttfbMs: 120,
      lcpMs: 1100,
      lcpSelector: "h1",
      clsScore: 0.01,
      clsSelector: null,
      inpMs: 48,
      inpSelector: null,
      collectedAt: Date.now(),
    },
    ...overrides,
  };
}

describe("9-Signal SSR vs CSR Semantic Differ & JSON-LD @graph Auditor", () => {
  it("detects CSR-only hydration traps, fatal SSR noindex + CSR index deadlock, and >90% CSR Reliance", () => {
    const emptyShellHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Loading...</title>
  <meta name="robots" content="noindex, nofollow">
</head>
<body>
  <div id="root">Loading</div>
  <script src="/bundle.js"></script>
</body>
</html>`;

    const csr = makeHydratedSnapshot();
    const diff = computeSsrCsrDiff({
      rawHtml: emptyShellHtml,
      httpStatus: 200,
      mode: "clean-crawler",
      csrSnapshot: csr,
    });

    assert.equal(diff.items.length, 9);
    assert.equal(diff.fatalNoindexDeadlock, true);
    assert.ok(diff.csrReliancePct >= 95);
    assert.equal(diff.relianceSeverity, "critical");

    const byId = Object.fromEntries(diff.items.map((i) => [i.id, i]));
    assert.equal(byId.title?.verdict, "CSR_ONLY");
    assert.equal(byId.metaDescription?.verdict, "CSR_ONLY");
    assert.equal(byId.canonical?.verdict, "CSR_ONLY");
    assert.equal(byId.metaRobots?.verdict, "CRITICAL");
    assert.equal(byId.hreflang?.verdict, "CSR_ONLY");
    assert.equal(byId.headings?.verdict, "CSR_ONLY");
    assert.equal(byId.wordCount?.verdict, "CSR_ONLY");
    assert.equal(byId.links?.verdict, "CSR_ONLY");
    assert.equal(byId.jsonLd?.verdict, "CSR_ONLY");
  });

  it("flattens nested JSON-LD @graph arrays, audits sameAs authority links, and pinpoints JSON syntax errors", () => {
    const validGraphBlock = JSON.stringify({
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "Organization",
          "@id": "https://isot.si/#org",
          name: "ISOT Labs",
          url: "https://isot.si/",
          logo: "https://isot.si/logo.png",
          sameAs: [
            "https://github.com/showhoo",
            "https://www.wikidata.org/wiki/Q42",
          ],
        },
        {
          "@type": ["Article", "TechArticle"],
          headline: "2026 GEO Technical Specification",
          datePublished: "2026-12-30",
          // intentionally missing `author` and `dateModified`
        },
      ],
    });

    const brokenJsonBlock = `{
  "@context": "https://schema.org",
  "@type": "Product",
  "name": "Broken Trailing Comma",
}`;

    const audit = auditJsonLdBlocks([validGraphBlock, brokenJsonBlock]);

    assert.equal(audit.blockCount, 2);
    assert.equal(audit.entities.length, 2);
    assert.ok(audit.allTypes.includes("Organization"));
    assert.ok(audit.allTypes.includes("Article"));
    assert.equal(audit.totalSameAsCount, 2);
    assert.ok(audit.authorityDomains.includes("github.com"));
    assert.ok(audit.authorityDomains.includes("wikidata.org"));

    const articleEntity = audit.entities.find((e) => e.types.includes("Article"));
    assert.ok(articleEntity);
    assert.ok(articleEntity.missingFields.includes("author"));
    assert.ok(articleEntity.missingFields.includes("dateModified"));

    // Syntax error pinpointing on block #2
    assert.equal(audit.syntaxErrors.length, 1);
    assert.equal(audit.syntaxErrors[0]!.blockIndex, 2);
    assert.ok(audit.syntaxErrors[0]!.line >= 4);
    assert.ok(audit.syntaxErrors[0]!.offset > 40);
  });
});
