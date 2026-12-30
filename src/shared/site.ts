export interface Site {
  /** Shown in messages */
  name: string;
  /** Without a slash at the end */
  domain: string;
  /** The folder of the extension, which also holds the cover for titles that have none */
  id: string;
}

// Every extension is bundled on its own, so there is one site per bundle.
let current: Site | undefined;

export function setSite(site: Site): void {
  current = site;
}

export function getSite(): Site {
  if (!current) throw new Error("The site is not set");
  return current;
}

// Titles often have no picture, but Paperback always needs a cover.
export const fallbackCover = (): string =>
  `https://raw.githubusercontent.com/ArcturusForge/paperback-spacebattles/main/src/${getSite().id}/static/cover.png`;

export function absoluteUrl(url: string): string {
  if (/^(https?:|mailto:)/i.test(url)) return url;
  if (url.startsWith("//")) return `https:${url}`;
  return `${getSite().domain}/${url.replace(/^\/+/, "")}`;
}

export const cleanText = (text: string): string => text.replace(/\s+/g, " ").trim();

// Paperback rejects IDs that are empty or have spaces or non-Latin letters
export const toId = (text: string): string =>
  encodeURIComponent(text.toLowerCase().replace(/\s+/g, "-")).replace(/[^a-z0-9%.-]/gi, "") || "tag";

// For text that has to come back from an ID unchanged. The author on a title page is one: Paperback
// puts that ID into the search form.
export const encodeId = (name: string): string =>
  encodeURIComponent(name).replace(
    /[^A-Za-z0-9%._-]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

export function decodeId(id: string): string {
  try {
    return decodeURIComponent(id).trim();
  } catch {
    // A name that someone typed, with a percent sign in it
    return id.trim();
  }
}

export const formEncode = (fields: [string, string][]): string =>
  fields.map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join("&");
