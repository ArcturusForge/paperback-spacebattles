import {
  ContentRating,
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
  headerInterceptor,
  makeRequest,
  rateLimiter,
  saveChallengeCookies,
} from "../shared/network";
import { decodeId, formEncode, setSite } from "../shared/site";
import { SearchForm, SettingsForm } from "./forms";
import {
  DISCOVER_SECTIONS,
  DOMAIN,
  GENRES,
  SORTS,
  type PageMetadata,
  type SearchMetadata,
} from "./models";
import { parseChapter, parseChapters, parseList, parseStory } from "./parsers";
import type pbconfig from "./pbconfig";

type StoryItem = Omit<SearchResultItem, "metadata">;

export class RoyalRoadExtension implements ExtensionImpl<typeof pbconfig> {
  constructor() {
    setSite({ id: "RoyalRoad", name: "Royal Road", domain: DOMAIN });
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
    saveChallengeCookies(cookies);
  }

  async getSettingsForm(): Promise<Form> {
    return new SettingsForm();
  }

  async getDiscoverSections(): Promise<DiscoverSection[]> {
    return [...DISCOVER_SECTIONS, { id: "genres", title: "Genres", type: DiscoverSectionType.genres }];
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata: PageMetadata | undefined,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    if (section.id === "genres") {
      return {
        items: GENRES.map(({ id, title }) => ({
          type: "genresCarouselItem",
          name: title,
          contentRating: ContentRating.EVERYONE,
          searchQuery: { title: "", metadata: { genres: { [id]: "included" } } },
        })),
      };
    }

    const { items, metadata: next } = await this.getList(`/fictions/${section.id}`, [], metadata);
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
    const filters = query.metadata ?? {};

    // A pasted link opens that story
    const storyId = title.match(/royalroad\.com\/fiction\/(\d+(?:\/(?!chapter\/)[\w.-]+)?)/i)?.[1];
    if (storyId) {
      const { mangaInfo } = await this.getMangaDetails(storyId);
      return {
        items: [
          {
            mangaId: storyId,
            title: mangaInfo.primaryTitle,
            imageUrl: mangaInfo.thumbnailUrl,
            contentRating: mangaInfo.contentRating,
          },
        ],
      };
    }

    const sort = SORTS.find(({ id }) => id === sortingOption?.id)?.id ?? "relevance";
    const fields: [string, string][] = [
      // Without this, filters that were set on the site for its visitors are added
      ["globalFilters", "false"],
      ["orderBy", sort],
      ["dir", sort === "title" || sort === "author" ? "asc" : "desc"],
    ];
    if (title) fields.push(["title", title]);
    const author = decodeId(filters.author ?? "");
    if (author) fields.push(["author", author]);
    if (filters.status && filters.status !== "ALL") fields.push(["status", filters.status]);
    if (filters.type && filters.type !== "ALL") fields.push(["type", filters.type]);
    for (const [id, choice] of Object.entries({ ...filters.genres, ...filters.tags })) {
      fields.push([choice === "included" ? "tagsAdd" : "tagsRemove", id]);
    }
    for (const id of filters.warnings ?? []) fields.push(["content_warning", id]);
    for (const name of ["minPages", "maxPages", "minRating", "maxRating"] as const) {
      const value = filters[name]?.replace(",", name.endsWith("Pages") ? "" : ".").trim();
      if (value && Number.isFinite(Number(value))) fields.push([name, value]);
    }

    return this.getList("/fictions/search", fields, metadata);
  }

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    return { mangaId, mangaInfo: parseStory(await this.getStoryPage(mangaId), mangaId) };
  }

  async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
    const chapters = parseChapters(await this.getStoryPage(sourceManga.mangaId));
    if (chapters.length === 0) throw new Error("This story has no chapters that can be read.");

    return chapters.map(({ id, title, volume, date }, i) => ({
      chapterId: id,
      sourceManga,
      langCode: "en",
      chapNum: i + 1,
      volume,
      title,
      publishDate: date,
      sortingIndex: i,
    }));
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const { chapterId } = chapter;
    const url = `${DOMAIN}/${chapterId}`;

    return {
      id: chapterId,
      mangaId: chapter.sourceManga.mangaId,
      type: "html",
      html: parseChapter(await makeRequest({ url, method: "GET" }), chapter.title),
    };
  }

  private getStoryPage(storyId: string): Promise<string> {
    return makeRequest({ url: `${DOMAIN}/fiction/${storyId}`, method: "GET" });
  }

  private async getList(
    path: string,
    fields: [string, string][],
    metadata: PageMetadata | undefined,
  ): Promise<{ items: StoryItem[]; metadata?: PageMetadata }> {
    const page = metadata?.page ?? 1;
    const query = formEncode([...fields, ["page", String(page)]]);
    const { stories, hasNext } = parseList(
      await makeRequest({ url: `${DOMAIN}${path}?${query}`, method: "GET" }),
      page,
    );

    return {
      items: stories.map(({ id, title, imageUrl, subtitle }) => ({
        mangaId: id,
        title,
        imageUrl,
        subtitle,
        // Lists don't show the warnings of a story, and the app blurs covers without a rating
        contentRating: ContentRating.EVERYONE,
      })),
      metadata: hasNext && stories.length > 0 ? { page: page + 1 } : undefined,
    };
  }
}

// The name, and the IDs of stories and chapters, are the same as in Inkdex's extension. Entries that
// it leaves in a library can then open with this one, so don't change them.
export const RoyalRoad = new RoyalRoadExtension();
