import { getSplitUpdates } from "./forms";
import type { Chunk } from "./models";
import type { ChapterRange } from "./parsers";

// The newest chapter of a story grows until the author starts another one, which can take months.
// Paperback only notices new entries, so a chapter that was read to the end would grow unseen.
// That is why a chapter stops growing once it is opened, and everything after that point becomes
// an entry of its own. An entry that wasn't opened yet can still grow, which keeps them few.

/** The end of an entry that was opened */
interface Cut {
  /** The moment of the last post in it */
  end: number;
  /** The last post with story text, which the author may still be writing */
  last?: { ct: number; size: number };
  /** Where the next entry starts, and its date. Missing while there is nothing new. */
  next?: { start: number; date: number };
}

interface Growth {
  cuts: Cut[];
  /** The author moved on, and what came after the last cut is known */
  done?: boolean;
  /** For clearing out stories that weren't opened in a long time */
  time: number;
}

const MAX_CHAPTERS = 1000;
// A smaller change to a post is more likely a correction than new text
const MIN_ADDED_TEXT = 300;

const getAll = (): Record<string, Growth> =>
  (Application.getState("growth") as Record<string, Growth> | undefined) ?? {};

function save(chapterId: string, growth: Growth): void {
  const all = { ...getAll(), [chapterId]: growth };
  const ids = Object.keys(all);
  if (ids.length > MAX_CHAPTERS) {
    const oldest = ids.sort((a, b) => (all[a]?.time ?? 0) - (all[b]?.time ?? 0))[0];
    if (oldest) delete all[oldest];
  }
  Application.setState(all, "growth");
}

const textSize = (chunk: Chunk): number => (chunk.b ?? "").replace(/<[^>]*>/g, "").trim().length;

const isStory = (chunk: Chunk): boolean => chunk.nt === "chapter" && textSize(chunk) > 0;

/** Splits "abc@2" into the chapter and the number of its entry. */
export function parseEntryId(id: string): { chapterId: string; entry: number } {
  const [chapterId = id, entry] = id.split("@");
  return { chapterId, entry: Number(entry ?? 1) };
}

/** The entries of a chapter, after looking for new text if its last one was opened. */
export async function splitChapter(
  chapter: ChapterRange,
  isNewest: boolean,
  loadChunks: (start: string, end: string) => Promise<Chunk[]>,
): Promise<ChapterRange[]> {
  const growth = getSplitUpdates() ? getAll()[chapter.id] : undefined;
  const cut = growth?.cuts.at(-1);
  if (!growth || !cut) return [chapter];

  if (!cut.next && !growth.done) {
    const chunks = await loadChunks(String(cut.last?.ct ?? cut.end + 1), chapter.end);

    const last = chunks.find(({ ct }) => ct === cut.last?.ct);
    const hasGrown = last && cut.last && textSize(last) - cut.last.size >= MIN_ADDED_TEXT;
    const added = chunks.find((chunk) => isStory(chunk) && (chunk.ct ?? 0) > cut.end);
    if (hasGrown && last.ct) {
      cut.next = { start: last.ct, date: added?.ct ?? Date.now() };
    } else if (added?.ct) {
      cut.next = { start: cut.end + 1, date: added.ct };
    }
    if (!isNewest) growth.done = true;
    save(chapter.id, growth);
  }

  return getEntries(chapter, growth);
}

function getEntries(chapter: ChapterRange, growth: Growth): ChapterRange[] {
  const entries = [chapter];
  for (const { end, next } of growth.cuts) {
    if (!next) break;
    const current = entries.at(-1);
    if (current) entries[entries.length - 1] = { ...current, end: String(end) };
    entries.push({
      id: `${chapter.id}@${entries.length + 1}`,
      title: `${chapter.title} (Update ${entries.length})`,
      start: String(next.start),
      end: chapter.end,
      date: next.date,
    });
  }
  return entries;
}

/** The range of one entry, without looking for new text. */
export function getEntry(chapter: ChapterRange, entry: number): ChapterRange | undefined {
  const growth = getSplitUpdates() ? getAll()[chapter.id] : undefined;
  if (!growth) return entry === 1 ? chapter : undefined;

  const range = getEntries(chapter, growth)[entry - 1];
  const cut = growth.cuts[entry - 1];
  // Opened before, so it shows the same again
  return range && cut ? { ...range, end: String(cut.end) } : range;
}

/** Remembers where an entry of the newest chapter ended when it was opened. */
export function markOpened(chapterId: string, entry: number, chunks: Chunk[]): void {
  if (!getSplitUpdates()) return;

  const growth = getAll()[chapterId] ?? { cuts: [], time: 0 };
  // Only the last entry can still grow
  if (growth.cuts.length !== entry - 1) return;

  const end = Math.max(0, ...chunks.map(({ ct }) => ct ?? 0));
  const last = chunks.filter(isStory).at(-1);
  if (!end || !last) return;

  growth.cuts.push({ end, last: last.ct ? { ct: last.ct, size: textSize(last) } : undefined });
  save(chapterId, { ...growth, time: Date.now() });
}
