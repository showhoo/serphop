#!/usr/bin/env node
/**
 * Single-source dual-target MV3 extension builder & AMO 2026 compliance gate for SerpHop:
 *   - dist-firefox/   -> dist-extension/serphop-firefox-<ver>.xpi
 *   - source tree     -> dist-extension/serphop-firefox-<ver>-source.zip
 *   - dist-chromium/  -> dist-extension/serphop-chromium-<ver>.zip
 *
 * Zero native C++/Go binary dependencies: compiles readable unminified ES2022 JS via pure `tsc`,
 * stitches `content-probe.js` as a self-contained IIFE (validated via `vm.Script`),
 * and writes deterministic PKZIP/XPI archives via built-in `node:zlib`.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { generateAllIcons } from "./generate-icons.mjs";
import { collectFilesRecursive, writeZipArchive } from "./zip-util.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
const version = pkg.version;

const tscDist = path.join(rootDir, "dist");
const distFirefox = path.join(rootDir, "dist-firefox");
const distChromium = path.join(rootDir, "dist-chromium");
const distExtension = path.join(rootDir, "dist-extension");

function buildBaseManifest() {
  return {
    manifest_version: 3,
    name: "__MSG_extensionName__",
    short_name: "SerpHop",
    version,
    description: "__MSG_extensionDescription__",
    default_locale: "en",
    homepage_url: "https://isot.si/serphop/",
    icons: {
      "16": "icons/icon-16.png",
      "32": "icons/icon-32.png",
      "48": "icons/icon-48.png",
      "128": "icons/icon-128.png",
    },
    action: {
      default_title: "__MSG_extensionActionTitle__",
      default_popup: "popup.html",
      default_icon: {
        "16": "icons/icon-16.png",
        "32": "icons/icon-32.png",
        "48": "icons/icon-48.png",
      },
    },
    permissions: [
      "storage",
      "tabs",
      "scripting",
      "webRequest",
      "webNavigation",
    ],
    host_permissions: [
      "http://*/*",
      "https://*/*",
    ],
    content_scripts: [
      {
        matches: ["http://*/*", "https://*/*"],
        js: ["content-probe.js"],
        run_at: "document_start",
      },
    ],
    commands: {
      _execute_action: {
        suggested_key: {
          default: "Alt+Shift+S",
        },
        description: "Open SerpHop Technical SEO & Redirect Tracer",
      },
    },
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'self'",
    },
  };
}

export function createFirefoxManifest() {
  const base = buildBaseManifest();
  return {
    ...base,
    browser_specific_settings: {
      gecko: {
        id: "serphop@isot.si",
        strict_min_version: "140.0",
        data_collection_permissions: {
          required: ["none"],
        },
      },
      gecko_android: {
        strict_min_version: "142.0",
      },
    },
    sidebar_action: {
      default_title: "SerpHop",
      default_panel: "panel.html",
      default_icon: {
        "16": "icons/icon-16.png",
        "32": "icons/icon-32.png",
      },
      open_at_install: false,
    },
    background: {
      scripts: ["background.js"],
      type: "module",
    },
  };
}

export function createChromiumManifest() {
  const base = buildBaseManifest();
  return {
    ...base,
    minimum_chrome_version: "116",
    permissions: [...base.permissions, "sidePanel"],
    side_panel: {
      default_path: "panel.html",
    },
    background: {
      service_worker: "background.js",
      type: "module",
    },
  };
}

