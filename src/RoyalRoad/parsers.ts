import { ContentRating, type MangaInfo } from "@paperback/types";
import * as cheerio from "cheerio";

import { absoluteUrl, cleanText, encodeId, fallbackCover, toId } from "../shared/site";
import { nodeToXhtml, toDocument } from "../shared/xhtml";
import { getShowNotes, getShowSpoilers } from "./forms";
import { DOMAIN, WARNINGS, type ListedStory, type SiteChapter, type SiteVolume } from "./models";

const STATUS_NAMES: Record<string, string> = {
  ONGOING: "Ongoing",
  COMPLETED: "Completed",
  HIATUS: "Hiatus",
  INACTIVE: "Inactive",
  DROPPED: "Dropped",
  // Most of the story was taken down, usually because it is sold as a book
  STUB: "Stub",
};

function toCover(url: string | undefined): string {
  return url && !url.includes("nocover") ? absoluteUrl(url) : fallbackCover();
}

export function parseList(body: string, page: number): { stories: ListedStory[]; hasNext: boolean } {
  const $ = cheerio.load(body);
  const stories = new Map<string, ListedStory>();

  // The site is testing a new design without these rows, where only the links are the same
  const rows = $(".fiction-list-item");
  const links = rows.length > 0 ? rows.find(".fiction-title a") : $('a[href^="/fiction/"]');

  for (const element of links.toArray()) {
    const link = $(element);
    // The number and name, such as 107917/sky-pride
    const id = (link.attr("href") ?? "").match(
      /^(?:https?:\/\/[^/]+)?\/fiction\/(\d+(?:\/[^/?#]+)?)\/?$/,
    )?.[1];
    const title = cleanText(link.text());
    if (!id || !title || stories.has(id)) continue;

    // Covers have the number of their story in their address
    const image = $(`img[src*="/${id.split("/")[0]}-"]`).first().attr("src");
    const row = link.closest(".fiction-list-item");
    const chapters = cleanText(row.text()).match(/([\d,]+) Chapters/i)?.[1];
    stories.set(id, {
      id,
      title,
      imageUrl: toCover(image ?? row.find("img").first().attr("src")),
      subtitle: chapters ? `${chapters} chapters` : undefined,
    });
  }

  const hasNext = $(`a[href*="page=${page + 1}"]`)
    .toArray()
    .some((link) => new RegExp(`[?&]page=${page + 1}(?!\\d)`).test($(link).attr("href") ?? ""));
  return { stories: [...stories.values()], hasNext };
}

// The site puts a description of the story for search engines into the page
interface BookData {
  name?: string;
  description?: string;
  image?: string | { url?: string };
  author?: { name?: string };
}

function parseBookData($: cheerio.CheerioAPI): BookData {
  for (const script of $('script[type="application/ld+json"]').toArray()) {
    try {
      const data = JSON.parse($(script).text()) as BookData & { "@type"?: string };
      if (data["@type"] === "Book") return data;
    } catch {
      // The page itself has the same information
    }
  }
  return {};
}

function htmlToText(html: string): string {
  const $ = cheerio.load(html);
  $("br").replaceWith("\uE000");
  $("p, div, li").append("\uE000\uE000");
  return $("body")
    .text()
    .replace(/\s+/g, " ")
    .replace(/ ?\uE000 ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function parseStory(body: string, storyId: string): MangaInfo {
  const $ = cheerio.load(body);
  const book = parseBookData($);
  const title = cleanText(book.name ?? "") || cleanText($(".fic-header h1").first().text());
  if (!title) throw new Error("Royal Road has no story here. It may have been deleted.");

  const author =
    cleanText(book.author?.name ?? "") ||
    cleanText($('meta[property="books:author"]').attr("content") ?? "");

  // Of the current design, and of the one that the site is testing
  const details = $(".fiction-info, #chapterHeroData");
  const words = details
    .find("span, li")
    .toArray()
    .map((element) => cleanText($(element).text()));
  const warnings = WARNINGS.filter(({ title: warning }) => words.includes(warning));
  const status = words.map((word) => STATUS_NAMES[word]).find((name) => name);

  const tags = new Map<string, string>();
  for (const link of details.find('a[href*="tagsAdd="]').toArray()) {
    const tag = cleanText($(link).text());
    if (tag) tags.set(toId(tag), tag);
  }

  const additionalInfo: Record<string, string> = {};
  const score = Number($('meta[property="books:rating:value"]').attr("content"));
  if (score > 0) additionalInfo["Rating"] = `${score.toFixed(2)} of 5`;
  const stats = cleanText($(".stats-content").text());
  for (const name of ["Followers", "Pages"]) {
    const value = stats.match(new RegExp(`${name} ?: ?([\\d,]+)`))?.[1];
    if (value) additionalInfo[name] = value;
  }
  const wordCount = body.match(/calculated from ([\d,]+) words/)?.[1];
  if (wordCount) additionalInfo["Words"] = wordCount;
  if (warnings.length > 0) {
    additionalInfo["Warnings"] = warnings.map(({ title: warning }) => warning).join(", ");
  }

  const warningIds = warnings.map(({ id }) => id);
  const image = typeof book.image === "string" ? book.image : book.image?.url;

  return {
    primaryTitle: title,
    secondaryTitles: [],
    contentType: "novel",
    thumbnailUrl: toCover(image || $(".cover-art-container img").first().attr("src")),
    author: author || undefined,
    synopsis: htmlToText(book.description || ($(".description").first().html() ?? "")),
    status,
    contentRating: warningIds.includes("sexuality")
      ? ContentRating.ADULT
      : warningIds.some((id) => id === "graphic_violence" || id === "sensitive")
        ? ContentRating.MATURE
        : ContentRating.EVERYONE,
    additionalInfo,
    tagGroups:
      tags.size > 0
        ? [{ id: "tags", title: "Tags", tags: [...tags].map(([id, tag]) => ({ id, title: tag })) }]
        : [],
    shareUrl: `${DOMAIN}/fiction/${storyId}`,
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
                  imageUrl: toCover($('.fic-header img[data-type="avatar"]').first().attr("src")),
                },
              },
            ],
          },
        ]
      : [],
  };
}

