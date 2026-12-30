import { DiscoverSectionType } from "@paperback/types";

import { XenForoExtension } from "../shared/xenforo/extension";

export const SufficientVelocity = new XenForoExtension({
  id: "SufficientVelocity",
  name: "Sufficient Velocity",
  domain: "https://forums.sufficientvelocity.com",
  forums: [
    {
      id: "stories",
      section: "stories",
      title: "Stories",
      path: "/forums/user-fiction.2/",
      node: "2",
    },
    {
      id: "quests",
      section: "quests",
      title: "Quests",
      path: "/forums/quests.29/",
      node: "29",
    },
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
      id: "quests",
      title: "Recently Updated Quests",
      type: DiscoverSectionType.prominentCarousel,
      forum: "quests",
      query: "order=last_threadmark&direction=desc",
    },
    {
      id: "trending",
      title: "Most Viewed Stories, Active This Week",
      type: DiscoverSectionType.simpleCarousel,
      forum: "stories",
      query: "order=view_count&direction=desc&last_days=7",
    },
    {
      id: "trending-quests",
      title: "Most Viewed Quests, Active This Week",
      type: DiscoverSectionType.simpleCarousel,
      forum: "quests",
      query: "order=view_count&direction=desc&last_days=7",
    },
    {
      id: "worm",
      title: "Worm",
      type: DiscoverSectionType.simpleCarousel,
      forum: "stories",
      query: "order=last_threadmark&direction=desc&nodes%5B0%5D=94",
    },
  ],
  tags: [
    "self insert",
    "fantasy",
    "action",
    "adventure",
    "science fiction",
    "alternate history",
    "superhero",
    "urban fantasy",
    "original",
    "worm",
    "rwby",
    "warhammer 40k",
    "warhammer fantasy",
    "star wars",
    "naruto",
    "a song of ice and fire",
  ],
  cookiePrefix: "xen_",
  readerPostsPerPage: 10,
});
