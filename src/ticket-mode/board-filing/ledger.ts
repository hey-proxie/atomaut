// @ts-check
/**
 * The filing ledger (A11-554): what the board remembers of the tickets it and the workers filed, so a second pass files nothing twice and a day's filings are counted. `board-filing.json` in the board's state directory, written
 * beside the old file and renamed over it, as `board-signals.json` is. THE BOARD'S ALONE: no run writes it (`hook.ts` lists its name among the board's files). Every change is a pure function of the ledger, so a pass reads it once,
 * works on copies and saves each step.
 *
 * What it holds, each keyed by an id (`<kind>:<target>` for a detector item, `found:<run key>:<sha256 of the title>` for a worker's finding):
 * - `seen`: when a pass first saw a detector item, which is what an item is held for. An item no pass sees any more is dropped, so one that flaps starts again.
 * - `filed`: the ticket filed (or linked) for an id, and when. A detector's entry is kept for {@link WINDOW_MS}, the time a filed or closed ticket still counts as the item's ticket; a worker's finding's is kept, since its file stays
 *   in the run's folder and would be filed again.
 * - `unconfirmed`: the sentence for a finding or a detector item sent to the board that owns a moved repository that got no answer (HEY-138, HEY-217). It may have been filed there, so it is never sent again: it is held for a person. A detector's
 *   entry is dropped once its detector stops seeing the item, a finding's is kept. Absent until there is one.
 * - `quiet`: until when a pass leaves an id alone, after a search found it covered or the tracker refused it, so a lasting duplicate is not searched for at every refresh.
 * - `compared`: when a held finding was last compared with the tracker's tickets (HEY-265), for the ones still held. Absent until there is one.
 * - `dropped`: the findings the board dropped because the step they ask for has happened (HEY-265) or their finder's Decisions decline them (HEY-324), with the time, the reason, the title and the run. Kept, as a finding's filing is. Absent until there is one.
 * - `descent`: by ticket key, the line of each ticket filed for a finding (HEY-324, `descent/`): kept, as a finding's filing is. `descentCheckedAt` is when the tracker was last asked which parked tickets have ended. Absent until there is one.
 * - `perDay`: how many tickets were filed on each UTC date, for the last {@link WINDOW_DAYS} days.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** The ledger's file name, the board's to write: a run that writes it is refused by the ticket hook. */
export const FILING_LEDGER_FILE = "board-filing.json";

/** How many days a filed or closed ticket still counts as an item's ticket, and how many days of daily counts are kept. */
export const WINDOW_DAYS = 7;
/** {@link WINDOW_DAYS} in ms. */
export const WINDOW_MS = WINDOW_DAYS * 24 * 60 * 60 * 1000;

/** The ticket filed or linked for an id, and when. */
export type Filed = Readonly<{ key: string; filedAt: number }>;

/** A finding the board dropped: when, why, its title and the run that found it. */
export type Dropped = Readonly<{ at: number; reason: string; title: string; runKey: string }>;

/** A filed finding's ticket (HEY-324): its line of descent (nearest first), its title, when it was filed, whether the board leaves it in the backlog, whether it keeps today's way (`exempt`), and whether it has `left` its chain's line. */
export type Descent = Readonly<{ line: readonly string[]; title: string; at: number; parked: boolean; exempt?: true; left?: true }>;

/** The ledger: see the file's comment. */
export type FilingLedger = Readonly<{
  seen: Readonly<Record<string, number>>;
  filed: Readonly<Record<string, Filed>>;
  quiet: Readonly<Record<string, number>>;
  perDay: Readonly<Record<string, number>>;
  unconfirmed?: Readonly<Record<string, string>>;
  compared?: Readonly<Record<string, number>>;
  dropped?: Readonly<Record<string, Dropped>>;
  descent?: Readonly<Record<string, Descent>>;
  descentCheckedAt?: number;
}>;

/** A ledger that holds nothing. */
export const EMPTY_LEDGER: FilingLedger = { seen: {}, filed: {}, quiet: {}, perDay: {} };

/** The prefix of a worker's finding's id, which no detector kind has. */
export const FOUND_PREFIX = "found:";

/** The prefix of the id of an entry of a run's `writer-request.json` (`writer-request:<run key>:<sha256 of the request>`, HEY-161). Like a finding's, it is kept: the file stays in the run's folder and would be queued again. */
export const WRITER_REQUEST_PREFIX = "writer-request:";

/** Whether the filing `id` is kept whenever it was made, because the file that names it stays: a worker's finding or a run's writer request. */
const keptAlways = (id: string): boolean => id.startsWith(FOUND_PREFIX) || id.startsWith(WRITER_REQUEST_PREFIX);

