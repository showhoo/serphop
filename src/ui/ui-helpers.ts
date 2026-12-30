/**
 * Shared UI actions & safe Blob download / Clipboard helpers (`src/ui/ui-helpers.ts`).
 * Requires ZERO `downloads` permission — uses clean `Blob` + `URL.createObjectURL` + `<a download>`.
 */
import { el } from "../shared/dom-safe.js";
import type { SsrFetchMode, UiLocale } from "../shared/types.js";

export interface UiActionContext {
  locale: UiLocale;
  showStatus: (msg: string) => void;
  highlightSelector: (selector: string, label: string) => Promise<void>;
  copyText: (text: string, label?: string) => Promise<void>;
  downloadFile: (content: string, filename: string, mimeType: string) => void;
  onSsrModeChange: (mode: SsrFetchMode) => Promise<void>;
  onRunBrokenLinkCheck: () => Promise<void>;
  onCancelBrokenLinkCheck: () => void;
  onReloadTabToTrace: () => Promise<void>;
}

export function triggerBlobDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const blobUrl = URL.createObjectURL(blob);
  const anchor = el("a", {
    href: blobUrl,
    download: filename,
    hidden: true,
  });
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => {
    URL.revokeObjectURL(blobUrl);
  }, 1500);
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback to temporary textarea selection
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export function buildSlugFilename(pageUrl: string, suffix: string, ext: string): string {
  let host = "page";
  try {
    host = new URL(pageUrl).hostname.replace(/[^a-zA-Z0-9.-]/g, "-").slice(0, 36) || "page";
  } catch {
    host = "page";
  }
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `serphop-${host}-${suffix}-${stamp}.${ext}`;
}

export function severityToPillClass(sev: "ok" | "info" | "warning" | "critical"): string {
  if (sev === "critical") return "pill pill-crit";
  if (sev === "warning") return "pill pill-warn";
  if (sev === "ok") return "pill pill-ok";
  return "pill pill-neutral";
}
