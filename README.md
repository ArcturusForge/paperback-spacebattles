# SpaceBattles for Paperback

A Paperback 0.9 extension for reading stories and quests from [SpaceBattles](https://forums.spacebattles.com). It is unofficial and not connected to SpaceBattles or Paperback.

- Threadmarks become chapters. Sidestories, apocrypha and other categories open from a story's page as separate titles, or can be merged into the chapter list in the settings.
- Only the story post is shown, without replies, signatures or forum controls.
- Browse by latest chapter or watchers, and filter by author, tag or word count. Tap the author on a story's page to see their other stories.
- Search by title, or paste a thread link to open it.
- Logging in is optional and happens on the SpaceBattles page itself.

## Publish

1. Push this project to the `main` branch of a **public** GitHub repository named `paperback-spacebattles`.
2. Wait for **Build and publish** to finish under **Actions**.
3. In **Settings > Pages**, choose **Deploy from a branch**, then `gh-pages` and `/ (root)`.

With another account or repository name, also change `FALLBACK_COVER` in `src/SpaceBattles/models.ts`.

## Install

Add this repository under extensions in Paperback 0.9:

    https://arcturusforge.github.io/paperback-spacebattles/0.9/stable

## Change it

Requires Node.js 24. Run `npm install`, then `npm run serve` to test on a phone in the same network. Raise `version` in `src/SpaceBattles/pbconfig.ts` with every release, or Paperback won't offer the update.

## Credits

The structure follows the [Inkdex](https://github.com/inkdex) extension template. Details of the forum's pages come from [FanFicFare](https://github.com/JimmXinu/FanFicFare). Licensed under AGPL-3.0-or-later.
