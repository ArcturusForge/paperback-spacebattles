import {
  DiscoverSectionType,
  type AdvancedSearchForm,
  type Chapter,
  type ChapterDetails,
  type Cookie,
  type DiscoverSection,
  type DiscoverSectionItem,
  type ExtensionImpl,
  type Form,
  type PagedResults,
  type Request,
  type SearchQuery,
  type SearchResultItem,
  type SortingOption,
  type SourceManga,
} from "@paperback/types";

import {
  cookieStorage,
  getCachedPage,
  headerInterceptor,
  HttpError,
  makeRequest,
  rateLimiter,
} from "../shared/network";
import { fallbackCover, formEncode, decodeId, setSite, encodeId } from "../shared/site";
import { toDocument } from "../shared/xhtml";
import { getRatings, SearchForm, SettingsForm } from "./forms";
import {
  DISCOVER_SECTIONS,
  DOMAIN,
  INTERACTIONS,
  SORTS,
  STATUSES,
  type Chunk,
  type PageMetadata,
  type Route,
  type SearchMetadata,
  type StoryNode,
} from "./models";
import {
  parseAppendices,
  parseAuthors,
  parseChapters,
  parseChunks,
  parseCover,
  parseRating,
  parseStory,
  parseTitle,
  type ChapterRange,
} from "./parsers";
import type pbconfig from "./pbconfig";
import { getEntry, markOpened, parseEntryId, splitChapter } from "./updates";

// Appendices and routes are titles of their own, such as "abc@routes" for the routes of story abc.
// Paperback can't group chapters, but it can link titles to each other.
const VIEWS = { main: "Main Story", appendix: "Appendices", routes: "Routes" };
type View = keyof typeof VIEWS;
type StoryItem = Omit<SearchResultItem, "metadata">;

const parseMangaId = (mangaId: string): { storyId: string; view: View } => {
  const [storyId = mangaId, view] = mangaId.split("@");
  return { storyId, view: view === "appendix" || view === "routes" ? view : "main" };
};

function parseJson<T>(body: string, what: string): T {
  // The site answers with an empty page when something doesn't exist
  if (!body.trim()) throw new Error(`Fiction.live has no ${what} here. It may have been deleted.`);
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new Error(`Fiction.live sent something else than a ${what}. Try again later.`);
  }
}

export class FictionLiveExtension implements ExtensionImpl<typeof pbconfig> {
  constructor() {
    setSite({ id: "FictionLive", name: "Fiction.live", domain: DOMAIN });
  }

  async initialise(): Promise<void> {
    rateLimiter.registerInterceptor();
    cookieStorage.registerInterceptor();
    headerInterceptor.registerInterceptor();
  }

  async cloudflareBypassCompleted(
    _request: Request,
    cookies: Cookie[],
    _localStorage: Record<string, string>,
  ): Promise<void> {
    for (const cookie of cookies) {
      if (/^_{0,2}cf/i.test(cookie.name)) cookieStorage.setCookie(cookie);
    }
  }

  async getSettingsForm(): Promise<Form> {
    return new SettingsForm();
  }

  async getDiscoverSections(): Promise<DiscoverSection[]> {
    return DISCOVER_SECTIONS.map(({ id, title, type }) => ({ id, title, type }));
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata: PageMetadata | undefined,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    const config = DISCOVER_SECTIONS.find(({ id }) => id === section.id);
    if (!config) throw new Error(`Unknown section ${section.id}`);

    const { items, metadata: next } = await this.getBoard(config.sort, metadata, {
      statuses: config.statuses,
    });

    return {
      items: items.map((item) => ({
        ...item,
        type:
          section.type === DiscoverSectionType.prominentCarousel
            ? "prominentCarouselItem"
            : "simpleCarouselItem",
      })),
      metadata: next,
    };
  }

  async getAdvancedSearchForm(query: SearchQuery<SearchMetadata>): Promise<AdvancedSearchForm> {
    return new SearchForm(query.metadata);
  }

  async getSortingOptions(): Promise<SortingOption[]> {
    return SORTS;
  }

