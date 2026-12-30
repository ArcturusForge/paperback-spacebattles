import type { DiscoverSection, JSONObject } from "@paperback/types";

import { getSite, type Site } from "../site";

export interface Forum {
  id: string;
  title: string;
  path: string;
  /** For the site search. Left out when it isn't known, and then read from the front page. */
  node?: string;
  /** Hidden until the user logs in, because the site refuses guests */
  membersOnly?: boolean;
}

export interface XenForoSite extends Site {
  forums: [Forum, ...Forum[]];
  sections: (Pick<DiscoverSection, "id" | "title" | "type"> & {
    forum: string;
    query: string;
  })[];
  tags: string[];
  /** What the site puts in front of its cookie names */
  cookiePrefix: string;
  readerPostsPerPage: number;
  /** Whether forum lists can leave out tags, limit the word count, and sort by watchers */
  extendedFilters: boolean;
}

export const getXenForoSite = (): XenForoSite => getSite() as XenForoSite;

export const THREADMARKS_PER_PAGE = 200;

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

export const BROWSE_SORTS = [
  { id: "last_threadmark", label: "Latest Chapter" },
  { id: "post_date", label: "Newest Thread" },
  { id: "reply_count", label: "Replies" },
  { id: "view_count", label: "Views" },
];

export const EXTENDED_SORTS = [{ id: "watchers", label: "Watchers" }, ...BROWSE_SORTS];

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