/**
 * The id of the detector item `kind` about `target`. PURE.
 * @param kind the signal's kind
 * @param target what it is about
 */
export const detectorId = (kind: string, target: string): string => `${kind}:${target}`;

/**
 * The UTC date of `at` (ms), `YYYY-MM-DD`: the day the cap counts by. PURE.
 * @param at the time (ms)
 */
export const utcDay = (at: number): string => new Date(at).toISOString().slice(0, 10);

/**
 * The path of the ledger in `stateDir`.
 * @param stateDir the board's state directory
 */
export const ledgerPath = (stateDir: string): string => join(stateDir, FILING_LEDGER_FILE);

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isNumberMap = (value: unknown): boolean => isPlainObject(value) && Object.values(value).every((each) => typeof each === "number" && Number.isFinite(each));
const isStringMapOrNone = (value: unknown): boolean => value === undefined || (isPlainObject(value) && Object.values(value).every((each) => typeof each === "string"));
const isFiledMap = (value: unknown): boolean => isPlainObject(value)
  && Object.values(value).every((each) => isPlainObject(each) && typeof each.key === "string" && typeof each.filedAt === "number" && Number.isFinite(each.filedAt));
const isDropped = (value: unknown): boolean => isPlainObject(value) && typeof value.at === "number" && [value.reason, value.title, value.runKey].every((each) => typeof each === "string");
const isDroppedMapOrNone = (value: unknown): boolean => value === undefined || (isPlainObject(value) && Object.values(value).every(isDropped));

const isDescent = (value: unknown): boolean => isPlainObject(value) && Array.isArray(value.line) && value.line.length > 0 && value.line.every((each) => typeof each === "string")
  && typeof value.title === "string" && typeof value.at === "number" && typeof value.parked === "boolean";
const isDescentMapOrNone = (value: unknown): boolean => value === undefined || (isPlainObject(value) && Object.values(value).every(isDescent));

/**
 * Whether `value` is what {@link saveLedger} writes. PURE.
 * @param value the parsed file
 */
const isLedger = (value: unknown): value is FilingLedger => isPlainObject(value) && isNumberMap(value.seen) && isFiledMap(value.filed) && isNumberMap(value.quiet) && isNumberMap(value.perDay) && isStringMapOrNone(value.unconfirmed)
  && (value.compared === undefined || isNumberMap(value.compared)) && isDroppedMapOrNone(value.dropped) && isDescentMapOrNone(value.descent)
  && (value.descentCheckedAt === undefined || typeof value.descentCheckedAt === "number");

/**
 * The ledger in `stateDir`, or an empty one when there is no file. A file that cannot be read THROWS: read as empty, it would file again what it had filed.
 * @param stateDir the board's state directory
 */
export function loadLedger(stateDir: string): FilingLedger {
  const path = ledgerPath(stateDir);
  if (!existsSync(path)) return EMPTY_LEDGER;
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isLedger(parsed)) throw new Error(`${path} is not the board's filing ledger`);
  return parsed;
}

/**
 * Write `ledger` in `stateDir`: to a temporary file beside the ledger, then renamed over it.
 * @param stateDir the board's state directory
 * @param ledger the ledger as the pass holds it
 */
export function saveLedger(stateDir: string, ledger: FilingLedger): void {
  const path = ledgerPath(stateDir);
  const next = `${path}.next`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(next, `${JSON.stringify(ledger, null, 2)}\n`);
  renameSync(next, path);
}

const within = (at: number, now: number): boolean => now - at < WINDOW_MS;

/**
 * The ledger after a pass at `now` that saw the detector items `ids`: each keeps the time it was first seen, a new one gets `now`, and one no longer seen is dropped. A quiet mark that has passed, and a detector's filing out of
 * the window, are dropped too. PURE.
 * @param ledger the ledger as the pass holds it
 * @param ids the ids of the detector items the pass saw
 * @param now the pass's time (ms)
 */
export function observed(ledger: FilingLedger, ids: readonly string[], now: number): FilingLedger {
  const seen = Object.fromEntries(ids.map((id) => [id, ledger.seen[id] ?? now]));
  const quiet = Object.fromEntries(Object.entries(ledger.quiet).filter(([, until]) => until > now));
  const filed = Object.fromEntries(Object.entries(ledger.filed).filter(([id, { filedAt }]) => keptAlways(id) || within(filedAt, now)));
  const unconfirmed = Object.fromEntries(Object.entries(ledger.unconfirmed ?? {}).filter(([id]) => keptAlways(id) || id in seen));
  return { ...ledger, seen, quiet, filed, ...(ledger.unconfirmed === undefined ? {} : { unconfirmed }) };
}

