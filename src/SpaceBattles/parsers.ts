import { ContentRating, type MangaInfo, type TagSection } from "@paperback/types";
import * as cheerio from "cheerio";

import { getShowSpoilers } from "./forms";
import {
  DOMAIN,
  FALLBACK_COVER,
  type ParsedCategory,
  type ParsedThread,
  type ParsedThreadmark,
} from "./models";

// The parts of a parsed HTML node that the chapter converter reads
type MarkupNode = {
  nodeType: number;
  nodeValue?: string | null;
  tagName?: string;
  attribs?: Record<string, string>;
  childNodes?: ArrayLike<MarkupNode>;
};

// Paperback rejects IDs that are empty or have spaces or non-Latin letters
const toId = (text: string): string =>
  encodeURIComponent(text.toLowerCase().replace(/\s+/g, "-")).replace(/[^a-z0-9%.-]/gi, "") || "tag";

export function absoluteUrl(url: string): string {
  if (/^(https?:|mailto:)/i.test(url)) return url;
  if (url.startsWith("//")) return `https:${url}`;
  return `${DOMAIN}/${url.replace(/^\/+/, "")}`;
}

const cleanText = (text: string): string => text.replace(/\s+/g, " ").trim();

function imageUrl(image: { attr(name: string): string | undefined }): string {
  const candidates = [
    image.attr("data-src"),
    image.attr("data-url"),
    image.attr("srcset")?.trim().split(/\s+/)[0],
    image.attr("src"),
  ];
  const url = candidates.find((candidate) => candidate && !candidate.startsWith("data:"));
  return url ? absoluteUrl(url) : FALLBACK_COVER;
}

function parseNextPage($: cheerio.CheerioAPI): string | undefined {
  const href = $("a.pageNav-jump--next").first().attr("href");
  return href ? absoluteUrl(href) : undefined;
}

