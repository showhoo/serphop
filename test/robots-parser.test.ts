import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  evaluateAgentOnPath,
  evaluateRobotsForUrl,
  parsePageAiDirectives,
  parseRobotsTxt,
} from "../src/analyzers/robots-parser.js";

describe("RFC 9309 robots.txt parser & 2026 AI Crawler evaluator", () => {
  it("supports wildcards (*), end anchors ($), longest-path precedence, and equal-length Allow tie-breaker", () => {
    const sample = `\uFEFF
# Global rules with UTF-8 BOM and inline comments
User-agent: * # fallback group
Disallow: /private/
Allow: /private/public-note$
Disallow: /*.pdf$
Allow: /docs/open.pdf$
Disallow: /equal-tie
Allow: /equal-tie

Sitemap: https://example.com/sitemap.xml
Sitemap: https://example.com/sitemap-news.xml
`;
    const parsed = parseRobotsTxt(sample);
    assert.deepEqual(parsed.sitemaps, [
      "https://example.com/sitemap.xml",
      "https://example.com/sitemap-news.xml",
    ]);

    assert.equal(evaluateAgentOnPath(parsed, "Googlebot", "/private/secret").allowed, false);
    assert.equal(evaluateAgentOnPath(parsed, "Googlebot", "/private/public-note").allowed, true);
    assert.equal(
      evaluateAgentOnPath(parsed, "Googlebot", "/private/public-note/extra").allowed,
      false
    );

    // $ end anchor check
    assert.equal(evaluateAgentOnPath(parsed, "Bingbot", "/reports/q4.pdf").allowed, false);
    assert.equal(
      evaluateAgentOnPath(parsed, "Bingbot", "/reports/q4.pdf?preview=true").allowed,
      true
    );
    assert.equal(evaluateAgentOnPath(parsed, "Bingbot", "/docs/open.pdf").allowed, true);

    // Equal-length Allow beats Disallow per RFC 9309 Section 2.2.2
    assert.equal(evaluateAgentOnPath(parsed, "PerplexityBot", "/equal-tie").allowed, true);
  });

  it("applies specific AI bot group rules overriding User-agent: * and separates Retrieval vs Training bots", () => {
    const robotsBody = `
User-agent: *
Allow: /
Disallow: /admin/

User-agent: GPTBot
User-agent: CCBot
User-agent: Bytespider
Disallow: /

User-agent: OAI-SearchBot
Allow: /
Disallow: /internal-only/
`;

    const result = evaluateRobotsForUrl({
      pageUrl: "https://example.com/blog/2026-geo-guide",
      robotsStatus: 200,
      robotsBody,
      robotsContentType: "text/plain",
      metaRobots: "index, follow, noai",
      xRobotsTag: "max-snippet:0",
    });

    assert.equal(result.found, true);
    assert.equal(result.retrievalBots.length, 8);
    assert.equal(result.trainingBots.length, 6);

    const oaiSearch = result.retrievalBots.find((b) => b.token === "OAI-SearchBot");
    assert.ok(oaiSearch);
    assert.equal(oaiSearch.allowed, true);
    assert.equal(oaiSearch.matchedAgentGroup, "OAI-SearchBot");

    const gptTraining = result.trainingBots.find((b) => b.token === "GPTBot");
    assert.ok(gptTraining);
    assert.equal(gptTraining.allowed, false);
    assert.equal(result.blockedRetrievalCount, 0);
    assert.equal(result.blockedTrainingCount, 3);

    // Page-level AI directives
    assert.equal(result.pageDirectives.noindex, false);
    assert.equal(result.pageDirectives.noai, true);
    assert.equal(result.pageDirectives.maxSnippetZero, true);
  });

  it("treats SPA HTML soft-404 responses on /robots.txt as absent (default ALLOW)", () => {
    const res = evaluateRobotsForUrl({
      pageUrl: "https://spa.example.com/pricing",
      robotsStatus: 200,
      robotsBody: "<!DOCTYPE html><html><body><div id='root'></div></body></html>",
      robotsContentType: "text/html; charset=utf-8",
    });
    assert.equal(res.found, false);
    assert.equal(res.blockedRetrievalCount, 0);

    const dir = parsePageAiDirectives("noindex, noimageai", "nosnippet", "");
    assert.equal(dir.noindex, true);
    assert.equal(dir.noimageai, true);
    assert.equal(dir.nosnippet, true);
  });
});