function copyJsModulesRecursive(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyJsModulesRecursive(srcPath, dstPath);
    } else if (entry.name.endsWith(".js")) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function copyDirRecursive(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, dstPath);
    } else {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

/**
 * Stitches `dist/content/content-probe.js` and its relative imports into a clean,
 * unminified, human-readable self-contained IIFE script (zero `import`/`export`, zero chunks).
 */
function buildSelfContainedContentProbeIife(entryJsPath) {
  const visited = new Set();
  const orderedChunks = [];

  function visitModule(absPath) {
    const real = path.resolve(absPath);
    if (visited.has(real)) return;
    visited.add(real);

    const raw = fs.readFileSync(real, "utf8");
    const importRe = /^\s*import\s+[\s\S]*?\s+from\s+["']([^"']+)["'];?\s*$/gm;
    let m;
    while ((m = importRe.exec(raw)) !== null) {
      const spec = m[1];
      if (spec.startsWith(".")) {
        visitModule(path.resolve(path.dirname(real), spec));
      }
    }

    const stripped = raw
      .replace(/^\s*import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
      .replace(/^\s*export\s+(?=(?:async\s+)?(?:function|const|let|var|class)\b)/gm, "")
      .replace(/^\s*export\s*\{[^}]*\};?\s*$/gm, "")
      .trim();

    const relLabel = path.relative(tscDist, real).split(path.sep).join("/");
    orderedChunks.push(`  // --- Module: ${relLabel} ---\n` + stripped.split("\n").map((l) => (l ? `  ${l}` : "")).join("\n"));
  }

  visitModule(entryJsPath);

  const iife =
    `// SerpHop Self-Contained Content Probe (Unminified for AMO Review)\n` +
    `(() => {\n  "use strict";\n\n` +
    orderedChunks.join("\n\n") +
    `\n})();\n`;

  // Syntactically verify generated classic script using Node's built-in parser
  new vm.Script(iife, { filename: "content-probe.js" });
  return iife;
}

export function readPngDimensions(pngPath) {
  const buf = fs.readFileSync(pngPath);
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < sig.length; i++) {
    if (buf[i] !== sig[i]) {
      throw new Error(`Invalid PNG signature in ${pngPath}`);
    }
  }
  const chunkType = buf.subarray(12, 16).toString("ascii");
  if (chunkType !== "IHDR") {
    throw new Error(`Missing IHDR chunk in ${pngPath}`);
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

export function runStaticComplianceChecks(targetDirs) {
  const errors = [];

  // 1. Validate _locales extensionName <= 45 characters
  for (const locale of ["en", "zh_CN"]) {
    const msgPath = path.join(rootDir, "public", "_locales", locale, "messages.json");
    if (!fs.existsSync(msgPath)) {
      errors.push(`Missing locale file: public/_locales/${locale}/messages.json`);
      continue;
    }
    const messages = JSON.parse(fs.readFileSync(msgPath, "utf8"));
    const extName = messages?.extensionName?.message;
    if (!extName || typeof extName !== "string") {
      errors.push(`Missing extensionName.message in ${locale}`);
    } else if (extName.length > 45) {
      errors.push(`AMO store name limit exceeded in ${locale}: "${extName}" (${extName.length} > 45 chars)`);
    }
  }

  // 2. Forbidden code patterns across source and compiled output
  const forbiddenCodeRules = [
    { re: /\beval\s*\(/, label: "eval()" },
    { re: /\bnew\s+Function\s*\(/, label: "new Function()" },
    { re: /\bset(?:Timeout|Interval)\s*\(\s*["'`]/, label: "string setTimeout/setInterval" },
    { re: /\.innerHTML\s*=/, label: ".innerHTML =" },
    { re: /\.outerHTML\s*=/, label: ".outerHTML =" },
    { re: /\binsertAdjacentHTML\s*\(/, label: "insertAdjacentHTML()" },
    { re: /\bdocument\.write(?:ln)?\s*\(/, label: "document.write()" },
  ];

  const scanDirs = [path.join(rootDir, "src"), path.join(rootDir, "public"), ...targetDirs];
  for (const dir of scanDirs) {
    if (!fs.existsSync(dir)) continue;
    const files = collectFilesRecursive(dir);
    for (const file of files) {
      const ext = path.extname(file.fullPath).toLowerCase();
      if (ext === ".ts" || ext === ".js") {
        const content = fs.readFileSync(file.fullPath, "utf8");
        for (const rule of forbiddenCodeRules) {
          if (rule.re.test(content)) {
            errors.push(`Forbidden pattern ${rule.label} in ${path.relative(rootDir, file.fullPath)}`);
          }
        }
      } else if (ext === ".html") {
        const html = fs.readFileSync(file.fullPath, "utf8");
        if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) {
          errors.push(`Inline <script> detected in ${path.relative(rootDir, file.fullPath)}`);
        }
        if (/\son[a-z]+\s*=/i.test(html)) {
          errors.push(`Inline HTML event handler detected in ${path.relative(rootDir, file.fullPath)}`);
        }
        if (/<(?!a\b)[a-z0-9-]+\b[^>]*\b(?:src|href)\s*=\s*["']https?:\/\//i.test(html)) {
          errors.push(`External CDN/remote resource URL in ${path.relative(rootDir, file.fullPath)}`);
        }
        const extAnchorTags = html.match(/<a\b[^>]*\bhref\s*=\s*["']https?:\/\/[^"']+["'][^>]*>/gi) || [];
        for (const tag of extAnchorTags) {
          const hrefMatch = tag.match(/\bhref\s*=\s*["'](https?:\/\/[^"']+)["']/i);
          const hrefVal = hrefMatch ? hrefMatch[1] : "";
          if (!/^https:\/\/isot\.si\/(?:zh\/)?serphop\/(?:privacy\/)?$/.test(hrefVal)) {
            errors.push(`Unexpected external anchor URL "${hrefVal}" in ${path.relative(rootDir, file.fullPath)}`);
          }
          if (!/\btarget\s*=\s*["']_blank["']/i.test(tag) || !/\brel\s*=\s*["']noopener noreferrer["']/i.test(tag)) {
            errors.push(`External anchor must enforce target="_blank" rel="noopener noreferrer" in ${path.relative(rootDir, file.fullPath)}`);
          }
        }
      } else if (ext === ".css") {
        const css = fs.readFileSync(file.fullPath, "utf8");
        if (/@import\s+["']https?:\/\/|url\(\s*["']?https?:\/\//i.test(css)) {
          errors.push(`External CDN font/stylesheet in ${path.relative(rootDir, file.fullPath)}`);
        }
      }
    }
  }

  // 3. Target-specific manifest & icon checks
  const forbiddenPerms = new Set(["downloads", "cookies", "history", "webRequestBlocking"]);

  for (const targetDir of targetDirs) {
    const label = path.basename(targetDir);
    const manifestPath = path.join(targetDir, "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

    if (manifest.manifest_version !== 3) {
      errors.push(`${label}: manifest_version must be 3`);
    }
    for (const perm of manifest.permissions || []) {
      if (forbiddenPerms.has(perm)) {
        errors.push(`${label}: forbidden excessive permission "${perm}"`);
      }
    }

    for (const [sizeStr, iconRel] of Object.entries(manifest.icons || {})) {
      const expected = Number(sizeStr);
      const iconPath = path.join(targetDir, String(iconRel));
      if (!fs.existsSync(iconPath)) {
        errors.push(`${label}: missing icon ${iconRel}`);
      } else {
        const dims = readPngDimensions(iconPath);
        if (dims.width !== expected || dims.height !== expected) {
          errors.push(`${label}: icon ${iconRel} is ${dims.width}x${dims.height}, expected ${expected}x${expected}`);
        }
      }
    }

    // Verify self-contained content-probe.js has zero import/export or dynamic import()
    const probeJs = fs.readFileSync(path.join(targetDir, "content-probe.js"), "utf8");
    if (/\bimport\s*\(/.test(probeJs) || /^\s*(?:import|export)\s/m.test(probeJs)) {
      errors.push(`${label}: content-probe.js must be self-contained with zero module imports/exports`);
    }

    if (label === "dist-firefox") {
      const gecko = manifest.browser_specific_settings?.gecko;
      if (gecko?.id !== "serphop@isot.si") errors.push("Firefox: gecko.id must be serphop@isot.si");
      if (gecko?.strict_min_version !== "140.0") errors.push("Firefox: gecko.strict_min_version must be 140.0");
      if (JSON.stringify(gecko?.data_collection_permissions?.required) !== JSON.stringify(["none"])) {
        errors.push('Firefox: gecko.data_collection_permissions.required must be ["none"]');
      }
      if (manifest.browser_specific_settings?.gecko_android?.strict_min_version !== "142.0") {
        errors.push("Firefox: gecko_android.strict_min_version must be 142.0");
      }
      if (!Array.isArray(manifest.background?.scripts) || manifest.background?.service_worker) {
        errors.push("Firefox: background must use scripts array (Event Page)");
      }
      if (!manifest.sidebar_action?.default_panel) {
        errors.push("Firefox: sidebar_action.default_panel is required");
      }
    } else if (label === "dist-chromium") {
      if (manifest.browser_specific_settings) {
        errors.push("Chromium: browser_specific_settings must be stripped");
      }
      if (manifest.sidebar_action) {
        errors.push("Chromium: sidebar_action must be stripped");
      }
      if (manifest.minimum_chrome_version !== "116") {
        errors.push("Chromium: minimum_chrome_version must be 116");
      }
      if (manifest.background?.service_worker !== "background.js") {
        errors.push("Chromium: background.service_worker must be background.js");
      }
      if (!manifest.permissions?.includes("sidePanel") || manifest.side_panel?.default_path !== "panel.html") {
        errors.push("Chromium: sidePanel permission and side_panel.default_path are required");
      }
      const crPopupHtml = fs.readFileSync(path.join(targetDir, "popup.html"), "utf8");
      const crPanelHtml = fs.readFileSync(path.join(targetDir, "panel.html"), "utf8");
      if (!crPopupHtml.includes(">Side Panel</button>") || crPopupHtml.includes(">Sidebar</button>")) {
        errors.push("Chromium: popup.html must label the panel button as Side Panel");
      }
      if (!crPanelHtml.includes("<title>SerpHop Side Panel") || crPanelHtml.includes("<title>SerpHop Sidebar")) {
        errors.push("Chromium: panel.html <title> must use SerpHop Side Panel");
      }
    }
  }

  return errors;
}

function adaptHtmlForTarget(html, flavor) {
  if (flavor !== "chromium") return html;
  return html
    .replace("<title>SerpHop Sidebar —", "<title>SerpHop Side Panel —")
    .replace('title="Open in persistent Sidebar">Sidebar</button>', 'title="Open in persistent Side Panel">Side Panel</button>')
    .replace('id="btn-pin-sidebar" class="btn btn-ghost" hidden>Sidebar</button>', 'id="btn-pin-sidebar" class="btn btn-ghost" hidden>Side Panel</button>');
}

function populateTargetDir(outDir, manifestObj, contentProbeIife, flavor) {
  copyDirRecursive(path.join(rootDir, "public"), outDir);
  const popupHtml = adaptHtmlForTarget(
    fs.readFileSync(path.join(rootDir, "src", "ui", "popup.html"), "utf8"),
    flavor
  );
  const panelHtml = adaptHtmlForTarget(
    fs.readFileSync(path.join(rootDir, "src", "ui", "panel.html"), "utf8"),
    flavor
  );
  fs.writeFileSync(path.join(outDir, "popup.html"), popupHtml, "utf8");
  fs.writeFileSync(path.join(outDir, "panel.html"), panelHtml, "utf8");
  fs.copyFileSync(path.join(rootDir, "src", "ui", "styles.css"), path.join(outDir, "styles.css"));

  // Copy unminified ES modules for background & UI
  for (const modFolder of ["shared", "analyzers", "background", "ui"]) {
    copyJsModulesRecursive(path.join(tscDist, modFolder), path.join(outDir, modFolder));
  }

  // Root entry shims referenced by manifest.json & popup.html / panel.html
  fs.writeFileSync(path.join(outDir, "background.js"), `import "./background/index.js";\n`, "utf8");
  fs.writeFileSync(path.join(outDir, "app.js"), `import "./ui/app.js";\n`, "utf8");
  fs.writeFileSync(path.join(outDir, "content-probe.js"), contentProbeIife, "utf8");
  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifestObj, null, 2) + "\n", "utf8");
}

export async function buildAllExtensions() {
  generateAllIcons();

  // Compile TypeScript to clean unminified ES2022 modules via local `typescript`
  const tscBin = path.join(rootDir, "node_modules", "typescript", "bin", "tsc");
  execFileSync(process.execPath, [tscBin, "-p", path.join(rootDir, "tsconfig.json")], {
    cwd: rootDir,
    stdio: "inherit",
  });

  const contentProbeIife = buildSelfContainedContentProbeIife(
    path.join(tscDist, "content", "content-probe.js")
  );

  for (const dir of [distFirefox, distChromium]) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
  }

  populateTargetDir(distFirefox, createFirefoxManifest(), contentProbeIife, "firefox");
  populateTargetDir(distChromium, createChromiumManifest(), contentProbeIife, "chromium");

  const errors = runStaticComplianceChecks([distFirefox, distChromium]);
  if (errors.length > 0) {
    console.error("AMO & CWS Static Compliance Gate FAILED:\n - " + errors.join("\n - "));
    process.exit(1);
  }

  fs.mkdirSync(distExtension, { recursive: true });
  const xpiPath = path.join(distExtension, `serphop-firefox-${version}.xpi`);
  const chromiumZipPath = path.join(distExtension, `serphop-chromium-${version}.zip`);
  const sourceZipPath = path.join(distExtension, `serphop-firefox-${version}-source.zip`);

  const xpiSize = writeZipArchive(xpiPath, collectFilesRecursive(distFirefox));
  const chromiumSize = writeZipArchive(chromiumZipPath, collectFilesRecursive(distChromium));

  const excludedTopDirs = new Set([
    "node_modules",
    ".git",
    "dist",
    "dist-tests",
    "dist-firefox",
    "dist-chromium",
    "dist-extension",
  ]);
  const sourceEntries = collectFilesRecursive(rootDir, (relPath) => {
    const top = relPath.split("/")[0];
    if (excludedTopDirs.has(top)) return false;
    if (relPath.endsWith(".tsbuildinfo") || relPath.endsWith(".DS_Store") || relPath.endsWith("Thumbs.db")) {
      return false;
    }
    return true;
  });
  const sourceSize = writeZipArchive(sourceZipPath, sourceEntries);

  console.log(
    `AMO 2026 & Chrome MV3 Gate PASSED (id=serphop@isot.si, ff>=140.0, cr>=116, unminified=OK, zero-eval/zero-innerHTML=OK)`
  );
  console.log(`  Firefox XPI:  ${xpiPath} (${xpiSize} bytes)`);
  console.log(`  Source ZIP:   ${sourceZipPath} (${sourceSize} bytes)`);
  console.log(`  Chromium ZIP: ${chromiumZipPath} (${chromiumSize} bytes)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildAllExtensions();
}
