# ArcturusForge Extensions

Text story extensions for Paperback 0.9. They are unofficial and not connected to Paperback or to the sites.

| Extension | Site | Notes |
| --- | --- | --- |
| SpaceBattles | forums.spacebattles.com | Stories and quests |
| Sufficient Velocity | forums.sufficientvelocity.com | Stories and quests |
| Questionable Questing | forum.questionablequesting.com | Adult. NSFW forums need an account |
| Royal Road | royalroad.com | Web novels. The hidden anti-theft notices in chapters are left out |
| Fiction.live | fiction.live | Interactive stories. Votes and reader posts can be compact, full or hidden |

## Install

Open this page on your phone and tap **Add Repository to Paperback**:

https://arcturusforge.github.io/paperback-spacebattles/0.9/stable/

The repository keeps its first name, because renaming it would break that address.

## What they do

- Threadmarks, or chapter marks on Fiction.live, become chapters. Replies and signatures are left out.
- Sidestories, appendices and routes open from a story's page as separate titles.
- On Fiction.live, text that is added to a chapter after you opened it is listed as a new entry.
- Tap the author on a story's page to see their other stories.
- Paste a link into the search to open that story.
- The search filters and sort orders of the forums are read from the forums themselves.
- Logging in is optional and happens on the site's own page.

## Development

Requires Node.js 24. Run `npm install`, then `npm run serve` to test on a phone in the same network. Pushing to `main` publishes the extensions.

- `src/shared/xenforo` reads any XenForo forum with the threadmarks add-on. To add a forum, copy the folder of an existing one and change its `main.ts` and `pbconfig.ts`.
- `src/shared` holds what every extension uses, such as requests and the conversion to XHTML.
- Raise `version` in an extension's `pbconfig.ts` with every release, also after a change in `src/shared`. Paperback won't offer the update otherwise.

## Credits

The structure follows the [Inkdex](https://github.com/inkdex) extension template. Details of the sites come from [FanFicFare](https://github.com/JimmXinu/FanFicFare), [ficlivedl](https://github.com/alethiophile/ficlivedl) and [lncrawl](https://github.com/lncrawl/sources). Licensed under AGPL-3.0-or-later.
