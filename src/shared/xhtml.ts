import { absoluteUrl } from "./site";

// The parts of a parsed HTML node that are read here
type MarkupNode = {
  nodeType: number;
  nodeValue?: string | null;
  tagName?: string;
  attribs?: Record<string, string>;
  childNodes?: ArrayLike<MarkupNode>;
};

export interface XhtmlOptions {
  showSpoilers: boolean;
  /** For sites that store images under other addresses than they are loaded from */
  imageUrls?: (url: string) => string[];
}

export function nodeToXhtml(node: unknown, options: XhtmlOptions): string {
  return childrenToXhtml(node as MarkupNode, options);
}

export function toDocument(content: string, title?: string): string {
  const heading = title ? `<h2>${escapeXml(title)}</h2>` : "";
  return `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${escapeXml(title ?? "")}</title></head><body>${heading}<div>${content}</div></body></html>`;
}

// Paperback's reader only accepts strict XHTML, while posts are loose HTML full of forum controls.
// Rebuilding the markup from a list of known tags handles both.
const KEPT_TAGS = new Set(
  "a abbr b blockquote br code dd del div dl dt em h1 h2 h3 h4 h5 h6 hr i img ins li ol p pre s small span strike strong sub sup table tbody td tfoot th thead tr u ul".split(
    " ",
  ),
);
const DROPPED_TAGS = new Set(
  "button form input link meta noscript script select style svg textarea title".split(" "),
);
const KEPT_STYLES = /^(text-align|text-decoration|font-style|font-weight|margin-left|padding-left)$/i;

export function escapeXml(text: string): string {
  return (
    text
      // Characters that XML doesn't allow at all
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
  );
}

function nodeText(node: MarkupNode): string {
  if (node.nodeType === 3) return node.nodeValue ?? "";
  return Array.from(node.childNodes ?? [], nodeText).join("");
}

function findByClass(node: MarkupNode, name: string): MarkupNode | undefined {
  for (const child of Array.from(node.childNodes ?? [])) {
    if (child.attribs?.["class"]?.split(/\s+/).includes(name)) return child;
    const match = findByClass(child, name);
    if (match) return match;
  }
  return undefined;
}

function childrenToXhtml(node: MarkupNode, options: XhtmlOptions): string {
  return Array.from(node.childNodes ?? [], (child) => convert(child, options)).join("");
}

function convert(node: MarkupNode, options: XhtmlOptions): string {
  if (node.nodeType === 3) return escapeXml(node.nodeValue ?? "");
  if (node.nodeType !== 1 || !node.tagName) return "";

  const tag = node.tagName.toLowerCase();
  const attributes = node.attribs ?? {};
  const classes = (attributes["class"] ?? "").split(/\s+/);
  if (DROPPED_TAGS.has(tag)) return "";

  if (classes.includes("bbCodeSpoiler")) {
    const label = findByClass(node, "bbCodeSpoiler-button-title");
    const heading = escapeXml((label ? nodeText(label) : "").trim() || "Spoiler");
    if (!options.showSpoilers) return `<p><em>[${heading} hidden]</em></p>`;
    const content = findByClass(node, "bbCodeBlock-content") ?? node;
    return `<blockquote><div><strong>${heading}</strong></div>${childrenToXhtml(content, options)}</blockquote>`;
  }

  // Royal Road
  if (classes.includes("spoiler") || classes.includes("spoiler-new")) {
    const heading = escapeXml((attributes["data-caption"] ?? "").trim() || "Spoiler");
    if (!options.showSpoilers) return `<p><em>[${heading} hidden]</em></p>`;
    const content = findByClass(node, "spoiler-inner") ?? node;
    return `<blockquote><div><strong>${heading}</strong></div>${childrenToXhtml(content, options)}</blockquote>`;
  }

  // Fiction.live
  if (classes.includes("tydai-spoiler") || tag === "spoiler") {
    if (!options.showSpoilers) return "<em>[Spoiler hidden]</em>";
    return `<strong>[Spoiler:</strong> ${childrenToXhtml(node, options)}<strong>]</strong>`;
  }

  if (classes.includes("bbCodeBlock--quote")) {
    const source = findByClass(node, "bbCodeBlock-title");
    const content =
      findByClass(node, "bbCodeBlock-expandContent") ??
      findByClass(node, "bbCodeBlock-content") ??
      node;
    const heading = source ? escapeXml(nodeText(source).replace(/[↑\s]+/g, " ").trim()) : "";
    return `<blockquote>${heading && `<div><strong>${heading}</strong></div>`}${childrenToXhtml(content, options)}</blockquote>`;
  }

  // Cloudflare hides anything that looks like an email address, which stories do use
  if (attributes["data-cfemail"]) return escapeXml(decodeEmail(attributes["data-cfemail"]));

  if (tag === "iframe") {
    const src = attributes["src"] || attributes["data-s9e-mediaembed-src"];
    return src ? `<a href="${escapeXml(absoluteUrl(src))}">[Embedded media]</a>` : "";
  }

  if (tag === "img") {
    const src = [attributes["data-src"], attributes["data-url"], attributes["src"]].find(
      (url) => url && !url.startsWith("data:"),
    );
    const alt = escapeXml(attributes["alt"] ?? "");
    // Emoji are drawn from a sprite sheet that isn't available in the reader
    if (!src || classes.includes("smilie--sprite")) return alt;
    return (options.imageUrls?.(src) ?? [src])
      .map((url) => `<img src="${escapeXml(absoluteUrl(url))}" alt="${alt}" />`)
      .join("");
  }

  if (tag === "br" || tag === "hr") return `<${tag} />`;

  const content = childrenToXhtml(node, options);
  if (!KEPT_TAGS.has(tag)) return content;

  let kept = "";
  // Colors and fonts are left out, because they become unreadable in some reader themes
  const style = (attributes["style"] ?? "")
    .split(";")
    .map((rule) => rule.trim())
    .filter((rule) => KEPT_STYLES.test(rule.split(":")[0]?.trim() ?? ""))
    .join("; ");
  if (style) kept += ` style="${escapeXml(style)}"`;
  if (tag === "a" && attributes["href"] && !/^(javascript|data):/i.test(attributes["href"].trim())) {
    kept += ` href="${escapeXml(absoluteUrl(attributes["href"]))}"`;
  }
  for (const name of ["colspan", "rowspan"]) {
    if (/^\d+$/.test(attributes[name] ?? "")) kept += ` ${name}="${attributes[name]}"`;
  }

  return `<${tag}${kept}>${content}</${tag}>`;
}

function decodeEmail(encoded: string): string {
  const key = parseInt(encoded.slice(0, 2), 16);
  let email = "";
  for (let i = 2; i < encoded.length; i += 2) {
    email += String.fromCharCode(parseInt(encoded.slice(i, i + 2), 16) ^ key);
  }
  return email;
}