  async getSearchResults(
    query: SearchQuery<SearchMetadata>,
    metadata: PageMetadata | undefined,
    sortingOption: SortingOption | undefined,
  ): Promise<PagedResults<SearchResultItem>> {
    const title = query.title.trim();

    // A pasted link opens that story
    const storyId = title.match(/fiction\.live\/[^/\s]+\/[^/\s]*\/([A-Za-z0-9_-]+)/i)?.[1];
    if (storyId) return { items: [this.toItem(await this.getStory(storyId))] };

    const author = decodeId(query.metadata?.author ?? "");
    if (author) return { items: await this.getStoriesByAuthor(author, title, query.metadata) };

    const sort = SORTS.find(({ id }) => id === sortingOption?.id)?.id ?? "hot";
    return this.getBoard(sort, metadata, query.metadata, title);
  }

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const { storyId, view } = parseMangaId(mangaId);
    const story = await this.getStory(storyId);
    const info = parseStory(story);

    const views = (["main", "appendix", "routes"] as const).filter(
      (other) =>
        other !== view &&
        (other === "main" ||
          (other === "appendix" && parseAppendices(story).length > 0) ||
          (other === "routes" && story.multiRoute)),
    );

    return {
      mangaId,
      mangaInfo: {
        ...info,
        primaryTitle: view === "main" ? info.primaryTitle : `${info.primaryTitle} (${VIEWS[view]})`,
        extras: [
          ...(views.length > 0
            ? [
                {
                  type: "relation" as const,
                  id: "views",
                  title: "Also in this story",
                  items: views.map((other) => ({
                    id: other === "main" ? storyId : `${storyId}@${other}`,
                    title: VIEWS[other],
                    imageUrl: info.thumbnailUrl,
                  })),
                },
              ]
            : []),
          {
            type: "staff",
            id: "author",
            title: "Author",
            items: parseAuthors(story).map((name) => ({
              id: encodeId(name),
              staff: { title: name, subtitle: "More by this author", imageUrl: fallbackCover() },
            })),
          },
        ],
      },
    };
  }

  async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
    const { storyId, view } = parseMangaId(sourceManga.mangaId);

    let chapters: (Pick<ChapterRange, "id" | "title" | "date"> & { number?: number })[];
    if (view === "routes") {
      const routes = parseJson<Route[]>(
        await makeRequest({ url: `${DOMAIN}/api/anonkun/routes/${storyId}/`, method: "GET" }),
        "route",
      );
      chapters = routes.map(({ _id, t }, i) => ({ id: _id, title: t?.trim() || `Route ${i + 1}` }));
    } else {
      const story = await this.getStory(storyId);
      if (view === "appendix") {
        chapters = parseAppendices(story);
      } else {
        chapters = [];
        const ranges = parseChapters(story);
        for (const [i, range] of ranges.entries()) {
          const entries = await splitChapter(range, i === ranges.length - 1, (start, end) =>
            this.getChunks(storyId, start, end),
          );
          // Numbered 7, 7.01, 7.02, so that the next chapter is still 8
          chapters.push(...entries.map((entry, n) => ({ ...entry, number: Number((i + 1 + n / 100).toFixed(2)) })));
        }
      }
    }

    return chapters.map(({ id, title, date, number }, i) => ({
      chapterId: id,
      sourceManga,
      langCode: "en",
      chapNum: number ?? i + 1,
      volume: 0,
      title,
      publishDate: date ? new Date(date) : undefined,
      sortingIndex: i,
    }));
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const { chapterId } = chapter;
    const mangaId = chapter.sourceManga.mangaId;
    const { storyId, view } = parseMangaId(mangaId);

    let chunks: Chunk[];
    if (view === "routes") {
      const url = `${DOMAIN}/api/anonkun/route/${chapterId}/chapters`;
      chunks = parseJson<Chunk[]>(await makeRequest({ url, method: "GET" }), "route");
    } else {
      // Where a chapter ends changes when the author starts the next one, so it is looked up again
      const story = parseJson<StoryNode>(
        await getCachedPage(`${DOMAIN}/api/node/${storyId}`),
        "story",
      );
      const ranges = view === "appendix" ? parseAppendices(story) : parseChapters(story);
      const { chapterId: rangeId, entry } = parseEntryId(chapterId);
      const chapterRange = ranges.find(({ id }) => id === rangeId);
      const range =
        chapterRange && view === "main" ? getEntry(chapterRange, entry) : chapterRange;
      if (!range) throw new Error("This chapter no longer exists. Refresh the story.");
      chunks = await this.getChunks(storyId, range.start, range.end);
      if (view === "main" && chapterRange === ranges.at(-1)) markOpened(rangeId, entry, chunks);
    }

    const content = parseChunks(chunks, view === "appendix");

    return {
      id: chapterId,
      mangaId,
      type: "html",
      html: toDocument(content || "<p><em>This chapter has no text yet.</em></p>", chapter.title),
    };
  }

  private async getChunks(storyId: string, start: string, end: string): Promise<Chunk[]> {
    const url = `${DOMAIN}/api/anonkun/chapters/${storyId}/${start}/${end}`;
    return parseJson<Chunk[]>(await makeRequest({ url, method: "GET" }), "chapter");
  }

  private async getStory(storyId: string): Promise<StoryNode> {
    return parseJson<StoryNode>(
      await makeRequest({ url: `${DOMAIN}/api/node/${storyId}`, method: "GET" }),
      "story",
    );
  }

  private toItem(story: StoryNode): StoryItem {
    const words = story.w ? `${story.w.toLocaleString("en-US")} words` : "";
    return {
      mangaId: story._id,
      title: parseTitle(story),
      imageUrl: parseCover(story),
      subtitle: story.isLive ? "Live now" : words || undefined,
      contentRating: parseRating(story),
    };
  }

  private async getBoard(
    sort: string,
    metadata: PageMetadata | undefined,
    filters: SearchMetadata | undefined,
    title = "",
  ): Promise<{ items: StoryItem[]; metadata?: PageMetadata }> {
    const page = metadata?.page ?? 1;
    const fields: [string, string][] = [
      ["page", String(page)],
      ["sort", sort],
      ["length", filters?.length ?? "Any"],
      ...(filters?.ratings ?? getRatings()).map((id): [string, string] => [
        `contentRating[${id}]`,
        "true",
      ]),
      ...(filters?.statuses ?? STATUSES.map(({ id }) => id)).map((id): [string, string] => [
        `storyStatus[${id}]`,
        "true",
      ]),
      ...(filters?.interactions ?? INTERACTIONS.map(({ id }) => id)).map((id): [string, string] => [
        `rInteract[${id}]`,
        "true",
      ]),
    ];
    if (title) fields.push(["q", title]);

    let body: string;
    try {
      body = await makeRequest({
        url: `${DOMAIN}/api/anonkun/board/stories?${formEncode(fields)}`,
        method: "GET",
      });
    } catch (error) {
      // How the site answers past the last page
      if (page > 1 && error instanceof HttpError && [404, 524].includes(error.status)) {
        return { items: [] };
      }
      throw error;
    }

    const stories = parseJson<{ stories?: StoryNode[] }>(body, "story list").stories ?? [];
    return {
      items: stories.map((story) => this.toItem(story)),
      metadata: stories.length > 0 ? { page: page + 1 } : undefined,
    };
  }

  private async getStoriesByAuthor(
    author: string,
    title: string,
    filters: SearchMetadata | undefined,
  ): Promise<SearchResultItem[]> {
    const profile = await makeRequest({
      url: `${DOMAIN}/api/user/${encodeURIComponent(author)}`,
      method: "GET",
    });
    const userId = profile.trim() ? parseJson<{ _id?: string }>(profile, "user")?._id : undefined;
    if (!userId) {
      throw new Error(
        `No author named "${author}" found. It has to be their exact username, including capitals.`,
      );
    }

    const data = parseJson<StoryNode[] | { stories?: StoryNode[] }>(
      await makeRequest({ url: `${DOMAIN}/api/anonkun/userStories/${userId}`, method: "GET" }),
      "story list",
    );
    const stories = Array.isArray(data) ? data : (data.stories ?? []);

    const matches = (chosen: string[] | undefined, value: string | undefined): boolean =>
      !chosen || !value || chosen.includes(value);

    return stories
      .filter((story) => story._id && (!story.nt || story.nt === "story"))
      .filter(
        (story) =>
          matches(filters?.ratings, story.contentRating) &&
          matches(filters?.statuses, story.storyStatus) &&
          matches(filters?.interactions, story.rInteract),
      )
      .map((story) => this.toItem(story))
      .filter((item) => item.title.toLowerCase().includes(title.toLowerCase()));
  }
}

export const FictionLive = new FictionLiveExtension();