/**
 * When the pass first saw the detector item `id`, or undefined when it has not. PURE.
 * @param ledger the ledger as the pass holds it
 * @param id the item's id
 */
export const firstSeen = (ledger: FilingLedger, id: string): number | undefined => ledger.seen[id];

/**
 * Whether the ledger holds a filing for `id` at `now` that still counts: a detector's within the window, a worker's finding's whenever it was. PURE.
 * @param ledger the ledger as the pass holds it
 * @param id the item's or finding's id
 * @param now the time (ms)
 */
export function isFiled(ledger: FilingLedger, id: string, now: number): boolean {
  const entry = ledger.filed[id];
  return entry !== undefined && (keptAlways(id) || within(entry.filedAt, now));
}

/**
 * Whether a pass leaves `id` alone at `now`. PURE.
 * @param ledger the ledger as the pass holds it
 * @param id the item's or finding's id
 * @param now the time (ms)
 */
export const isQuiet = (ledger: FilingLedger, id: string, now: number): boolean => (ledger.quiet[id] ?? 0) > now;

/**
 * `ledger` with `id` left alone until `until` (ms). PURE.
 * @param ledger the ledger as the pass holds it
 * @param id the item's or finding's id
 * @param until when it is looked at again (ms)
 */
export const quietedUntil = (ledger: FilingLedger, id: string, until: number): FilingLedger => ({ ...ledger, quiet: { ...ledger.quiet, [id]: until } });

/**
 * `ledger` with the finding or detector item `id` sent and unanswered, told in `words`. PURE.
 * @param ledger the ledger as the pass holds it
 * @param id the finding's id
 * @param words what was said of the send
 */
export const unconfirmedAs = (ledger: FilingLedger, id: string, words: string): FilingLedger => ({ ...ledger, unconfirmed: { ...ledger.unconfirmed, [id]: words } });

/**
 * `ledger` with the finding `id` dropped. PURE.
 * @param ledger the ledger as the pass holds it
 * @param id the finding's id
 * @param dropped when, why, and what it was
 */
export const withDropped = (ledger: FilingLedger, id: string, dropped: Dropped): FilingLedger => ({ ...ledger, dropped: { ...ledger.dropped, [id]: dropped } });

/**
 * `ledger` with the line of the ticket `key`. PURE.
 * @param ledger the ledger as the pass holds it
 * @param key the filed ticket
 * @param descent its line, and how it stands
 */
export const withDescent = (ledger: FilingLedger, key: string, descent: Descent): FilingLedger => ({ ...ledger, descent: { ...ledger.descent, [key]: descent } });

/**
 * `ledger` with the held finding `id` compared with the tracker at `at`. PURE.
 * @param ledger the ledger as the pass holds it
 * @param id the finding's id
 * @param at the time (ms)
 */
export const comparedAt = (ledger: FilingLedger, id: string, at: number): FilingLedger => ({ ...ledger, compared: { ...ledger.compared, [id]: at } });

/**
 * `ledger` with the times of comparison of the ids in `held` only. PURE.
 * @param ledger the ledger as the pass holds it
 * @param held the ids the pass holds
 */
export function comparedOnly(ledger: FilingLedger, held: ReadonlySet<string>): FilingLedger {
  return ledger.compared === undefined ? ledger : { ...ledger, compared: Object.fromEntries(Object.entries(ledger.compared).filter(([id]) => held.has(id))) };
}

/**
 * How many tickets were filed on the UTC day of `now`. PURE.
 * @param ledger the ledger as the pass holds it
 * @param now the time (ms)
 */
export const filedToday = (ledger: FilingLedger, now: number): number => ledger.perDay[utcDay(now)] ?? 0;

/** What a filing records: the ticket's `key`, the time `now`, and whether it `counted` against the day's cap (a ticket filed does, one only linked does not). */
export type Filing = Readonly<{ key: string; now: number; counted: boolean }>;

/**
 * `ledger` with the ticket of `filing` filed for `id`. The daily counts of days outside the window are dropped. PURE.
 * @param ledger the ledger as the pass holds it
 * @param id the item's or finding's id
 * @param filing what was filed
 */
export function withFiled(ledger: FilingLedger, id: string, filing: Filing): FilingLedger {
  const { key, now, counted } = filing;
  const today = utcDay(now);
  const kept = Object.entries(ledger.perDay).filter(([day]) => day !== today && within(Date.parse(day), now));
  const perDay = Object.fromEntries([...kept, [today, filedToday(ledger, now) + (counted ? 1 : 0)]]);
  return { ...ledger, filed: { ...ledger.filed, [id]: { key, filedAt: now } }, perDay };
}
