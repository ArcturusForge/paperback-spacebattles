import type { ContentRating, DiscoverSection, JSONObject } from "@paperback/types";

import { getSite, type Site } from "../site";

export interface Forum {
  id: string;
  title: string;
  path: string;
  /** For the site search. Left out when it isn't known, and then read from the front page. */
  node?: string;
  /** For sites that split their stories by rating. */
  rating?: "sfw" | "nsfw";
  /** What the forum is for. Forums with the same section only differ in rating. */
  section: string;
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

export const RATINGS = [
  { id: "sfw", title: "SFW" },
  { id: "nsfw", title: "NSFW" },
];

export const SEARCH_SORTS = [
  { id: "relevance", label: "Relevance" },
  { id: "date", label: "Date" },
  { id: "replies", label: "Replies" },
];

/** More than one when several forums are shown together */
export type PageMetadata = { urls: string[] };

export interface SearchMetadata extends JSONObject {
  section?: string;
  ratings?: string[];
  /** These two are apart from the other filters, because title pages and popular tags set them */
  author?: string;
  tags?: string;
  /** By the name of the site's field */
  filters?: Record<string, string[]>;
}

export type ParsedThread = {
  mangaId: string;
  title: string;
  imageUrl: string;
  subtitle?: string;
  author?: string;
  contentRating: ContentRating;
};

/** Whether a list is from an NSFW forum, or can have stories from both kinds */
export type ListKind = "sfw" | "nsfw" | "mixed";

export type ParsedCategory = { id: string; name: string; url: string };

export type ParsedThreadmark =
  | { type: "post"; postId: string; title: string; publishDate?: Date }
  // The site collapses long lists; this is where the hidden part is loaded from.
  | { type: "more"; url: string };
