/**
 * Schema.org JSON-LD `@graph` flattener, syntax error line/offset locator,
 * and 2026 GEO Entity Authority (`sameAs` knowledge graph) auditor.
 */
import { AUTHORITY_DOMAINS } from "../shared/constants.js";
import type { SchemaAuditResult, SchemaEntityAudit, SchemaSyntaxError } from "../shared/types.js";

const REQUIRED_FIELDS_BY_TYPE: Record<string, string[]> = {
  Organization: ["name", "url", "logo", "sameAs"],
  Corporation: ["name", "url", "sameAs"],
  LocalBusiness: ["name", "address", "url"],
  Person: ["name", "sameAs"],
  Article: ["headline", "author", "datePublished", "dateModified"],
  NewsArticle: ["headline", "author", "datePublished", "dateModified"],
  BlogPosting: ["headline", "author", "datePublished"],
  TechArticle: ["headline", "author", "datePublished"],
  FAQPage: ["mainEntity"],
  Product: ["name", "description", "offers"],
  SoftwareApplication: ["name", "applicationCategory", "operatingSystem", "offers"],
  WebApplication: ["name", "applicationCategory", "offers"],
  BreadcrumbList: ["itemListElement"],
  WebSite: ["name", "url"],
};

function offsetToLineCol(source: string, offset: number): { line: number; column: number; snippet: string } {
  const clamped = Math.max(0, Math.min(offset, source.length));
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < clamped; i++) {
    if (source[i] === "\n") {
      line++;
      lastNewline = i;
    }
  }
  const column = clamped - lastNewline;
  const lines = source.split(/\r?\n/);
  const snippet = (lines[line - 1] ?? "").trim().slice(0, 120);
  return { line, column, snippet };
}

/**
 * Extracts character offset from V8 / SpiderMonkey JSON.parse error messages or scans for trailing commas.
 */
function locateJsonSyntaxError(raw: string, errMessage: string): { line: number; column: number; offset: number; snippet: string } {
  // V8: "... at position 142 (line 6 column 9)" or "... at position 142"
  const posMatch = errMessage.match(/position\s+(\d+)/i);
  if (posMatch) {
    const offset = Number(posMatch[1]);
    const loc = offsetToLineCol(raw, offset);
    return { offset, ...loc };
  }

  // SpiderMonkey: "... at line 6 column 9 of the JSON data"
  const lineColMatch = errMessage.match(/line\s+(\d+)\s+column\s+(\d+)/i);
  if (lineColMatch) {
    const line = Number(lineColMatch[1]);
    const column = Number(lineColMatch[2]);
    const lines = raw.split(/\r?\n/);
    let offset = 0;
    for (let i = 0; i < Math.min(line - 1, lines.length); i++) {
      offset += (lines[i]?.length ?? 0) + 1;
    }
    offset += Math.max(0, column - 1);
    const snippet = (lines[line - 1] ?? "").trim().slice(0, 120);
    return { line, column, offset, snippet };
  }

  // Fallback heuristic: scan for trailing comma `, }` or `, ]`
  const trailingComma = raw.match(/,(\s*[}\]])/);
  if (trailingComma && trailingComma.index !== undefined) {
    const offset = trailingComma.index;
    const loc = offsetToLineCol(raw, offset);
    return { offset, ...loc };
  }

  const loc = offsetToLineCol(raw, 0);
  return { offset: 0, ...loc };
}

