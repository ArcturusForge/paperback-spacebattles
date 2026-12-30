import { ContentRating, type MangaInfo } from "@paperback/types";
import * as cheerio from "cheerio";

import { cleanText, fallbackCover, toId } from "../shared/site";
import { escapeXml, nodeToXhtml } from "../shared/xhtml";
import { getReaderPostStyle, getShowSpoilers, getVoteStyle } from "./forms";
import { DOMAIN, END_OF_TIME, STATUSES, type Chunk, type StoryNode } from "./models";

export interface ChapterRange {
  id: string;
  title: string;
  start: string;
  end: string;
  date?: number;
}

// The site moved its images several times, and only corrects the addresses while showing them.
// Several images can also be stored as one address.
export function imageUrls(url: string): string[] {
  return url
    .split(",newfile,")
    .map((part) =>
      part
        .trim()
        .replace(/\w+\.cloudfront\.net/, "cdn6.fiction.live/file/fictionlive")
        .replace(/www\.filepicker\.io\/api\/file\/(\w+)/, "cdn4.fiction.live/fp/$1")
        .replace(/cdn[34]\.fiction\.live\//, "cdn6.fiction.live/file/fictionlive/"),
    )
    .filter((part) => part.length > 0);
}

function htmlToText(html: string): string {
  const $ = cheerio.load(html);
  $("br").replaceWith("\uE000");
  $("p, div, li").append("\uE000");
  return $("body")
    .text()
    .replace(/\s+/g, " ")
    .replace(/ ?\uE000 ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function parseCover(story: StoryNode): string {
  const url = story.nsfwCover ? undefined : story.i?.[0];
  const cover = url ? imageUrls(url)[0] : undefined;
  if (!cover) return fallbackCover();
  return cover.startsWith("//") ? `https:${cover}` : cover;
}

export const parseTitle = (story: StoryNode): string =>
  cleanText(htmlToText(story.t ?? "")) || "Untitled";

export const parseAuthors = (story: StoryNode): string[] =>
  (story.u ?? []).map(({ n }) => n?.trim() ?? "").filter((name) => name.length > 0);

export function parseRating(story: StoryNode): ContentRating {
  switch (story.contentRating) {
    case "nsfw":
    case "adult":
      return ContentRating.ADULT;
    case "mature":
    case "unrated":
      return ContentRating.MATURE;
    default:
      return story.ta?.includes("smut") ? ContentRating.ADULT : ContentRating.EVERYONE;
  }
}

export function parseStory(story: StoryNode): MangaInfo {
  const title = parseTitle(story);
  const authors = parseAuthors(story);
  // Tags that give away the plot
  const spoilers = new Set(story.spoilerTags ?? []);
  const tags = [...new Set(story.ta ?? [])].filter((tag) => tag.trim() && !spoilers.has(tag));

  const additionalInfo: Record<string, string> = {};
  if (story.w) additionalInfo["Words"] = story.w.toLocaleString("en-US");
  if (story.likeCount) additionalInfo["Likes"] = story.likeCount.toLocaleString("en-US");
  if (story.rInput) additionalInfo["Reader Input"] = story.rInput;
  if (story.isLive) additionalInfo["Live"] = "Now";

  const slug = title.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "story";

  return {
    primaryTitle: title,
    secondaryTitles: [],
    contentType: "novel",
    thumbnailUrl: parseCover(story),
    author: authors.join(", ") || undefined,
    synopsis: [story.d, story.b]
      .map((text) => htmlToText(text ?? ""))
      .filter((text) => text.length > 0)
      .join("\n\n"),
    status: STATUSES.find(({ id }) => id === story.storyStatus)?.title,
    contentRating: parseRating(story),
    additionalInfo,
    tagGroups:
      tags.length > 0
        ? [{ id: "tags", title: "Tags", tags: tags.map((tag) => ({ id: toId(tag), title: tag })) }]
        : [],
    shareUrl: `${DOMAIN}/stories/${slug}/${story._id}`,
  };
}

const isAppendix = (title: string | undefined): boolean => title?.startsWith("#special") ?? false;

// A story is one long run of posts, and a chapter is every post from its moment up to the next one.
export function parseChapters(story: StoryNode): ChapterRange[] {
  const marks = (story.bm ?? [])
    .filter(({ title }) => !isAppendix(title))
    .sort((a, b) => a.ct - b.ct);
  if (marks.length === 0) {
    return [{ id: story._id, title: parseTitle(story), start: "0", end: END_OF_TIME }];
  }

  return marks.map(({ id, title, ct }, i) => {
    const next = marks[i + 1];
    return {
      id,
      title: cleanText(title) || `Chapter ${i + 1}`,
      // Some stories have posts from before their first chapter
      start: i === 0 ? "0" : String(ct),
      end: next ? String(next.ct - 1) : END_OF_TIME,
      date: ct,
    };
  });
}

// Notes and character sheets, which are a single post each
export function parseAppendices(story: StoryNode): ChapterRange[] {
  return (story.bm ?? [])
    .filter(({ title }) => isAppendix(title))
    .map(({ id, title, ct }) => ({
      id,
      title: cleanText(title.replace("#special", "")) || "Appendix",
      start: String(ct),
      end: String(ct + 1),
      date: ct,
    }));
}

export function parseChunks(chunks: Chunk[], includeAppendices: boolean): string {
  const story: string[] = [];
  const ending: string[] = [];

  const addInput = (style: string, compact: string, full: string): void => {
    if (style === "hidden" || !full) return;
    if (style === "full") {
      story.push(full);
      return;
    }
    // The number connects the line to the full version at the end
    const number = style === "end" ? `[${ending.push(full)}] ` : "";
    story.push(`<p><small>${number}${compact}</small></p>`);
  };

  for (const chunk of chunks) {
    if (!includeAppendices && isAppendix(chunk.t)) continue;
    if (chunk.nt === "chapter") story.push(toXhtml(chunk.b ?? ""));
    if (chunk.nt === "choice") addInput(getVoteStyle(), summarizeVote(chunk), parseVote(chunk));
    if (chunk.nt === "readerPost") {
      addInput(getReaderPostStyle(), summarizeReaderPosts(chunk), parseReaderPosts(chunk));
    }
  }

  const parts = story.filter((html) => html.length > 0).map((html) => `<div>${html}</div>`);
  if (ending.length > 0) {
    parts.push("<hr /><h3>Reader Input</h3>");
    ending.forEach((html, i) => parts.push(`<div><p><small>[${i + 1}]</small></p>${html}</div>`));
  }
  return parts.join("");
}

function toLine(html: string, maxLength: number): string {
  const $ = cheerio.load(html);
  if (!getShowSpoilers()) $(".tydai-spoiler, spoiler").replaceWith("[Spoiler hidden]");
  const line = cleanText(htmlToText($("body").html() ?? "").replace(/\n+/g, " · "));
  return escapeXml(line.length > maxLength ? `${line.slice(0, maxLength).trimEnd()}…` : line);
}

const summaryTitle = (chunk: Chunk, fallback: string): string =>
  toLine(chunk.b ?? "", 80).replace(/:$/, "") || fallback;

function summarizeVote(chunk: Chunk): string {
  const title = summaryTitle(chunk, "Vote");
  const options = countVotes(chunk);
  const most = options[0]?.votes ?? 0;
  if (most === 0) return `${title}: no votes`;

  const winners = options.filter(({ votes }) => votes === most);
  const voters = Object.keys(chunk.votes ?? {}).length;
  const result = `(${most} of ${voters}${winners.length > 1 ? ", tied" : ""})`;
  const names = winners.slice(0, 3).map(({ text }) => `<strong>${toLine(text, 160)}</strong>`);
  if (winners.length > 3) names.push(`${winners.length - 3} more`);
  return `${title}: ${names.join(" / ")} ${result}`;
}

function summarizeReaderPosts(chunk: Chunk): string {
  // Results by what was rolled, such as "1d100+25" with 44 and 56
  const rolls = new Map<string, string[]>();
  for (const dice of Object.values(chunk.dice ?? {})) {
    const text = cleanText(htmlToText(dice ?? ""));
    // One reader can have rolled several times
    for (const roll of text.split(/(?=Dice:)/)) {
      const formula = roll.match(/^Dice:\s*(\S+)/)?.[1];
      const result = roll.match(/=\s*([-\d][-\d,\s]*?)\s*$/)?.[1];
      if (formula && result) rolls.set(formula, [...(rolls.get(formula) ?? []), result]);
    }
  }

  const posts = Object.values(chunk.votes ?? {}).filter(
    (post) => typeof post === "string" && post.trim().length > 0,
  ).length;

  const parts = [...rolls].map(([formula, results]) => {
    const shown = results.slice(0, 8).map((result) => result.replace(/,\s*/g, "/"));
    const more = results.length > 8 ? ` and ${results.length - 8} more` : "";
    return `${escapeXml(formula)} → <strong>${escapeXml(shown.join(", "))}</strong>${more}`;
  });
  if (posts > 0) parts.push(`${posts} reader ${posts === 1 ? "post" : "posts"}`);

  return `${summaryTitle(chunk, rolls.size > 0 ? "Rolls" : "Readers")}: ${parts.join(" · ") || "dice rolled"}`;
}

function toXhtml(html: string): string {
  const body = cheerio.load(html)("body").toArray()[0];
  return nodeToXhtml(body, { showSpoilers: getShowSpoilers(), imageUrls });
}

// The options that weren't rejected, with the most votes first
function countVotes(chunk: Chunk): { text: string; votes: number }[] {
  const options = (chunk.choices ?? []).map((text) => ({ text: String(text), votes: 0 }));
  for (const vote of Object.values(chunk.votes ?? {})) {
    for (const index of Array.isArray(vote) ? vote : [vote]) {
      const option = typeof index === "number" ? options[index] : undefined;
      if (option) option.votes++;
    }
  }

  const rejected = new Set((chunk.xOut ?? []).map(Number));
  return options
    .filter(({ text }, i) => !rejected.has(i) && text !== "permanentlyRemoved")
    .sort((a, b) => b.votes - a.votes);
}

function parseVote(chunk: Chunk): string {
  const items = countVotes(chunk).map(({ text, votes }) => `<li>${toXhtml(text)} <strong>(${votes})</strong></li>`);
  if (items.length === 0) return "";

  return `<blockquote><div><strong>${toXhtml(chunk.b || "Vote")}</strong></div><ul>${items.join("")}</ul></blockquote>`;
}

function parseReaderPosts(chunk: Chunk): string {
  const posts = chunk.votes ?? {};
  const dice = chunk.dice ?? {};

  // A roll belongs to the post of the same reader
  const items = [...new Set([...Object.keys(dice), ...Object.keys(posts)])]
    .map((reader) => {
      const post = posts[reader];
      return [
        toXhtml(dice[reader] ?? ""),
        // Written by readers as plain text
        typeof post === "string" ? escapeXml(post.trim()).replace(/\n/g, "<br />") : "",
      ]
        .filter((part) => part.length > 0)
        .join("<br />");
    })
    .filter((item) => item.length > 0)
    .map((item) => `<li>${item}</li>`);
  if (items.length === 0) return "";

  return `<blockquote><div><strong>${toXhtml(chunk.b || "Reader Posts")}</strong></div><ul>${items.join("")}</ul></blockquote>`;
}