function parsePageData<T>(body: string, name: string): T[] {
  const json = body.match(new RegExp(`^\\s*window\\.${name}\\s*=\\s*(\\[.*\\])\\s*;\\s*$`, "m"))?.[1];
  if (!json) return [];
  try {
    return JSON.parse(json) as T[];
  } catch {
    return [];
  }
}

export interface ParsedChapter {
  id: string;
  title: string;
  volume?: number;
  date?: Date;
}

export function parseChapters(body: string): ParsedChapter[] {
  const chapters = parsePageData<SiteChapter>(body, "chapters").filter(
    ({ url, subscriptionTiers }) =>
      url &&
      (Array.isArray(subscriptionTiers) ? subscriptionTiers.length === 0 : !subscriptionTiers),
  );

  if (chapters.length === 0) {
    const $ = cheerio.load(body);
    for (const row of $("table#chapters tbody tr").toArray()) {
      const link = $("a", row).first();
      const url = link.attr("href");
      const date = $("time", row).first().attr("datetime");
      if (url) chapters.push({ url, title: link.text(), date });
    }
  }

  const used = new Set(chapters.map(({ volumeId }) => volumeId));
  const volumes = parsePageData<SiteVolume>(body, "volumes").filter(({ id }) => used.has(id));
  const numbers = new Map(volumes.map(({ id }, i) => [id, i + 1]));
  const lastFiled = chapters.findLastIndex(({ volumeId }) => numbers.has(volumeId ?? 0));

  let volume = 1;
  return chapters.map(({ url, title, date, volumeId }, i) => {
    // A notice between two chapters often has no volume, and stays with the chapter before it. New
    // chapters at the end are not in a volume yet.
    volume = i > lastFiled ? volumes.length + 1 : (numbers.get(volumeId ?? 0) ?? volume);
    const published = date ? new Date(date) : undefined;
    return {
      // Such as fiction/107917/sky-pride/chapter/2113501/chapter-1
      id: url.replace(/^\/+|\/+$/g, ""),
      title: cleanText(title),
      volume: volumes.length > 0 ? volume : undefined,
      date: published && !Number.isNaN(published.getTime()) ? published : undefined,
    };
  });
}

// The site puts a sentence for people who read a stolen copy into every chapter, and hides it from
// its own readers with a style that is different each time. Paperback doesn't use the styles of the
// page, so what they hide has to be taken out here.
function removeHidden($: cheerio.CheerioAPI): void {
  for (const style of $("style").toArray()) {
    for (const [, selectors, rules] of $(style).text().matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/display\s*:\s*none/i.test(rules ?? "")) continue;
      for (const selector of (selectors ?? "").split(",")) {
        const name = selector.trim().match(/^\w*\.([\w-]+)$/)?.[1];
        if (name) $(".chapter-inner, .author-note").find(`.${name}`).remove();
      }
    }
  }
}

export function parseChapter(body: string, title?: string): string {
  const $ = cheerio.load(body);
  const content = $(".chapter-inner").first();
  if (content.length === 0) {
    throw new Error("Royal Road has no text for this chapter. It may have been taken down.");
  }
  removeHidden($);

  const options = { showSpoilers: getShowSpoilers() };
  const parts: string[] = [];
  // In the order of the page, because a note can be before and after the chapter
  const elements = $(".author-note-portlet, .author-note-card, .chapter-inner").toArray();
  for (const element of elements) {
    if ($(element).is(".chapter-inner")) {
      parts.push(`<div>${nodeToXhtml(element, options)}</div>`);
    } else if (getShowNotes()) {
      const note = $(element).find(".author-note").toArray()[0] ?? element;
      const text = nodeToXhtml(note, options);
      if (cleanText($(note).text()) || text.includes("<img")) {
        parts.push(`<blockquote><div><strong>Author's Note</strong></div>${text}</blockquote>`);
      }
    }
  }
  return toDocument(parts.join(""), title);
}
