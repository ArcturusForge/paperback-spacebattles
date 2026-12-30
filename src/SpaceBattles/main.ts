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

import { getExtraCategories, SearchForm, SettingsForm } from "./forms";
import {
  BROWSE_SORTS,
  DISCOVER_SECTIONS,
  DOMAIN,
  MAIN_CATEGORY,
  POPULAR_TAGS,
  QUESTS_PATH,
  READER_POSTS_PER_PAGE,
  SEARCH_SORTS,
  STORIES_NODE,
  STORIES_PATH,
  THREADMARKS_PER_PAGE,
  type PageMetadata,
  type ParsedThreadmark,
  type SearchMetadata,
} from "./models";
import {
  cookieStorage,
  getCachedPage,
  headerInterceptor,
  HttpError,
  makeRequest,
  rateLimiter,
} from "./network";
import {
  parseCategories,
  parseChapter,
  parseMangaDetails,
  parseSearchToken,
  parseThreadList,
  parseThreadmarks,
} from "./parsers";
import type pbconfig from "./pbconfig";

type PostThreadmark = Extract<ParsedThreadmark, { type: "post" }>;

const splitTags = (tags: string | undefined): string[] =>
  (tags ?? "")
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);

// A category other than the main story is its own title, such as "1234-c4" for the sidestories of
// thread 1234. Paperback can't group chapters, but it can link titles to each other.
const parseMangaId = (mangaId: string): { threadId: string; categoryId?: string } => {
  const [threadId = mangaId, categoryId] = mangaId.split("-c");
  return { threadId, categoryId };
};

const formEncode = (fields: [string, string][]): string =>
  fields.map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join("&");

export class SpaceBattlesExtension implements ExtensionImpl<typeof pbconfig> {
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
    return [
      ...DISCOVER_SECTIONS.map(({ id, title, type }) => ({ id, title, type })),
      { id: "tags", title: "Popular Tags", type: DiscoverSectionType.genres },
    ];
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata: PageMetadata | undefined,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    if (section.id === "tags") {
      return {
        items: POPULAR_TAGS.map((tag) => ({
          type: "genresCarouselItem",
          name: tag,
          searchQuery: { title: "", metadata: { tags: tag } },
        })),
      };
    }

    const path = DISCOVER_SECTIONS.find(({ id }) => id === section.id)?.path;
    if (!path) throw new Error(`Unknown section ${section.id}`);

    const url = metadata?.url ?? `${DOMAIN}${path}`;
    const { items, nextUrl } = parseThreadList(await makeRequest({ url, method: "GET" }));

