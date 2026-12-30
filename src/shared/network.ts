import {
  BasicRateLimiter,
  CloudflareError,
  CookieStorageInterceptor,
  PaperbackInterceptor,
  type Cookie,
  type Request,
  type Response,
} from "@paperback/types";

import { absoluteUrl, getSite } from "./site";

export const rateLimiter = new BasicRateLimiter("rateLimiter", {
  numberOfRequests: 2,
  bufferInterval: 1,
  ignoreImages: true,
});

export const cookieStorage = new CookieStorageInterceptor({ storage: "stateManager" });

class HeaderInterceptor extends PaperbackInterceptor {
  override async interceptRequest(request: Request): Promise<Request> {
    return {
      ...request,
      headers: {
        ...request.headers,
        referer: `${getSite().domain}/`,
        // Has to match the browser that solved the Cloudflare check
        "user-agent": await Application.getDefaultUserAgent(),
      },
    };
  }

  override async interceptResponse(
    _request: Request,
    _response: Response,
    data: ArrayBuffer,
  ): Promise<ArrayBuffer> {
    return data;
  }
}

export const headerInterceptor = new HeaderInterceptor("headers");

/** Keeps what the user got for passing a check. */
export function saveChallengeCookies(cookies: Cookie[]): void {
  for (const cookie of cookies) {
    if (/^_{0,2}cf|anubis/i.test(cookie.name)) cookieStorage.setCookie(cookie);
  }
}

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function makeRequest(request: Request, challengeUrl?: string): Promise<string> {
  const { name: site, domain } = getSite();
  const [response, buffer] = await Application.scheduleRequest(request);
  const body = Application.arrayBufferToUTF8String(buffer);

  // Cloudflare also adds a "challenge-platform" script to normal pages, so that isn't a sign of one
  const isChallenge =
    Object.entries(response.headers).some(
      ([name, value]) => name.toLowerCase() === "cf-mitigated" && value === "challenge",
    ) ||
    ((response.status === 403 || response.status === 503) &&
      /_cf_chl_opt|<title>Just a moment/i.test(body)) ||
    // Another service with the same purpose
    body.includes('id="anubis_challenge"');
  if (isChallenge) {
    throw new CloudflareError({
      // The check can apply to a single page, so open the one that was blocked
      url: challengeUrl ?? (request.method === "GET" ? request.url : `${domain}/`),
      method: "GET",
      headers: { "user-agent": await Application.getDefaultUserAgent() },
    });
  }

  // Normally the app follows these by itself
  const location = Object.entries(response.headers).find(
    ([name]) => name.toLowerCase() === "location",
  )?.[1];
  if (response.status >= 300 && response.status < 400 && location) {
    return makeRequest({ url: absoluteUrl(location), method: "GET" });
  }

  const reason = body
    .match(/<div class="blockMessage[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1]
    ?.replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
  if (response.status === 401 || response.status === 403) {
    throw new HttpError(
      response.status,
      `${site} didn't allow this page${reason ? ` ("${reason}")` : ""}. It may need an account: log in from this extension's settings.`,
    );
  }
  if (response.status === 429) {
    throw new HttpError(429, `${site} is limiting requests. Wait a minute and try again.`);
  }
  if (response.status < 200 || response.status >= 300) {
    throw new HttpError(
      response.status,
      `Request to ${request.url} failed with status ${response.status}${reason ? ` ("${reason}")` : ""}`,
    );
  }

  return body;
}

// One reader page holds about ten chapters, so keeping the last few pages saves most of the
// requests when reading on or downloading a story.
const PAGE_LIFETIME = 5 * 60 * 1000;
const MAX_PAGES = 4;
const pages = new Map<string, { time: number; body: Promise<string> }>();

export function getCachedPage(url: string): Promise<string> {
  const cached = pages.get(url);
  if (cached && Date.now() - cached.time < PAGE_LIFETIME) return cached.body;

  const body = makeRequest({ url, method: "GET" });
  body.catch(() => pages.delete(url));

  pages.delete(url);
  pages.set(url, { time: Date.now(), body });
  for (const key of pages.keys()) {
    if (pages.size <= MAX_PAGES) break;
    pages.delete(key);
  }

  return body;
}