function normalizeTypes(typeVal: unknown): string[] {
  if (typeof typeVal === "string" && typeVal.trim()) {
    return [typeVal.trim().replace(/^https?:\/\/schema\.org\//i, "")];
  }
  if (Array.isArray(typeVal)) {
    return typeVal
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .map((s) => s.trim().replace(/^https?:\/\/schema\.org\//i, ""));
  }
  return [];
}

function extractSameAsLinks(rawSameAs: unknown): string[] {
  if (typeof rawSameAs === "string" && rawSameAs.trim()) {
    return [rawSameAs.trim()];
  }
  if (Array.isArray(rawSameAs)) {
    return rawSameAs
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .map((s) => s.trim());
  }
  return [];
}

function isAuthorityUrl(urlStr: string): string | null {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    for (const domain of AUTHORITY_DOMAINS) {
      if (host === domain || host.endsWith("." + domain)) {
        return domain;
      }
    }
    return null;
  } catch {
    return null;
  }
}

function flattenEntities(node: unknown, acc: Record<string, unknown>[], visited = new Set<unknown>()): void {
  if (!node || typeof node !== "object" || visited.has(node)) return;
  visited.add(node);

  if (Array.isArray(node)) {
    for (const item of node) {
      flattenEntities(item, acc, visited);
    }
    return;
  }

  const obj = node as Record<string, unknown>;
  if (Array.isArray(obj["@graph"])) {
    flattenEntities(obj["@graph"], acc, visited);
  }

  const types = normalizeTypes(obj["@type"]);
  if (types.length > 0) {
    acc.push(obj);
  }
}

function hasNonEmptyField(obj: Record<string, unknown>, field: string): boolean {
  const val = obj[field];
  if (val === null || val === undefined) return false;
  if (typeof val === "string") return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === "object") return Object.keys(val as Record<string, unknown>).length > 0;
  return true;
}

export function auditJsonLdBlocks(rawBlocks: string[]): SchemaAuditResult {
  const entities: SchemaEntityAudit[] = [];
  const syntaxErrors: SchemaSyntaxError[] = [];
  const allTypesSet = new Set<string>();
  const authoritySet = new Set<string>();
  const warningsEn: string[] = [];
  const warningsZh: string[] = [];
  let totalSameAsCount = 0;

  rawBlocks.forEach((rawBlock, idx) => {
    const trimmed = rawBlock.trim();
    if (!trimmed) {
      syntaxErrors.push({
        blockIndex: idx + 1,
        message: "Empty <script type='application/ld+json'> block",
        line: 1,
        column: 1,
        offset: 0,
        snippet: "",
      });
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBlock);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const loc = locateJsonSyntaxError(rawBlock, msg);
      syntaxErrors.push({
        blockIndex: idx + 1,
        message: msg,
        ...loc,
      });
      return;
    }

    const rawEntities: Record<string, unknown>[] = [];
    flattenEntities(parsed, rawEntities);

    for (const rawEntity of rawEntities) {
      const types = normalizeTypes(rawEntity["@type"]);
      types.forEach((tp) => allTypesSet.add(tp));

      const sameAs = extractSameAsLinks(rawEntity.sameAs);
      totalSameAsCount += sameAs.length;
      const authoritySameAs: string[] = [];
      for (const link of sameAs) {
        const domain = isAuthorityUrl(link);
        if (domain) {
          authoritySameAs.push(link);
          authoritySet.add(domain);
        }
      }

      const requiredSet = new Set<string>();
      for (const tp of types) {
        const reqs = REQUIRED_FIELDS_BY_TYPE[tp];
        if (reqs) reqs.forEach((r) => requiredSet.add(r));
      }

      const missingFields: string[] = [];
      const presentFields: string[] = [];
      for (const key of Object.keys(rawEntity)) {
        if (!key.startsWith("@") && hasNonEmptyField(rawEntity, key)) {
          presentFields.push(key);
        }
      }
      for (const reqField of requiredSet) {
        if (!hasNonEmptyField(rawEntity, reqField)) {
          missingFields.push(reqField);
        }
      }

      const rawId = typeof rawEntity["@id"] === "string" ? rawEntity["@id"] : "";
      const rawName =
        typeof rawEntity.name === "string"
          ? rawEntity.name
          : typeof rawEntity.headline === "string"
            ? rawEntity.headline
            : types.join(", ");

      if (missingFields.length > 0) {
        warningsEn.push(`${types[0]} missing recommended properties: ${missingFields.join(", ")}`);
        warningsZh.push(`实体 ${types[0]} 缺少推荐属性：${missingFields.join(", ")}`);
      }

      if ((types.includes("Organization") || types.includes("Person")) && sameAs.length === 0) {
        warningsEn.push(`${types[0]} lacks "sameAs" authority entity links (Wikipedia/Wikidata/GitHub/LinkedIn) for AI Knowledge Graph disambiguation.`);
        warningsZh.push(`${types[0]} 缺少 "sameAs" 权威外部实体锚点（如 Wikipedia/Wikidata/GitHub/LinkedIn），不利于 AI 知识图谱对齐。`);
      }

      entities.push({
        id: rawId,
        types,
        name: rawName,
        sameAs,
        authoritySameAs,
        missingFields,
        presentFields,
        raw: rawEntity,
      });
    }
  });

  if (syntaxErrors.length > 0) {
    warningsEn.unshift(`${syntaxErrors.length} JSON-LD syntax error(s) detected — crawlers ignore malformed blocks.`);
    warningsZh.unshift(`检出 ${syntaxErrors.length} 处 JSON-LD 语法错误，搜索引擎与 AI 爬虫将直接丢弃损坏块。`);
  }

  return {
    blockCount: rawBlocks.length,
    entities,
    allTypes: Array.from(allTypesSet),
    syntaxErrors,
    totalSameAsCount,
    authorityDomains: Array.from(authoritySet),
    warningsEn,
    warningsZh,
  };
}
