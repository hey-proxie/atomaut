/**
 * What `check_in` says of the retro (HEY-440): an item that is new or has doubled, for 24 hours from when it first qualified. `tickets/retro-news.json` keeps when each did, until it drops away.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { attempt } from "../../lib/attempt.ts";
import type { RetroAnswer, Tally, TallySection } from "./figures.types.ts";
import { NOT_SAID, TEST_NOT_READ } from "./marks.ts";
import type { ComparedTally, NewsItem, Since, WorkedOut } from "./news.types.ts";
import { DAY_MS } from "./record.ts";

/** The most items shown. */
const SHOWN = 3;
/** The least a new item and a doubled one stand at, so that small numbers do not fill the line. */
const NEW_AT = 3;
const DOUBLED_AT = 4;

const NEWS_SECTIONS: ReadonlySet<TallySection> = new Set<TallySection>(["reason", "queue", "warning", "file"]);
const UNNAMED: ReadonlySet<string> = new Set([NOT_SAID, TEST_NOT_READ]);

const measureOf = ({ section, count, hours = 0 }: Tally): number => (section === "file" ? hours : count);

const figureWords = (section: TallySection, value: number): string => (section === "file" ? `${Math.round(value * 10) / 10} h waited` : String(value));

/** The items of the answer's `tallies` that are news. PURE. */
export const newsOf = ({ tallies }: RetroAnswer): NewsItem[] => tallies.filter(isNews).map((tally) => ({
  id: `${tally.section} ${tally.name}`, section: tally.section,
  words: `${tally.name} ${figureWords(tally.section, measureOf(tally))} (was ${figureWords(tally.section, tally.before)})`,
}));

/** Whether `tally` was absent in the period before and stands at {@link NEW_AT} or more, or has at least doubled and stands at {@link DOUBLED_AT}. PURE. */
export function isNews(tally: Tally): tally is ComparedTally {
  const { section, name, before } = tally;
  if (before === null || !NEWS_SECTIONS.has(section) || UNNAMED.has(name)) return false;
  const now = measureOf(tally);
  return before === 0 ? now >= NEW_AT : now >= 2 * before && now >= DOUBLED_AT;
}

export const newsPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "retro-news.json");

/**
 * The lines to show of the `items` worked out at `now`, `isWhole` when every source was read for them, kept under `stateDirectory`: those that first qualified less than 24 hours ago. An item no longer among them is forgotten, so that it is shown again when it comes back, unless some source was
 * not read, which is not the same as the item having gone.
 */
export function shownNews(stateDirectory: string, { items, isWhole }: WorkedOut, now: number): string[] {
  const held = loadSince(stateDirectory);
  const since = { ...(!isWhole && held), ...Object.fromEntries(items.map(({ id }) => [id, held[id] ?? now])) };
  attempt(() => saveSince(stateDirectory, since));
  return items.filter(({ id }) => now - since[id] < DAY_MS).toSorted((one, two) => since[two.id] - since[one.id]).slice(0, SHOWN).map(({ words }) => words);
}

function loadSince(stateDirectory: string): Since {
  const read = attempt(() => JSON.parse(readFileSync(newsPath(stateDirectory), "utf8")) as Since);
  return read.ok && typeof read.value === "object" && read.value !== null ? read.value : {};
}

function saveSince(stateDirectory: string, since: Since): void {
  const path = newsPath(stateDirectory);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.next`, JSON.stringify(since));
  renameSync(`${path}.next`, path);
}
