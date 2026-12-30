import { PaperbackInterceptor, type Request, type Response } from "@paperback/types";

import { makeRequest } from "../network";
import { absoluteUrl, getSite } from "../site";

// Forum lists only have the picture of the author. The cover of a story is on its own page, so it
// is looked up when the app loads the picture, which it only does for stories that are on screen.
const MARKER = "pbcover";
const DAY = 24 * 60 * 60 * 1000;
const MAX_COVERS = 2000;

// The time, and the address if the story has a cover
type StoredCover = [number, string?];

export function getLoadCovers(): boolean {
  return (Application.getState("loadCovers") as boolean | undefined) ?? true;
}

export function setLoadCovers(value: boolean): void {
  Application.setState(value, "loadCovers");
}

/** Marks a picture from a list, so that it is replaced by the cover. It still works by itself. */
export function markCover(threadId: string, picture: string): string {
  if (!getLoadCovers() || picture.includes("/threadmark-index-icons/")) return picture;
  return `${picture}${picture.includes("?") ? "&" : "?"}${MARKER}=${threadId}`;
}

export function findCover(body: string): string | undefined {
  // Not just anywhere, because a page can also list other stories
  const start = body.indexOf("threadmarkListingHeader-icon");
  if (start < 0) return undefined;
  const cover = body
    .slice(start, start + 2000)
    .match(/(?:https?:\/\/[^"'\s]*)?\/data\/threadmark-index-icons\/[^"'\s]+/)?.[0];
  return cover ? absoluteUrl(cover.replace(/&amp;/g, "&")) : undefined;
}

let covers: Map<string, StoredCover> | undefined;

function getCovers(): Map<string, StoredCover> {
  covers ??= new Map(
    Object.entries((Application.getState("covers") as Record<string, StoredCover>) ?? {}),
  );
  return covers;
}

export function saveCover(threadId: string, cover: string | undefined): void {
  const stored = getCovers();
  stored.delete(threadId);
  stored.set(threadId, cover ? [Date.now(), cover] : [Date.now()]);
  for (const key of stored.keys()) {
    if (stored.size <= MAX_COVERS) break;
    stored.delete(key);
  }
  Application.setState(Object.fromEntries(stored), "covers");
}

// One at a time, so that opening a story doesn't have to wait for a whole list of covers
let queue: Promise<unknown> = Promise.resolve();
const pending = new Map<string, Promise<string | undefined>>();

function loadCover(threadId: string): Promise<string | undefined> {
  const stored = getCovers().get(threadId);
  // A story without a cover may get one later
  if (stored && Date.now() - stored[0] < (stored[1] ? 30 : 3) * DAY) {
    return Promise.resolve(stored[1]);
  }

  const running = pending.get(threadId);
  if (running) return running;

  const lookup = queue.then(async () => {
    try {
      const url = `${getSite().domain}/threads/${threadId}/threadmarks`;
      const cover = findCover(await makeRequest({ url, method: "GET" }));
      saveCover(threadId, cover);
      return cover;
    } catch {
      // The picture from the list is used instead, and the cover is tried again another time
      return undefined;
    } finally {
      pending.delete(threadId);
    }
  });
  pending.set(threadId, lookup);
  queue = lookup;
  return lookup;
}

class CoverInterceptor extends PaperbackInterceptor {
  override async interceptRequest(request: Request): Promise<Request> {
    const match = request.url.match(new RegExp(`^(.*)[?&]${MARKER}=(\\d+)$`));
    if (!match?.[1] || !match[2]) return request;
    return { ...request, url: (await loadCover(match[2])) ?? match[1] };
  }

  override async interceptResponse(
    _request: Request,
    _response: Response,
    data: ArrayBuffer,
  ): Promise<ArrayBuffer> {
    return data;
  }
}

export const coverInterceptor = new CoverInterceptor("covers");
