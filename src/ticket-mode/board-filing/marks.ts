// @ts-check
/**
 * A person's marks on held filings (HEY-160): `filing-marks.json` in the board's state directory. THE ROUTES' ALONE TO WRITE (`route.ts`), and the filing pass's alone to read (`sweep.ts`): the pass rewrites the ledger from the copy
 * it loaded when it started, so a mark kept in the ledger could be lost to a pass that was running when a person marked it. Each write goes to a temporary file, then is renamed over the old one.
 *
 * - `released`: filed past the daily cap, at the time.
 * - `dismissed`: never filed, at the time and for the reason the person gave.
 * - `merged`: filed as one with another, which is a held id or a ticket key.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** The file's name in the board's state directory, the routes' to write: a run that names it is refused by the ticket hook. */
export const MARKS_FILE = "filing-marks.json";

/** What a person decided of held filings: which are released for filing, which are dismissed and why, and which are merged into another filing or ticket. */
export type FilingMarks = Readonly<{
  released: Readonly<Record<string, number>>;
  dismissed: Readonly<Record<string, Readonly<{ at: number; reason: string }>>>;
  merged: Readonly<Record<string, string>>;
}>;

/** The marks of a board where nobody has decided anything yet. */
export const NO_MARKS: FilingMarks = { released: {}, dismissed: {}, merged: {} };

/** The shape of a ticket's key: the team's letters or digits, a hyphen and a number. A held id always holds a colon, so it is never one. */
const TICKET_KEY = /^[A-Za-z0-9]+-\d+$/;

/**
 * Whether `text` is a ticket's key, such as HEY-160. PURE.
 * @param text an id or a key
 */
export const isTicketKey = (text: string): boolean => TICKET_KEY.test(text);

/**
 * The path of the marks in `stateDir`.
 * @param stateDir the board's state directory
 */
export const marksPath = (stateDir: string): string => join(stateDir, MARKS_FILE);

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const valuesAre = (value: unknown, check: (each: unknown) => boolean): boolean => isPlainObject(value) && Object.values(value).every(check);

/** Whether `value` is what {@link saveMarks} writes. */
const isMarks = (value: unknown): value is FilingMarks => isPlainObject(value) && valuesAre(value.released, (at) => typeof at === "number")
  && valuesAre(value.dismissed, (each) => isPlainObject(each) && typeof each.at === "number" && typeof each.reason === "string") && valuesAre(value.merged, (into) => typeof into === "string");

/**
 * The marks in `stateDir`, none for a missing file. A file that cannot be read THROWS: read as empty, it would file what a person dismissed.
 * @param stateDir the board's state directory
 */
export function loadMarks(stateDir: string): FilingMarks {
  const path = marksPath(stateDir);
  if (!existsSync(path)) return NO_MARKS;
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isMarks(parsed)) throw new Error(`${path} is not the board's record of marked filings`);
  return parsed;
}

/**
 * Write `marks` in `stateDir`: to a temporary file beside the file, then renamed over it.
 * @param stateDir the board's state directory
 * @param marks what the person decided
 */
export function saveMarks(stateDir: string, marks: FilingMarks): void {
  const path = marksPath(stateDir);
  const next = `${path}.next`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(next, `${JSON.stringify(marks, null, 2)}\n`);
  renameSync(next, path);
}

/**
 * Whether any mark names `id`: released, dismissed, or merged into another. PURE.
 * @param marks what the person decided
 * @param id a held id
 */
export const isMarked = (marks: FilingMarks, id: string): boolean => id in marks.released || id in marks.dismissed || id in marks.merged;

/**
 * The ids released, dismissed, or merged into by another: what the pass files past the cap. A merge into an id releases that id. An id that is dismissed or merged away is not among them. PURE.
 * @param marks what the person decided
 */
export function releasedIds(marks: FilingMarks): ReadonlySet<string> {
  const into = Object.values(marks.merged).filter((target) => !isTicketKey(target));
  return new Set([...Object.keys(marks.released), ...into].filter((id) => !(id in marks.dismissed) && !(id in marks.merged)));
}

/**
 * The ids merged into `id`. PURE.
 * @param marks what the person decided
 * @param id a held id
 */
export const mergedInto = (marks: FilingMarks, id: string): string[] => Object.entries(marks.merged).filter(([, into]) => into === id).map(([member]) => member);

/**
 * `marks` with `id` released at `at`. PURE.
 * @param marks what the person decided
 * @param id a held id
 * @param at the time (ms)
 */
export const withReleased = (marks: FilingMarks, id: string, at: number): FilingMarks => ({ ...marks, released: { ...marks.released, [id]: at } });

/**
 * `marks` with each of `ids` dismissed at `at` for `reason`. PURE.
 * @param marks what the person decided
 * @param ids held ids
 * @param dismissal when and why
 */
export const withDismissed = (marks: FilingMarks, ids: readonly string[], dismissal: Readonly<{ at: number; reason: string }>): FilingMarks =>
  ({ ...marks, dismissed: { ...marks.dismissed, ...Object.fromEntries(ids.map((id) => [id, dismissal])) } });

/**
 * `marks` with each of `ids` merged into `into`. PURE.
 * @param marks what the person decided
 * @param ids held ids
 * @param into another held id, or a ticket key
 */
export const withMerged = (marks: FilingMarks, ids: readonly string[], into: string): FilingMarks =>
  ({ ...marks, merged: { ...marks.merged, ...Object.fromEntries(ids.map((id) => [id, into])) } });
