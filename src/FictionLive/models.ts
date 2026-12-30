import { DiscoverSectionType, type JSONObject } from "@paperback/types";

export const DOMAIN = "https://fiction.live";

// The site asks for this moment when it wants everything up to now
export const END_OF_TIME = "9999999999999998";

export const RATINGS = [
  { id: "teen", title: "Teen" },
  { id: "mature", title: "Mature" },
  { id: "nsfw", title: "NSFW" },
  { id: "unrated", title: "Unrated" },
];

export const STATUSES = [
  { id: "active", title: "Ongoing" },
  { id: "finished", title: "Completed" },
  { id: "hiatus", title: "Hiatus" },
];

export const INTERACTIONS = [
  { id: "none", title: "None" },
  { id: "light", title: "Light" },
  { id: "medium", title: "Medium" },
  { id: "heavy", title: "Heavy" },
];

export const LENGTHS = ["Any", "Short", "Medium", "Long", "Epic"].map((id) => ({ id, title: id }));

export const SORTS = [
  { id: "hot", label: "Hot" },
  { id: "chapter", label: "Latest Chapter" },
  { id: "active", label: "Recently Active" },
  { id: "new", label: "Newest" },
  { id: "like", label: "Most Liked" },
  { id: "replies", label: "Most Replies" },
];

// How votes and reader posts are shown between the parts of a story
export const INPUT_STYLES = [
  { id: "compact", title: "Compact" },
  { id: "end", title: "Compact, Full at Chapter End" },
  { id: "full", title: "Full" },
  { id: "hidden", title: "Hidden" },
];

export const DISCOVER_SECTIONS = [
  { id: "hot", title: "Hot", type: DiscoverSectionType.prominentCarousel, sort: "hot" },
  {
    id: "chapter",
    title: "Latest Chapters",
    type: DiscoverSectionType.simpleCarousel,
    sort: "chapter",
  },
  { id: "new", title: "New Stories", type: DiscoverSectionType.simpleCarousel, sort: "new" },
  { id: "like", title: "Most Liked", type: DiscoverSectionType.simpleCarousel, sort: "like" },
  {
    id: "finished",
    title: "Completed Stories",
    type: DiscoverSectionType.simpleCarousel,
    sort: "like",
    statuses: ["finished"],
  },
];

export type PageMetadata = { page: number };

export interface SearchMetadata extends JSONObject {
  author?: string;
  ratings?: string[];
  statuses?: string[];
  length?: string;
  interactions?: string[];
}

// The parts of the site's data that are used. Nearly everything in it can be missing.
export interface StoryNode {
  _id: string;
  /** What it is: "story" for stories */
  nt?: string;
  t?: string;
  u?: { n?: string; _id?: string }[];
  /** Summary, and the text above the first chapter */
  d?: string;
  b?: string;
  i?: string[];
  nsfwCover?: boolean;
  ta?: string[];
  spoilerTags?: string[];
  storyStatus?: string;
  contentRating?: string;
  w?: number;
  likeCount?: number;
  rInput?: string;
  rInteract?: string;
  isLive?: boolean;
  /** The moments that chapters start at */
  bm?: { id: string; title: string; ct: number }[];
  multiRoute?: boolean;
}

export interface Route {
  _id: string;
  t?: string | null;
}

/** One post of a story */
export interface Chunk {
  /** The moment it was posted, which is different for every post of a story */
  ct?: number;
  nt?: string;
  /** Title, for a post that starts a chapter */
  t?: string;
  b?: string;
  choices?: string[];
  /** One option, several options, or what a reader wrote */
  votes?: Record<string, unknown>;
  xOut?: (string | number)[];
  dice?: Record<string, string | null>;
}
