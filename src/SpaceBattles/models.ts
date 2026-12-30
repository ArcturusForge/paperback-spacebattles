import { DiscoverSectionType, type JSONObject } from "@paperback/types";

export const DOMAIN = "https://forums.spacebattles.com";
export const STORIES_PATH = "/forums/creative-writing.18/";
export const QUESTS_PATH = "/library/quests/";
export const STORIES_NODE = "18";

// Threads often have no picture, but Paperback always needs a cover.
export const FALLBACK_COVER =
  "https://raw.githubusercontent.com/ArcturusForge/paperback-spacebattles/main/src/SpaceBattles/static/cover.png";

export const THREADMARKS_PER_PAGE = 200;
export const READER_POSTS_PER_PAGE = 10;

// The site's main threadmark category. It is always loaded; the others are optional.
export const MAIN_CATEGORY = "1";

// Matched by name, because that is what the thread page shows. Paperback rejects IDs with spaces.
export const EXTRA_CATEGORIES = [
  { id: "sidestory", title: "Sidestory" },
  { id: "apocrypha", title: "Apocrypha" },
  { id: "media", title: "Media" },
  { id: "informational", title: "Informational" },
  { id: "staff-post", title: "Staff Post" },
];

export const DISCOVER_SECTIONS = [
  {
    id: "updated",
    title: "Recently Updated Stories",
    type: DiscoverSectionType.simpleCarousel,
    path: `${STORIES_PATH}?order=last_threadmark&direction=desc`,
  },
  {
    id: "trending",
    title: "Most Watched, Active This Week",
    type: DiscoverSectionType.prominentCarousel,
    path: `${STORIES_PATH}?order=watchers&direction=desc&last_days=7`,
  },
  {
    id: "quests",
    title: "Quests",
    type: DiscoverSectionType.simpleCarousel,
    path: QUESTS_PATH,
  },
  {
    id: "original",
    title: "Original Fiction",
    type: DiscoverSectionType.simpleCarousel,
    path: `${STORIES_PATH}?order=last_threadmark&direction=desc&nodes%5B0%5D=48`,
  },
  {
    id: "worm",
    title: "Worm",
    type: DiscoverSectionType.simpleCarousel,
    path: `${STORIES_PATH}?order=last_threadmark&direction=desc&nodes%5B0%5D=115`,
  },
  {
    id: "watched",
    title: "Most Watched of All Time",
    type: DiscoverSectionType.simpleCarousel,
    path: `${STORIES_PATH}?order=watchers&direction=desc`,
  },
];

export const POPULAR_TAGS = [
  "self insert",
  "adventure",
  "action-adventure",
  "fantasy",
  "science fiction",
  "comedy",
  "crack",
  "cyoa",
  "horror",
  "alternate universe",
  "original",
  "worm",
  "warhammer 40k",
  "rwby",
  "a song of ice and fire",
  "star wars",
  "battletech",
];

export const BROWSE_SORTS = [
  { id: "last_threadmark", label: "Latest Chapter" },
  { id: "watchers", label: "Watchers" },
  { id: "post_date", label: "Newest Thread" },
  { id: "reply_count", label: "Replies" },
  { id: "view_count", label: "Views" },
];

export const SEARCH_SORTS = [
  { id: "relevance", label: "Relevance" },
  { id: "date", label: "Date" },
  { id: "replies", label: "Replies" },
];

export type PageMetadata = { url: string };

export interface SearchMetadata extends JSONObject {
  section?: string;
  author?: string;
  tags?: string;
  excludedTags?: string;
  minWords?: string;
  maxWords?: string;
}

export type ParsedThread = {
  mangaId: string;
  title: string;
  imageUrl: string;
  subtitle?: string;
  author?: string;
};

export type ParsedCategory = { id: string; name: string; url: string };

export type ParsedThreadmark =
  | { type: "post"; postId: string; title: string; publishDate?: Date }
  // The site collapses long lists; this is where the hidden part is loaded from.
  | { type: "more"; url: string };
