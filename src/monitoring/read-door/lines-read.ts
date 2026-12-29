/** `GET /read/v1/lines`: the newest log lines of the window that the named fields hold, oldest first. */
import { answered, refusal, storeFailure } from "./answers.ts";
import { iso } from "./asked.ts";
import type { CutWindow, LinesAsk, NewestLines, Page, ReadAnswer, ReadInput, Row, Search, SearchFor, SearchSoFar } from "./door.types.ts";
import { fitted } from "./fit.ts";
import { flooredWindow } from "./floored-window.ts";
import { isClean, judged, shortenedCut } from "./hidden.ts";
import { MAX_LINES } from "./limits.ts";
import { linesAsk } from "./lines-ask.ts";
import { wholeRows } from "./log-store.ts";

export async function linesRead(input: ReadInput): Promise<ReadAnswer> {
  const ask = linesAsk(input.parameters);
  if ("error" in ask) return refusal(400, ask.error);
  const floored = flooredWindow(input);
  if ("status" in floored) return floored;
  return storedLines(input, ask, floored);
}

async function storedLines(input: ReadInput, ask: LinesAsk, floored: CutWindow): Promise<ReadAnswer> {
  try {
    return await linesAnswer(input, ask, floored);
  } catch (error) {
    return storeFailure("log", error);
  }
}

/** The answer of `input` to `ask` over the `window`, whose shortening is `cut`. */
async function linesAnswer(input: ReadInput, ask: LinesAsk, { window, cut }: CutWindow): Promise<ReadAnswer> {
  const store = wholeRows(input.limits);
  const found = await linesOf(input, searchOf(input, ask, { window, store }), ask);
  const fit = fitted(found.rows);
  const more = found.hasMore ? [`more than ${ask.limit} lines matched: the newest ${ask.limit} are kept`] : [];
  const stopped = ask.isSearch ? [] : store.cut();
  const all = [...cut, ...ask.cut, ...more, ...stopped, ...shortenedCut(found.shortened), ...fit.cut];
  const count = ask.isSearch ? {} : { hidden: found.hidden };
  return answered({ lines: fit.rows.toReversed(), ...count }, { ...window, rows: fit.rows.length, cut: all, ...count });
}

/** The search of the `filter` over `window` through `store`, given up after the time `limits` give a read. */
function searchOf({ limits }: ReadInput, { filter }: LinesAsk, { window, store }: SearchFor): Search {
  return { filter, window, post: store.post, isStopped: store.isStopped, signal: AbortSignal.timeout(limits.readMs) };
}

/** The lines `ask` asks for of `search`, asked as `input` says: none, without asking, for a window the floor left empty. */
function linesOf(input: ReadInput, search: Search, ask: LinesAsk): Promise<NewestLines> {
  if (search.window.untilMs <= search.window.sinceMs) return Promise.resolve({ rows: [], hidden: 0, shortened: 0, hasMore: false });
  return ask.isSearch ? searchedLines(input, search, ask.limit) : newestLines(input, search, ask.limit);
}

/** The newest `limit` lines of `search`, asked as `input` says, that hold no secret, how many were hidden, and whether more matched. One line more than the limit is asked for, so that a cut is known. */
async function newestLines(input: ReadInput, search: Search, limit: number): Promise<NewestLines> {
  const rows = await pageOf(input, search, { offset: 0, size: limit + 1 });
  return { ...judged(rows.slice(0, limit)), hasMore: rows.length > limit };
}

/**
 * The newest `limit` lines of a `search` by `match`, asked as `input` says, that hold no secret, and whether more such lines matched. The store searches lines as they were stored, so the door asks on until it has them or there are no
 * more: the answer is then the same whether a hidden line holds the text asked for or none does. It says no `hidden` either. Otherwise a secret could be read one character at a time.
 */
async function searchedLines(input: ReadInput, search: Search, limit: number): Promise<NewestLines> {
  const clean = await cleanMatches(input, search, limit);
  return { ...judged(clean.slice(0, limit)), hidden: 0, hasMore: clean.length > limit };
}

/** The clean lines of `search`, asked as `input` says page by page until there are more than `limit` or no more pages. */
async function cleanMatches(input: ReadInput, search: Search, limit: number): Promise<readonly Row[]> {
  let found: SearchSoFar = { offset: 0, clean: [], isDone: false };
  while (!found.isDone && found.clean.length <= limit) found = await afterPage(input, search, found);
  return found.clean;
}

/** How far the search is after the page of `search`, asked as `input` says, that follows the `offset` lines passed, its clean lines added to `clean`. */
async function afterPage(input: ReadInput, search: Search, { offset, clean }: SearchSoFar): Promise<SearchSoFar> {
  const rows = await pageOf(input, search, { offset, size: MAX_LINES + 1 });
  return { offset: offset + Math.max(rows.length, 1), clean: [...clean, ...rows.filter((row) => isClean(row))], isDone: isLastPage(rows.length, search) };
}

/**
 * Whether a page of `count` lines was the last of its search: a short page is, unless the door `isStopped` reading it. A stopped page with no whole line holds one line that is over the limit by itself: the
 * search passes it, so that a hidden line of that size hides no older one.
 */
function isLastPage(count: number, { isStopped }: Search): boolean {
  return count <= MAX_LINES && !isStopped();
}

/** `size` of the newest lines of `filter` in `window`, the `offset` newest left out, asked of the `stores` through `post` until `signal`. */
async function pageOf({ stores }: ReadInput, { filter, window, post, signal }: Search, { offset, size }: Page): Promise<Row[]> {
  const query = `${filter} | sort by (_time desc) offset ${offset} limit ${size} | fields _time, host, unit, level, _msg`;
  const body = new URLSearchParams({ query, start: iso(window.sinceMs), end: iso(window.untilMs) });
  const { response, text } = await post(`${stores.logs}/select/logsql/query`, body, signal);
  if (!response.ok) throw new Error(`it answered ${response.status}`);
  return text.split("\n").filter((line) => line !== "").map((line) => lineOf(JSON.parse(line) as Record<string, string>));
}

const lineOf = (row: Record<string, string>): Row => ({ time: row["_time"] ?? "", host: row["host"] ?? "", unit: row["unit"] ?? "", level: row["level"] ?? "", text: row["_msg"] ?? "" });
