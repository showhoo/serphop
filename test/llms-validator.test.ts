import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  validateLlmsDocument,
  validateSitemapDocument,
} from "../src/analyzers/llms-validator.js";

describe("/llms.txt & /llms-full.txt validator with SPA Soft-404 protection", () => {
  it("validates well-formed llmstxt.org Markdown and extracts H1, summary, sections, and link counts", () => {
    const md = `# SerpHop Technical Docs

> Lossless HTTP redirect path tracer, SSR vs CSR differ, and 2026 GEO readiness inspector.

## Core Guides
- [Architecture Overview](https://isot.si/serphop/architecture.md): 3-layer hop engine
- [RFC 9309 AI Crawlers](/docs/ai-bots.md): Retrieval vs Training crawler matrix

## API Reference
- [Report Schema](https://isot.si/serphop/schema.json)
`;

    const res = validateLlmsDocument({
      kind: "llms.txt",
      fetchedUrl: "https://isot.si/llms.txt",
      httpStatus: 200,
      contentType: "text/markdown; charset=utf-8",
      body: md,
    });

    assert.equal(res.status, "VALID");
    assert.equal(res.h1Title, "SerpHop Technical Docs");
    assert.ok(res.summaryQuote?.includes("Lossless HTTP redirect"));
    assert.equal(res.sectionCount, 2);
    assert.equal(res.markdownLinkCount, 3);
    assert.ok(res.byteSize > 150);
  });

  it("rejects SPA HTML Soft-404 pages returning HTTP 200 with text/html or <!DOCTYPE html>", () => {
    const htmlShell = `<!DOCTYPE html>
<html lang="en">
  <head><title>App</title></head>
  <body><div id="root"></div><script src="/assets/index.js"></script></body>
</html>`;

    const byContentType = validateLlmsDocument({
      kind: "llms.txt",
      fetchedUrl: "https://spa.example.com/llms.txt",
      httpStatus: 200,
      contentType: "text/html; charset=UTF-8",
      body: "# Even if body starts with hash",
    });
    assert.equal(byContentType.status, "INVALID_SOFT_404");

    const byBodyDoctype = validateLlmsDocument({
      kind: "llms-full.txt",
      fetchedUrl: "https://spa.example.com/llms-full.txt",
      httpStatus: 200,
      contentType: "text/plain",
      body: htmlShell,
    });
    assert.equal(byBodyDoctype.status, "INVALID_SOFT_404");
  });

  it("classifies HTTP 404 as MISSING and non-H1 plain text as INVALID_FORMAT", () => {
    const missing = validateLlmsDocument({
      kind: "llms.txt",
      fetchedUrl: "https://example.com/llms.txt",
      httpStatus: 404,
      contentType: "text/plain",
      body: "Not Found",
    });
    assert.equal(missing.status, "MISSING");

    const malformed = validateLlmsDocument({
      kind: "llms.txt",
      fetchedUrl: "https://example.com/llms.txt",
      httpStatus: 200,
      contentType: "text/plain",
      body: "Just random prose without a leading Markdown H1 title.",
    });
    assert.equal(malformed.status, "INVALID_FORMAT");
  });

  it("validates XML Sitemaps (<urlset> & <sitemapindex>), tolerates 2MB truncated streams, and rejects SPA HTML Soft-404s", () => {
    const validUrlset = `<?xml version="1.0" encoding="UTF-8"?>
<?xml-stylesheet type="text/xsl" href="/sitemap.xsl"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://isot.si/</loc></url>
  <url><loc>https://isot.si/serphop/</loc></url>
</urlset>`;

    const resUrlset = validateSitemapDocument({
      fetchedUrl: "https://isot.si/sitemap.xml",
      source: "robots.txt",
      httpStatus: 200,
      contentType: "application/xml; charset=utf-8",
      body: validUrlset,
    });
    assert.equal(resUrlset.status, "VALID_URLSET");
    assert.equal(resUrlset.urlCount, 2);

    const validIndex = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>https://isot.si/sitemap-pages.xml</loc></sitemap>
  <sitemap><loc>https://isot.si/sitemap-blog.xml</loc></sitemap>
  <sitemap><loc>https://isot.si/sitemap-docs.xml</loc></sitemap>
</sitemapindex>`;

    const resIndex = validateSitemapDocument({
      fetchedUrl: "https://isot.si/sitemap_index.xml",
      source: "robots.txt",
      httpStatus: 200,
      contentType: "text/xml",
      body: validIndex,
    });
    assert.equal(resIndex.status, "VALID_INDEX");
    assert.equal(resIndex.childSitemapCount, 3);

    // Truncated >2MB stream sample (missing closing </urlset> because stream stopped at 2MB cap)
    const truncatedLargeXml = `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://isot.si/1</loc></url><url><loc>https://isot.si/2</loc>`;
    const resTruncated = validateSitemapDocument({
      fetchedUrl: "https://isot.si/large-sitemap.xml",
      source: "default",
      httpStatus: 200,
      contentType: "application/xml",
      body: truncatedLargeXml,
      truncatedBytes: true,
    });
    assert.equal(resTruncated.status, "VALID_URLSET");
    assert.equal(resTruncated.urlCount, 2);

    // Rejects SPA HTML soft-404 on /sitemap.xml
    const soft404Sitemap = validateSitemapDocument({
      fetchedUrl: "https://spa.example.com/sitemap.xml",
      source: "default",
      httpStatus: 200,
      contentType: "text/html; charset=utf-8",
      body: "<!DOCTYPE html><html><body><div id='app'>404 Page Not Found</div></body></html>",
    });
    assert.equal(soft404Sitemap.status, "INVALID_SOFT_404");

    // Rejects broken/unclosed non-truncated XML
    const brokenXml = validateSitemapDocument({
      fetchedUrl: "https://example.com/sitemap.xml",
      source: "default",
      httpStatus: 200,
      contentType: "application/xml",
      body: "<urlset><url><loc>https://example.com/</loc></url>",
    });
    assert.equal(brokenXml.status, "INVALID_XML");
  });
});
