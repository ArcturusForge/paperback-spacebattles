import { ContentRating, type MangaInfo, type TagSection } from "@paperback/types";
import * as cheerio from "cheerio";

import { absoluteUrl, cleanText, fallbackCover, getSite, encodeId, toId } from "../site";
import { nodeToXhtml, toDocument } from "../xhtml";
import { markCover } from "./covers";
import { getShowSpoilers } from "./forms";
import type { ListKind, ParsedCategory, ParsedThread, ParsedThreadmark } from "./models";

function imageUrl(image: { attr(name: string): string | undefined }): string {
  const candidates = [
    image.attr("data-src"),
    image.attr("data-url"),
    image.attr("srcset")?.trim().split(/\s+/)[0],
    image.attr("src"),
  ];
  const url = candidates.find((candidate) => candidate && !candidate.startsWith("data:"));
  return url ? absoluteUrl(url) : fallbackCover();
}

const STATUS_NAMES: Record<string, string> = { Complete: "Completed", Incomplete: "Ongoing" };

function parseNextPage($: cheerio.CheerioAPI): string | undefined {
  const href = $("a.pageNav-jump--next").first().attr("href");
  return href ? absoluteUrl(href) : undefined;
}

// Reads forum lists, the library, and search results. They use different layouts, but all of
// them link each title to its thread.
export function parseThreadList(
  body: string,
  kind: ListKind,
): {
  items: ParsedThread[];
  nextUrl?: string;
} {
  const $ = cheerio.load(body);

  // A row can link to its story several times, such as with page numbers or a count, so the longest
  // text is used. Members get links to the first unread post.
  const links = new Map<string, { title: string; score: number; row: ReturnType<typeof $> }>();
  for (const element of $('a[href*="/threads/"]').toArray()) {
    const link = $(element);
    const isResult = link.closest(".contentRow-title").length > 0;
    const id = (link.attr("href") ?? "").match(
      isResult
        ? /\/threads\/(?:[^/?#]*\.)?(\d+)\/?(?:unread|(?:page-\d+)?(?:#?post-\d+)?)?(?:\?[^#]*)?$/
        : /\/threads\/(?:[^/?#]*\.)?(\d+)\/?(?:unread)?(?:\?[^#]*)?$/,
    )?.[1];
    const title = cleanText(link.text());
    if (!id || !title) continue;

    const row = link.closest(".structItem, .contentRow, .block-row");
    if (
      row.length === 0 ||
      link.find("time").length > 0 ||
      link.closest(".structItemContainer-group--sticky, .notice, .p-body-sidebar").length > 0
    ) {
      continue;
    }

    const isTitle =
      link.attr("data-tp-primary") === "on" || link.attr("data-preview-url") !== undefined;
    const score = title.length + (isTitle ? 1000 : 0);
    if (score > (links.get(id)?.score ?? 0)) {
      links.set(id, { title, score, row });
    }
  }

  const items: ParsedThread[] = [];
  for (const [id, { title, row }] of links) {
    const stats: string[] = [];
    for (const pair of row.find("dl").toArray()) {
      const name = cleanText($("dt", pair).first().text()).replace(/:$/, "");
      const value = cleanText($("dd", pair).first().text());
      const stat = `${value} ${name.toLowerCase()}`;
      if (value && /^(words|threadmarks|watchers)$/i.test(name) && !stats.includes(stat)) {
        stats.push(stat);
      }
    }

    // Paperback blurs the covers of stories without a rating
    const labels = cleanText(row.find(".label").text());
    const forum = row.find('a[href*="/forums/"]').first().attr("href");
    const isNsfw =
      kind === "nsfw" || (kind === "mixed" && (!forum || forum.includes("/forums/nsfw-")));

    items.push({
      mangaId: id,
      title,
      // Rows also hold award icons, so not every image is a cover
      imageUrl: markCover(
        id,
        imageUrl(
          row.find('[class*="icon"] img, [class*="cover"] img, .contentRow-figure img').first(),
        ),
      ),
      subtitle: stats.slice(0, 2).join(" · ") || undefined,
      author: row.attr("data-author"),
      contentRating: isNsfw ? ContentRating.ADULT : parseRating(labels, []),
    });
  }

  return { items, nextUrl: parseNextPage($) };
}

function parseRating(labels: string, tags: string[]): ContentRating {
  if (/\bnsfw\b/i.test(labels)) return ContentRating.ADULT;
  if (
    /\bmature\b/i.test(labels) ||
    tags.some((tag) => /\b(gore|sex|sexual|nsfw|lewd|smut)\b/i.test(tag))
  ) {
    return ContentRating.MATURE;
  }
  return ContentRating.EVERYONE;
}

export function parseSearchToken(body: string): string {
  const $ = cheerio.load(body);
  const token = $('input[name="_xfToken"]').first().attr("value") || $("html").attr("data-csrf");
  if (!token) throw new Error(`No search token found. ${getSite().name} may require you to log in.`);
  return token;
}

export function parseMangaDetails(body: string): MangaInfo {
  const $ = cheerio.load(body);

  const heading = $("h1.p-title-value").first();
  // Prefixes such as "Mature" or "NSFW"
  const labels = cleanText(heading.find(".label").text());
  heading.find(".label, .label-append").remove();
  const primaryTitle = cleanText(heading.text());
  if (!primaryTitle) throw new Error("No title found on the thread page");

  const header = $(".threadmarkListingHeader").first();
  const info: Record<string, string> = {};
  for (const pair of header.find("dl").not(".tagList").toArray()) {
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
  for (const element of $(
    ".p-description a.tagItem, .threadmarkListingHeader a.tagItem",
  ).toArray()) {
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
    if (!section.tags.some((other) => other.id === toId(title))) {
      section.tags.push({ id: toId(title), title });
    }
    tagGroups.set(id, section);
  }
  const tags = [...tagGroups.values()].flatMap((group) => group.tags.map((tag) => tag.title));

  const contentRating =
    $('.p-breadcrumbs a[href*="/forums/nsfw-"]').length > 0
      ? ContentRating.ADULT
      : parseRating(labels, tags);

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
                id: encodeId(author),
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
    status: STATUS_NAMES[siteStatus ?? ""] ?? siteStatus,
    contentRating,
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

  return toDocument(nodeToXhtml(root, { showSpoilers: getShowSpoilers() }), title);
}
