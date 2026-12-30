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
  type ExtensionInfo,
  type Form,
  type PagedResults,
  type Request,
  type SearchQuery,
  type SearchResultItem,
  type SortingOption,
  type SourceIntents,
  type SourceManga,
} from "@paperback/types";

import {
  cookieStorage,
  getCachedPage,
  headerInterceptor,
  HttpError,
  makeRequest,
  rateLimiter,
} from "../network";
import { absoluteUrl, decodeId, encodeId, formEncode, setSite } from "../site";
import { coverInterceptor, findCover, saveCover } from "./covers";
import {
  AUTHOR,
  fillForm,
  filterQuery,
  findTags,
  getFilterForm,
  parseFilterForm,
  toSearchFields,
  type FilterForm,
} from "./filters";
import {
  getDefaultRatings,
  getExtraCategories,
  isLoggedIn,
  SearchForm,
  SettingsForm,
} from "./forms";
import {
  MAIN_CATEGORY,
  SEARCH_SORTS,
  THREADMARKS_PER_PAGE,
  type Forum,
  type ListKind,
  type PageMetadata,
  type ParsedThread,
  type ParsedThreadmark,
  type SearchMetadata,
  type XenForoSite,
} from "./models";
import {
  parseCategories,
  parseChapter,
  parseMangaDetails,
  parseSearchToken,
  parseThreadList,
  parseThreadmarks,
} from "./parsers";

const DEFAULT_SORT = "last_threadmark";

type PostThreadmark = Extract<ParsedThreadmark, { type: "post" }>;

// A category other than the main story is its own title, such as "1234-c4" for the sidestories of
// thread 1234. Paperback can't group chapters, but it can link titles to each other.
const parseMangaId = (mangaId: string): { threadId: string; categoryId?: string } => {
  const [threadId = mangaId, categoryId] = mangaId.split("-c");
  return { threadId, categoryId };
};

// Some sites name a category in the plural
const toCategoryId = (name: string): string =>
  name.toLowerCase().replace(/\s+/g, "-").replace(/^sidestories$/, "sidestory");

// Takes turns between the lists, so that every forum is seen on the first page
function interleave(lists: ParsedThread[][]): ParsedThread[] {
  const length = Math.max(0, ...lists.map((list) => list.length));
  const items = Array.from({ length }, (_, i) => lists.flatMap((list) => list[i] ?? [])).flat();
  return items.filter((item, i) => items.findIndex((x) => x.mangaId === item.mangaId) === i);
}

type Capabilities = ExtensionInfo & {
  capabilities: [
    SourceIntents.CHAPTER_PROVIDING,
    SourceIntents.CLOUDFLARE_BYPASS_PROVIDING,
    SourceIntents.DISCOVER_SECTION_PROVIDING,
    SourceIntents.SEARCH_RESULT_PROVIDING,
    SourceIntents.SETTINGS_FORM_PROVIDING,
  ];
};

/** Reads stories from a XenForo forum with the threadmarks add-on. */
export class XenForoExtension implements ExtensionImpl<Capabilities> {
  constructor(private readonly site: XenForoSite) {
    setSite(site);
  }

  async initialise(): Promise<void> {
    coverInterceptor.registerInterceptor();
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
    const loggedIn = isLoggedIn();
    return [
      ...this.site.sections
        .filter(({ forum }) => loggedIn || !this.getForum(forum).membersOnly)
        .map(({ id, title, type }) => ({ id, title, type })),
      { id: "tags", title: "Popular Tags", type: DiscoverSectionType.genres },
    ];
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata: PageMetadata | undefined,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    if (section.id === "tags") {
      return {
        items: this.site.tags.map((tag) => ({
          type: "genresCarouselItem",
          name: tag,
          contentRating: ContentRating.EVERYONE,
          searchQuery: { title: "", metadata: { tags: tag } },
        })),
      };
    }

    const config = this.site.sections.find(({ id }) => id === section.id);
    if (!config) throw new Error(`Unknown section ${section.id}`);

    const url =
      metadata?.urls[0] ??
      `${absoluteUrl((await this.resolveForum(this.getForum(config.forum))).path)}?${config.query}`;
    const { items, nextUrl } = parseThreadList(
      await makeRequest({ url, method: "GET" }),
      this.getForum(config.forum).rating ?? "sfw",
    );

    return {
      items: items.map(({ mangaId, title, imageUrl, subtitle, contentRating }) => ({
        type:
          section.type === DiscoverSectionType.prominentCarousel
            ? "prominentCarouselItem"
            : "simpleCarouselItem",
        mangaId,
        title,
        imageUrl,
        subtitle,
        contentRating,
      })),
      metadata: nextUrl ? { urls: [nextUrl] } : undefined,
    };
  }

