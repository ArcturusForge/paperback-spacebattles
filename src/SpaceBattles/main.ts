import { DiscoverSectionType } from "@paperback/types";

import { XenForoExtension } from "../shared/xenforo/extension";

export const SpaceBattles = new XenForoExtension({
  id: "SpaceBattles",
  name: "SpaceBattles",
  domain: "https://forums.spacebattles.com",
  forums: [
    { id: "stories", title: "Stories", path: "/forums/creative-writing.18/", node: "18" },
    { id: "quests", title: "Quests", path: "/forums/quests.240/", node: "240" },
  ],
  sections: [
    {
      id: "updated",
      title: "Recently Updated Stories",
      type: DiscoverSectionType.simpleCarousel,
      forum: "stories",
      query: "order=last_threadmark&direction=desc",
    },
    {
      id: "trending",
      title: "Most Watched, Active This Week",
      type: DiscoverSectionType.prominentCarousel,
      forum: "stories",
      query: "order=watchers&direction=desc&last_days=7",
    },
    {
      id: "quests",
      title: "Recently Updated Quests",
      type: DiscoverSectionType.simpleCarousel,
      forum: "quests",
      query: "order=last_threadmark&direction=desc",
    },
    {
      id: "original",
      title: "Original Fiction",
      type: DiscoverSectionType.simpleCarousel,
      forum: "stories",
      query: "order=last_threadmark&direction=desc&nodes%5B0%5D=48",
    },
    {
      id: "worm",
      title: "Worm",
      type: DiscoverSectionType.simpleCarousel,
      forum: "stories",
      query: "order=last_threadmark&direction=desc&nodes%5B0%5D=115",
    },
    {
      id: "watched",
      title: "Most Watched of All Time",
      type: DiscoverSectionType.simpleCarousel,
      forum: "stories",
      query: "order=watchers&direction=desc",
    },
  ],
  tags: [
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
  ],
  cookiePrefix: "xf_",
  readerPostsPerPage: 10,
  extendedFilters: true,
});