// Reads forum lists, the library, and search results. They use different layouts, but all of
// them link each title to its thread.
export function parseThreadList(body: string): {
  items: (ParsedThread & { isQuest: boolean })[];
  nextUrl?: string;
} {
  const $ = cheerio.load(body);
  const items = new Map<string, ParsedThread & { isQuest: boolean }>();

  for (const element of $('a[href*="/threads/"]').toArray()) {
    const link = $(element);
    const isResult = link.closest(".contentRow-title").length > 0;
    const id = (link.attr("href") ?? "").match(
      isResult
        ? /\/threads\/(?:[^/?#]*\.)?(\d+)\/?(?:(?:page-\d+)?(?:#?post-\d+)?)?$/
        : /\/threads\/(?:[^/?#]*\.)?(\d+)\/?$/,
    )?.[1];
    const title = cleanText(link.text());
    if (!id || !title || items.has(id)) continue;

    const row = link.closest(".structItem, .contentRow, .block-row");
    if (
      row.length === 0 ||
      link.find("time").length > 0 ||
      link.closest(".structItemContainer-group--sticky, .notice, .p-body-sidebar").length > 0
    ) {
      continue;
    }

    const stats: string[] = [];
    for (const pair of row.find("dl").toArray()) {
      const name = cleanText($("dt", pair).first().text()).replace(/:$/, "");
      const value = cleanText($("dd", pair).first().text());
      const stat = `${value} ${name.toLowerCase()}`;
      if (value && /^(words|threadmarks|watchers)$/i.test(name) && !stats.includes(stat)) {
        stats.push(stat);
      }
    }

    items.set(id, {
      mangaId: id,
      title,
      // Rows also hold award icons, so not every image is a cover
      imageUrl: imageUrl(row.find('[class*="icon"] img, [class*="cover"] img, .contentRow-figure img').first()),
      subtitle: stats.slice(0, 2).join(" · ") || undefined,
      author: row.attr("data-author"),
      isQuest: row.find('a[href*="/forums/quests."], a[href*="/forums/story-only."]').length > 0,
    });
  }

  return { items: [...items.values()], nextUrl: parseNextPage($) };
}

export function parseSearchToken(body: string): string {
  const $ = cheerio.load(body);
  const token = $('input[name="_xfToken"]').first().attr("value") || $("html").attr("data-csrf");
  if (!token) throw new Error("No search token found. SpaceBattles may require you to log in.");
  return token;
}

export function parseMangaDetails(body: string): MangaInfo {
  const $ = cheerio.load(body);

  const heading = $("h1.p-title-value").first();
  heading.find(".label, .label-append").remove();
  const primaryTitle = cleanText(heading.text());
  if (!primaryTitle) throw new Error("No title found on the thread page");

  const header = $(".threadmarkListingHeader").first();
  const info: Record<string, string> = {};
  for (const pair of header.find("dl").toArray()) {
    const name = cleanText($("dt", pair).first().text()).replace(/:$/, "");
    const value = cleanText($("dd", pair).first().text());
    if (name && value) info[name] = value;
  }
  const { Status: siteStatus, ...additionalInfo } = info;
  const words = cleanText($(".collapseTrigger--block").first().text()).match(/([\d.,]+[kmb]?) words/i);
  if (words?.[1]) additionalInfo["Words"] = words[1];

  const firstPost = $("article.message--post")
    .filter((_, post) => $(post).closest(".sticky-container").length === 0)
    .first();

  // Prefer the author's own description over the opening of the story
  const description = header.find(".message-body .bbWrapper").first();
  const summary = description.length > 0 ? description : firstPost.find(".message-body .bbWrapper").first();
  summary.find("script, style, noscript, button, iframe").remove();
  // Line breaks in the page source don't count, only <br> does
  summary.find("br").replaceWith("\uE000");
  let synopsis = summary
    .text()
    .replace(/\s+/g, " ")
    .replace(/ ?\uE000 ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (synopsis.length > 1500) synopsis = `${synopsis.slice(0, 1500).trimEnd()}…`;

  const author = cleanText(firstPost.find(".message-user .username").first().text());

  const tagGroups = new Map<string, TagSection>();
  for (const element of $(".p-description a.tagItem").toArray()) {
    const tag = $(element);
    const group =
      cleanText(tag.find("i[title]").first().attr("title") ?? "") ||
      cleanText(tag.find("title").first().text()) ||
      "Tags";
    tag.find("title").remove();
    const title = cleanText(tag.text());
    if (!title) continue;

    const id = toId(group);
    const section = tagGroups.get(id) ?? { id, title: group, tags: [] };
    section.tags.push({ id: toId(title), title });
    tagGroups.set(id, section);
  }
  const tags = [...tagGroups.values()].flatMap((group) => group.tags.map((tag) => tag.title));

  return {
    primaryTitle,
    secondaryTitles: [],
    contentType: "novel",
    thumbnailUrl: imageUrl(header.find(".threadmarkListingHeader-icon img").first()),
    author: author || undefined,
    extras: author
      ? [
          {
            type: "staff",
            id: "author",
            title: "Author",
            items: [
              {
                id: author,
                staff: {
                  title: author,
                  subtitle: "More by this author",
                  imageUrl: imageUrl(firstPost.find(".message-avatar img").first()),
                },
              },
            ],
          },
        ]
      : [],
    synopsis,
    status: siteStatus === "Complete" ? "Completed" : siteStatus,
    contentRating: tags.some((tag) => /\b(gore|sex|sexual|nsfw|lewd|smut)\b/i.test(tag))
      ? ContentRating.MATURE
      : ContentRating.EVERYONE,
    additionalInfo,
    tagGroups: [...tagGroups.values()],
  };
}

export function parseCategories(body: string): {
  categories: ParsedCategory[];
  firstPostId?: string;
} {
  const $ = cheerio.load(body);
  const categories = new Map<string, ParsedCategory>();

  for (const element of $(
    '.block-outer-recent-threadmarks a.menuTrigger[href*="threadmarks"]',
  ).toArray()) {
    const link = $(element);
    const href = link.attr("href") ?? "";
    const id = href.match(/threadmark_category=(\d+)/)?.[1] ?? "1";
    if (!categories.has(id)) {
      categories.set(id, { id, name: cleanText(link.text()), url: absoluteUrl(href) });
    }
  }

  const post = $("article.message--post")
    .filter((_, element) => $(element).closest(".sticky-container").length === 0)
    .first();

  return {
    categories: [...categories.values()],
    firstPostId: post.attr("data-content")?.match(/post-(\d+)/)?.[1],
  };
}

export function parseThreadmarks(body: string): { items: ParsedThreadmark[]; nextUrl?: string } {
  const $ = cheerio.load(body);
  const items: ParsedThreadmark[] = [];

  for (const element of $(".structItem--threadmark").toArray()) {
    const row = $(element);

    const moreUrl = row.find("[data-fetchurl]").first().attr("data-fetchurl");
    if (moreUrl) {
      items.push({ type: "more", url: absoluteUrl(moreUrl) });
      continue;
    }

    const link = row.find('a[data-tp-primary="on"]').first();
    const postId = (link.attr("href") ?? "").match(/(?:post-|\/posts\/)(\d+)/)?.[1];
    if (!postId) continue;
    link.find(".label").remove();

    const time = row.find("time").first();
    const seconds = Number(time.attr("data-timestamp") ?? time.attr("data-time"));
    const date = seconds ? new Date(seconds * 1000) : new Date(time.attr("datetime") ?? "");

    items.push({
      type: "post",
      postId,
      title: cleanText(link.text()),
      publishDate: Number.isNaN(date.getTime()) ? undefined : date,
    });
  }

  return { items, nextUrl: parseNextPage($) };
}

// Returns undefined when the page doesn't have the post, so that another page can be tried.
export function parseChapter(body: string, postId: string, title?: string): string | undefined {
  const $ = cheerio.load(body);
  const post = $(`article[data-content="post-${postId}"]`).first();
  post.find(".noticeContent").remove();
  const content = post.find(".message-body .bbWrapper").first();
  const root = content.toArray()[0];
  if (!root) return undefined;

  const text = childrenToXhtml(root as unknown as MarkupNode, getShowSpoilers());
  const heading = title ? `<h2>${escapeXml(title)}</h2>` : "";
  return `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${escapeXml(title ?? "")}</title></head><body>${heading}<div>${text}</div></body></html>`;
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

function escapeXml(text: string): string {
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

function childrenToXhtml(node: MarkupNode, showSpoilers: boolean): string {
  return Array.from(node.childNodes ?? [], (child) => nodeToXhtml(child, showSpoilers)).join("");
}

function nodeToXhtml(node: MarkupNode, showSpoilers: boolean): string {
  if (node.nodeType === 3) return escapeXml(node.nodeValue ?? "");
  if (node.nodeType !== 1 || !node.tagName) return "";

  const tag = node.tagName.toLowerCase();
  const attributes = node.attribs ?? {};
  const classes = (attributes["class"] ?? "").split(/\s+/);
  if (DROPPED_TAGS.has(tag)) return "";

  if (classes.includes("bbCodeSpoiler")) {
    const label = findByClass(node, "bbCodeSpoiler-button-title");
    const heading = escapeXml((label ? nodeText(label) : "").trim() || "Spoiler");
    if (!showSpoilers) return `<p><em>[${heading} hidden]</em></p>`;
    const content = findByClass(node, "bbCodeBlock-content") ?? node;
    return `<blockquote><div><strong>${heading}</strong></div>${childrenToXhtml(content, showSpoilers)}</blockquote>`;
  }

  if (classes.includes("bbCodeBlock--quote")) {
    const source = findByClass(node, "bbCodeBlock-title");
    const content =
      findByClass(node, "bbCodeBlock-expandContent") ??
      findByClass(node, "bbCodeBlock-content") ??
      node;
    const heading = source ? escapeXml(nodeText(source).replace(/[↑\s]+/g, " ").trim()) : "";
    return `<blockquote>${heading && `<div><strong>${heading}</strong></div>`}${childrenToXhtml(content, showSpoilers)}</blockquote>`;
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
    return `<img src="${escapeXml(absoluteUrl(src))}" alt="${alt}" />`;
  }

  if (tag === "br" || tag === "hr") return `<${tag} />`;

  const content = childrenToXhtml(node, showSpoilers);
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
