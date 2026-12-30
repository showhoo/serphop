/**
 * AMO 2026 Zero-XSS Safe DOM Builder (`el` + `replaceChildren`).
 * All UI rendering MUST pass through these primitives — zero innerHTML, outerHTML,
 * insertAdjacentHTML, document.write, or inline event attributes.
 */

export type SafeStyleProps = Partial<{
  width: string;
  maxWidth: string;
  minWidth: string;
  color: string;
  backgroundColor: string;
  borderColor: string;
  paddingInlineStart: string;
}>;

export interface ElOptions {
  id?: string;
  className?: string;
  title?: string;
  role?: string;
  type?: "button" | "submit" | "reset" | "checkbox" | "radio" | "text" | "search";
  href?: string;
  src?: string;
  alt?: string;
  download?: string;
  target?: "_blank" | "_self";
  rel?: string;
  referrerPolicy?: ReferrerPolicy;
  placeholder?: string;
  value?: string;
  name?: string;
  tabIndex?: number;
  hidden?: boolean | "until-found";
  disabled?: boolean;
  checked?: boolean;
  open?: boolean;
  dataset?: Record<string, string | number | undefined>;
  style?: SafeStyleProps;
  attrs?: Record<string, string | number | boolean | undefined>;
  onClick?: (ev: MouseEvent) => void;
  onInput?: (ev: Event) => void;
  onChange?: (ev: Event) => void;
  onKeyDown?: (ev: KeyboardEvent) => void;
  onToggle?: (ev: Event) => void;
}

export type ElChild = Node | string | number | null | undefined | false;

/**
 * Validates untrusted URLs before assigning to href. Only http:, https:, blob:, or #hash are allowed.
 */
export function sanitizeLinkHref(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("#")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "blob:") {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Validates image preview URLs (e.g. og:image / twitter:image) so javascript: or non-http schemes are rejected.
 */
export function sanitizeImageSrc(rawUrl: string | null | undefined, baseUrl?: string): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("data:image/svg+xml;")) {
    return trimmed;
  }
  try {
    const parsed = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Generates an inert, zero-script SVG placeholder data URI when og:image is missing or fails to load.
 */
export function createSocialFallbackSvgDataUri(label = "No Preview Image"): string {
  const safeLabel = label.replace(/[<>&"']/g, "").slice(0, 48);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="314" viewBox="0 0 600 314">` +
    `<rect width="600" height="314" fill="#1e293b"/>` +
    `<path d="M260 132h80v50h-80z" fill="none" stroke="#64748b" stroke-width="2"/>` +
    `<circle cx="280" cy="148" r="6" fill="#64748b"/>` +
    `<path d="M264 178l24-18 18 12 16-14 14 20" fill="none" stroke="#64748b" stroke-width="2"/>` +
    `<text x="300" y="212" text-anchor="middle" fill="#94a3b8" font-family="system-ui,sans-serif" font-size="14">${safeLabel}</text>` +
    `</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * Declarative safe element constructor using document.createElement + createTextNode.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: ElOptions = {},
  children: ElChild[] = [],
  doc: Document = document
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);

  if (options.id) node.id = options.id;
  if (options.className) node.className = options.className;
  if (options.title !== undefined) node.title = options.title;
  if (options.role) node.setAttribute("role", options.role);

  if (options.type && "type" in node) {
    (node as HTMLButtonElement | HTMLInputElement).type = options.type;
  }

  if (options.href !== undefined && node instanceof HTMLAnchorElement) {
    const safeHref = sanitizeLinkHref(options.href);
    if (safeHref) {
      node.href = safeHref;
    }
  }

  if (options.src !== undefined && node instanceof HTMLImageElement) {
    const safeSrc = sanitizeImageSrc(options.src);
    if (safeSrc) {
      node.src = safeSrc;
    }
  }

  if (options.alt !== undefined && node instanceof HTMLImageElement) {
    node.alt = options.alt;
  }

  if (options.download !== undefined && node instanceof HTMLAnchorElement) {
    node.download = options.download;
  }

  if (options.target && node instanceof HTMLAnchorElement) {
    node.target = options.target;
  }

  if (options.rel && node instanceof HTMLAnchorElement) {
    node.rel = options.rel;
  }

  if (options.referrerPolicy && node instanceof HTMLImageElement) {
    node.referrerPolicy = options.referrerPolicy;
  }

  if (options.placeholder !== undefined && "placeholder" in node) {
    (node as HTMLInputElement).placeholder = options.placeholder;
  }

  if (options.value !== undefined && "value" in node) {
    (node as HTMLInputElement | HTMLSelectElement | HTMLOptionElement).value = options.value;
  }

  if (options.name !== undefined && "name" in node) {
    (node as HTMLInputElement).name = options.name;
  }

  if (options.tabIndex !== undefined) {
    node.tabIndex = options.tabIndex;
  }

  if (options.hidden !== undefined) {
    if (options.hidden === "until-found") {
      node.setAttribute("hidden", "until-found");
    } else if (options.hidden === true) {
      node.hidden = true;
    } else {
      node.hidden = false;
    }
  }

  if (options.disabled !== undefined && "disabled" in node) {
    (node as HTMLButtonElement | HTMLInputElement).disabled = options.disabled;
  }

  if (options.checked !== undefined && node instanceof HTMLInputElement) {
    node.checked = options.checked;
  }

  if (options.open !== undefined && (node instanceof HTMLDetailsElement || node instanceof HTMLDialogElement)) {
    node.open = options.open;
  }

  if (options.dataset) {
    for (const [key, val] of Object.entries(options.dataset)) {
      if (val !== undefined) {
        node.dataset[key] = String(val);
      }
    }
  }

  if (options.style) {
    for (const [prop, val] of Object.entries(options.style)) {
      if (val !== undefined) {
        (node.style as unknown as Record<string, string>)[prop] = val;
      }
    }
  }

  if (options.attrs) {
    for (const [attrName, attrVal] of Object.entries(options.attrs)) {
      if (attrVal === undefined || attrVal === false) continue;
      // Strictly forbid any inline event handler attributes (e.g. onclick, onerror, onload)
      if (/^on/i.test(attrName)) {
        throw new Error(`Security violation: inline event attribute "${attrName}" is prohibited`);
      }
      if (attrVal === true) {
        node.setAttribute(attrName, "");
      } else {
        node.setAttribute(attrName, String(attrVal));
      }
    }
  }

  if (options.onClick) node.addEventListener("click", options.onClick as EventListener);
  if (options.onInput) node.addEventListener("input", options.onInput);
  if (options.onChange) node.addEventListener("change", options.onChange);
  if (options.onKeyDown) node.addEventListener("keydown", options.onKeyDown as EventListener);
  if (options.onToggle) node.addEventListener("toggle", options.onToggle);

  appendSafeChildren(node, children, doc);
  return node;
}

export function appendSafeChildren(parent: Node, children: ElChild[], doc: Document = document): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === "string" || typeof child === "number") {
      parent.appendChild(doc.createTextNode(String(child)));
    } else {
      parent.appendChild(child);
    }
  }
}

export function mountSafeChildren(container: Element, ...children: ElChild[]): void {
  const doc = container.ownerDocument ?? document;
  const nodes: Node[] = [];
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === "string" || typeof child === "number") {
      nodes.push(doc.createTextNode(String(child)));
    } else {
      nodes.push(child);
    }
  }
  container.replaceChildren(...nodes);
}