    return {
      items: items.map(({ mangaId, title, imageUrl, subtitle }) => ({
        type:
          section.type === DiscoverSectionType.prominentCarousel
            ? "prominentCarouselItem"
            : "simpleCarouselItem",
        mangaId,
        title,
        imageUrl,
        subtitle,
      })),
      metadata: nextUrl ? { url: nextUrl } : undefined,
    };
  }

  async getAdvancedSearchForm(query: SearchQuery<SearchMetadata>): Promise<AdvancedSearchForm> {
    return new SearchForm(query.metadata);
  }

  async getSortingOptions(query: SearchQuery<SearchMetadata>): Promise<SortingOption[]> {
    return query.title.trim() ? SEARCH_SORTS : BROWSE_SORTS;
  }

  async getSearchResults(
    query: SearchQuery<SearchMetadata>,
    metadata: PageMetadata | undefined,
    sortingOption: SortingOption | undefined,
  ): Promise<PagedResults<SearchResultItem>> {
    const title = query.title.trim();
    const filters = query.metadata ?? {};
    const author = filters.author?.trim() ?? "";
    const isQuests = filters.section === "quests";

    // A pasted link opens that thread
    const threadId = title.match(/spacebattles\.com\/threads\/(?:[^/?#\s]*\.)?(\d+)/i)?.[1];
    if (threadId) {
      const { mangaInfo } = await this.getMangaDetails(threadId);
      return {
        items: [
          { mangaId: threadId, title: mangaInfo.primaryTitle, imageUrl: mangaInfo.thumbnailUrl },
        ],
      };
    }

    let request: Request;
    if (metadata) {
      request = { url: metadata.url, method: "GET" };
    } else if (title) {
      const token = parseSearchToken(
        await makeRequest({ url: `${DOMAIN}/search/?type=post`, method: "GET" }),
      );
      const order = SEARCH_SORTS.find(({ id }) => id === sortingOption?.id)?.id ?? "relevance";
      const fields: [string, string][] = [
        ["keywords", title],
        ["c[title_only]", "1"],
        ["search_type", "post"],
        ["grouped", "1"],
        ["order", order],
      ];
      if (!isQuests) fields.push(["c[nodes][]", STORIES_NODE], ["c[child_nodes]", "1"]);
      if (author) fields.push(["c[users]", author]);
      if (filters.tags?.trim()) fields.push(["c[tags]", splitTags(filters.tags).join(", ")]);
      fields.push(["_xfToken", token]);
      request = {
        url: `${DOMAIN}/search/search`,
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: formEncode(fields),
      };
    } else {
      const order = BROWSE_SORTS.find(({ id }) => id === sortingOption?.id)?.id ?? "last_threadmark";
      const fields: [string, string][] = [
        ["order", order],
        ["direction", "desc"],
        ...splitTags(filters.tags).map((tag, i): [string, string] => [`tags[${i}]`, tag]),
        ...splitTags(filters.excludedTags).map((tag, i): [string, string] => [
          `excludeTags[${i}]`,
          tag,
        ]),
      ];
      if (author) fields.push(["starter", author]);
      const minWords = filters.minWords?.replace(/\D/g, "");
      const maxWords = filters.maxWords?.replace(/\D/g, "");
      if (minWords) fields.push(["min_word_count", minWords]);
      if (maxWords) fields.push(["max_word_count", maxWords]);
      request = {
        url: `${DOMAIN}${isQuests ? QUESTS_PATH : STORIES_PATH}?${formEncode(fields)}`,
        method: "GET",
      };
    }

    const { items: found, nextUrl } = parseThreadList(await makeRequest(request));

    // The site ignores the author when it doesn't know the name, and lists everything instead
    const items = found.filter(
      (item) => !author || !item.author || item.author.toLowerCase() === author.toLowerCase(),
    );
    if (found.length > 0 && items.length === 0) {
      throw new Error(`No author named "${author}" found. It has to be their exact SpaceBattles name.`);
    }

    return {
      // The site search covers every forum when it isn't limited to stories
      items: items
        .filter((item) => !title || !isQuests || item.isQuest)
        .map(({ mangaId, title, imageUrl, subtitle }) => ({ mangaId, title, imageUrl, subtitle })),
      metadata: nextUrl ? { url: nextUrl } : undefined,
    };
  }

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const { threadId, categoryId } = parseMangaId(mangaId);
    const shareUrl = `${DOMAIN}/threads/${threadId}/`;
    const body = await makeRequest({ url: shareUrl, method: "GET" });
    const info = parseMangaDetails(body);
    const { categories } = parseCategories(body);
    const current = categories.find(({ id }) => id === categoryId);

    const views = categories
      .filter(({ id }) => id !== (categoryId ?? MAIN_CATEGORY))
      .sort((a, b) => Number(a.id) - Number(b.id))
      .map(({ id, name }) => ({
        id: id === MAIN_CATEGORY ? threadId : `${threadId}-c${id}`,
        title: id === MAIN_CATEGORY ? "Main Story" : name,
        imageUrl: info.thumbnailUrl,
      }));

    return {
      mangaId,
      mangaInfo: {
        ...info,
        primaryTitle: current ? `${info.primaryTitle} (${current.name})` : info.primaryTitle,
        shareUrl,
        extras: [
          ...(views.length > 0
            ? [
                {
                  type: "relation" as const,
                  id: "views",
                  title: "Also in this thread",
                  items: views,
                },
              ]
            : []),
          ...(info.extras ?? []),
        ],
      },
    };
  }

  async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
    const { threadId, categoryId = MAIN_CATEGORY } = parseMangaId(sourceManga.mangaId);
    const { categories, firstPostId } = parseCategories(
      await makeRequest({ url: `${DOMAIN}/threads/${threadId}/`, method: "GET" }),
    );

    const extras = categoryId === MAIN_CATEGORY ? getExtraCategories() : [];
    const wanted = categories
      .filter(({ id, name }) => id === categoryId || extras.includes(name.toLowerCase().replace(/\s+/g, "-")))
      .sort((a, b) => Number(a.id) - Number(b.id));

    const chapters: Chapter[] = [];
    const seen = new Set<string>();
    for (const category of wanted) {
      const isMain = category.id === categoryId;
      const threadmarks = await this.getThreadmarks(category.url);

      threadmarks.forEach(({ postId, title, publishDate }, index) => {
        // A post can be in several categories
        if (seen.has(postId)) return;
        seen.add(postId);

        chapters.push({
          chapterId: postId,
          sourceManga,
          langCode: "en",
          chapNum: index + 1,
          // A fixed volume per category keeps the numbers of extra chapters from clashing with, or
          // shifting because of, the main story
          volume: isMain ? 0 : Number(category.id),
          title: isMain ? title : `${category.name}: ${title}`,
          publishDate,
          sortingIndex: chapters.length,
          additionalInfo: { category: category.id, index: String(index) },
        });
      });
    }

    // Older threads and one-shots may have no threadmarks
    if (chapters.length === 0) {
      if (categoryId !== MAIN_CATEGORY) throw new Error("This thread no longer has this category");
      if (!firstPostId) throw new Error("No threadmarks or posts found in this thread");
      chapters.push({
        chapterId: firstPostId,
        sourceManga,
        langCode: "en",
        chapNum: 1,
        volume: 0,
        title: "First Post",
        sortingIndex: 0,
      });
    }

    return chapters;
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const { chapterId, additionalInfo } = chapter;
    const mangaId = chapter.sourceManga.mangaId;

    const urls: string[] = [];
    if (additionalInfo?.["index"] !== undefined) {
      // Reader mode only shows threadmarked posts. A page can hold one more or less than ten of
      // them, so the pages next to the expected one are tried as well.
      const page = Math.floor(Number(additionalInfo["index"]) / READER_POSTS_PER_PAGE) + 1;
      for (const number of [page, page + 1, page - 1]) {
        if (number < 1) continue;
        urls.push(
          `${DOMAIN}/threads/${parseMangaId(mangaId).threadId}/reader/page-${number}?threadmark_category=${additionalInfo["category"] ?? MAIN_CATEGORY}`,
        );
      }
    }
    urls.push(`${DOMAIN}/posts/${chapterId}/`);

    for (const url of urls) {
      let body: string;
      try {
        body = await getCachedPage(url);
      } catch (error) {
        if (error instanceof HttpError && error.status === 404) continue;
        throw error;
      }
      const html = parseChapter(body, chapterId, chapter.title);
      if (html) return { id: chapterId, mangaId, type: "html", html };
    }

    throw new Error(`Post ${chapterId} was not found. It may have been moved or deleted.`);
  }

  private async getThreadmarks(categoryUrl: string): Promise<PostThreadmark[]> {
    const separator = categoryUrl.includes("?") ? "&" : "?";
    const threadmarks: PostThreadmark[] = [];
    const visited = new Set<string>();

    const load = async (url: string): Promise<void> => {
      if (visited.has(url)) return;
      visited.add(url);

      const { items, nextUrl } = parseThreadmarks(await makeRequest({ url, method: "GET" }));
      for (const item of items) {
        if (item.type === "more") await load(item.url);
        else threadmarks.push(item);
      }
      if (nextUrl) await load(nextUrl);
    };
    await load(`${categoryUrl}${separator}per_page=${THREADMARKS_PER_PAGE}`);

    return threadmarks;
  }
}

export const SpaceBattles = new SpaceBattlesExtension();
