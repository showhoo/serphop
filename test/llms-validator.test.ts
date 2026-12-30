import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { validateLlmsDocument } from "../src/analyzers/llms-validator.js";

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
});