  async getAdvancedSearchForm(query: SearchQuery<SearchMetadata>): Promise<AdvancedSearchForm> {
    const load = async (values: SearchMetadata | undefined): Promise<FilterForm> =>
      getFilterForm(await this.getFilterForum(values));
    return new SearchForm(query.metadata, await load(query.metadata), load);
  }

  async getSortingOptions(query: SearchQuery<SearchMetadata>): Promise<SortingOption[]> {
    if (query.title.trim()) return SEARCH_SORTS;

    const { sorts } = await getFilterForm(await this.getFilterForum(query.metadata));
    return sorts
      .map(({ value, title }) => ({ id: encodeId(value), label: title }))
      .sort((a, b) => Number(b.id === DEFAULT_SORT) - Number(a.id === DEFAULT_SORT));
  }

  async getSearchResults(
    query: SearchQuery<SearchMetadata>,
    metadata: PageMetadata | undefined,
    sortingOption: SortingOption | undefined,
  ): Promise<PagedResults<SearchResultItem>> {
    const title = query.title.trim();
    const filters = query.metadata ?? {};
    // A pasted link opens that thread
    const host = this.site.domain.split(".").slice(-2).join(".");
    const threadId = title.match(/\/threads\/(?:[^/?#\s]*\.)?(\d+)/i)?.[1];
    if (threadId && title.toLowerCase().includes(host)) {
      const { mangaInfo } = await this.getMangaDetails(threadId);
      return {
        items: [
          {
            mangaId: threadId,
            title: mangaInfo.primaryTitle,
            imageUrl: mangaInfo.thumbnailUrl,
            contentRating: mangaInfo.contentRating,
          },
        ],
      };
    }

    const author = decodeId(filters.author ?? "");
    const forums = this.getForums(filters);
    const searchKind: ListKind = forums.some(({ rating }) => rating === "nsfw") ? "mixed" : "sfw";
    let kinds: ListKind[];
    let pages: string[];
    if (metadata) {
      kinds = metadata.urls.map((url) =>
        url.includes("/forums/nsfw-") ? "nsfw" : url.includes("/forums/") ? "sfw" : searchKind,
      );
      pages = await Promise.all(metadata.urls.map((url) => makeRequest({ url, method: "GET" })));
    } else if (title) {
      kinds = [searchKind];
      pages = [await this.searchByTitle(title, filters, sortingOption)];
    } else {
      const sort = sortingOption ? decodeId(sortingOption.id) : DEFAULT_SORT;
      kinds = forums.map(({ rating }) => rating ?? "sfw");
      pages = await Promise.all(
        forums.map((forum) => this.browseForum(forum, filters, sort)),
      );
    }

    const lists = pages.map((page, i) => parseThreadList(page, kinds[i] ?? searchKind));
    const found = interleave(lists.map(({ items }) => items));

    // The site ignores the author when it doesn't know the name, and lists everything instead
    const items = found.filter(
      (item) => !author || !item.author || item.author.toLowerCase() === author.toLowerCase(),
    );
    if (found.length > 0 && items.length === 0) {
      throw new Error(
        `No author named "${author}" found. It has to be their exact ${this.site.name} name.`,
      );
    }

    const urls = lists.flatMap(({ nextUrl }) => nextUrl ?? []);
    return {
      items: items.map(({ mangaId, title, imageUrl, subtitle, contentRating }) => ({
        mangaId,
        title,
        imageUrl,
        subtitle,
        contentRating,
      })),
      metadata: urls.length > 0 ? { urls } : undefined,
    };
  }

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const { threadId, categoryId } = parseMangaId(mangaId);
    const shareUrl = `${this.site.domain}/threads/${threadId}/`;
    const body = await makeRequest({ url: shareUrl, method: "GET" });
    saveCover(threadId, findCover(body));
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
      await makeRequest({ url: `${this.site.domain}/threads/${threadId}/`, method: "GET" }),
    );

    const extras = categoryId === MAIN_CATEGORY ? getExtraCategories() : [];
    const wanted = categories
      .filter(({ id, name }) => id === categoryId || extras.includes(toCategoryId(name)))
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
      // Reader mode only shows threadmarked posts. A page can hold one more or less than usual,
      // so the pages next to the expected one are tried as well.
      const page = Math.floor(Number(additionalInfo["index"]) / this.site.readerPostsPerPage) + 1;
      for (const number of [page, page + 1, page - 1]) {
        if (number < 1) continue;
        urls.push(
          `${this.site.domain}/threads/${parseMangaId(mangaId).threadId}/reader/page-${number}?threadmark_category=${additionalInfo["category"] ?? MAIN_CATEGORY}`,
        );
      }
    }
    urls.push(
      `${this.site.domain}/posts/${chapterId}/show`,
      `${this.site.domain}/posts/${chapterId}/`,
    );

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

  private getForum(id: string | undefined): Forum {
    return this.site.forums.find((forum) => forum.id === id) ?? this.site.forums[0];
  }

  private getForums(filters: SearchMetadata | undefined): Forum[] {
    const section = filters?.section ?? this.site.forums[0].section;
    const ratings = filters?.ratings ?? getDefaultRatings();
    const forums = this.site.forums.filter(
      (forum) => forum.section === section && (!forum.rating || ratings.includes(forum.rating)),
    );
    return forums.length > 0 ? forums : [this.site.forums[0]];
  }

  // The forum whose filters are shown
  private async getFilterForum(filters: SearchMetadata | undefined): Promise<Forum> {
    const forum = this.getForums(filters)[0] ?? this.site.forums[0];
    try {
      return await this.resolveForum(forum);
    } catch {
      // Members only. The filters of the open forum are nearly the same.
      return this.site.forums.find(({ section, node }) => section === forum.section && node) ?? forum;
    }
  }

  private getChosen(form: FilterForm, filters: SearchMetadata): Record<string, string[]> {
    const chosen = { ...filters.filters };
    const author = decodeId(filters.author ?? "");
    if (author) chosen[AUTHOR] = [author];
    const tags = findTags(form);
    if (tags && filters.tags?.trim()) chosen[tags.name] = [filters.tags];
    return chosen;
  }

  private async browseForum(
    unresolved: Forum,
    filters: SearchMetadata,
    sort: string,
  ): Promise<string> {
    const forum = await this.resolveForum(unresolved);
    const form = await getFilterForm(forum);
    const chosen = this.getChosen(form, filters);

    const url = absoluteUrl(forum.path);
    const isPlain = Object.keys(filters.filters ?? {}).length === 0;
    if (isPlain || !form.action) {
      const query = formEncode(filterQuery(form, chosen, sort));
      return makeRequest({ url: `${url}?${query}`, method: "GET" });
    }

    // Sent the way the site's own form does it, so that every filter works like it does there
    return makeRequest(
      {
        url: form.action,
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: formEncode(fillForm(form, chosen, sort)),
      },
      `${url}filters`,
    );
  }

  private async searchByTitle(
    title: string,
    filters: SearchMetadata,
    sortingOption: SortingOption | undefined,
  ): Promise<string> {
    const searchUrl = `${this.site.domain}/search/?type=post`;
    const searchPage = await makeRequest({ url: searchUrl, method: "GET" });
    const order = SEARCH_SORTS.find(({ id }) => id === sortingOption?.id)?.id ?? "relevance";

    const forums = await Promise.all(
      this.getForums(filters).map((forum) => this.resolveForum(forum)),
    );
    const form = await getFilterForm(forums[0] ?? this.site.forums[0]);

    const fields: [string, string][] = [
      ["keywords", title],
      ["c[title_only]", "1"],
      ["search_type", "post"],
      ["grouped", "1"],
      ["order", order],
      ...forums.flatMap(({ node }): [string, string][] => (node ? [["c[nodes][]", node]] : [])),
      ["c[child_nodes]", "1"],
      ...toSearchFields(
        form,
        this.getChosen(form, filters),
        parseFilterForm(searchPage, "c[title_only]"),
      ),
      ["_xfToken", parseSearchToken(searchPage)],
    ];
    return makeRequest(
      {
        url: `${this.site.domain}/search/search`,
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: formEncode(fields),
      },
      searchUrl,
    );
  }

  // A forum without a node has a pattern as its path, which is looked up on the front page
  private async resolveForum(forum: Forum): Promise<Forum> {
    if (forum.node) return forum;

    const body = await getCachedPage(`${this.site.domain}/`);
    const match = body.match(new RegExp(`${forum.path}[^"/?#]*\\.(\\d+)/`));
    if (!match) {
      throw new Error(
        `${this.site.name} doesn't show ${forum.title} to you. Log in from this extension's settings.`,
      );
    }
    return { ...forum, path: match[0], node: match[1] };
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
