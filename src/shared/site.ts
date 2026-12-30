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

// The author on a title page is both an ID and the text that Paperback puts into the search form, so
// names with spaces have to be written differently there and turned back when they are used.
export const toAuthorId = (name: string): string =>
  encodeURIComponent(name).replace(
    /[^A-Za-z0-9%._-]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

export function fromAuthorId(id: string): string {
  try {
    return decodeURIComponent(id).trim();
  } catch {
    // A name that someone typed, with a percent sign in it
    return id.trim();
  }
}

export const formEncode = (fields: [string, string][]): string =>
  fields.map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join("&");
