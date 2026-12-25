// @ts-check
/**
 * What the filing pass (`sweep.ts`) reads of a person's marks (HEY-160) and writes of the filings it holds: the marks and the last pass's held filings it starts from, and the held signals and filings it ends with.
 */
import { setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { FOUND_PREFIX } from "./ledger.ts";
import { type HeldEntry, loadHeld, saveHeld } from "./held.ts";
import { type FilingMarks, isMarked, loadMarks, mergedInto, releasedIds } from "./marks.ts";

/** What a pass starts from: the person's marks, the ids they release, and the held filings of the last pass. */
export type Marked = Readonly<{ marks: FilingMarks; released: ReadonlySet<string>; lastHeld: readonly HeldEntry[] }>;

/** What a pass holds, to be written: the board's signals as it read them, and the `filing-held` signals and held filings it ends with. */
export type Held = Readonly<{ before: readonly BoardSignal[]; signals: readonly BoardSignal[]; entries: readonly HeldEntry[] }>;

/**
 * The marks of `stateDir` and the held filings of the last pass. THROWS when the marks cannot be read, since a pass must not file what a person dismissed. The held filings are the pass's own, written again from this pass's holds,
 * so a file that cannot be read is none.
 * @param stateDir the board's state directory
 */
export function readMarked(stateDir: string): Marked {
  const marks = loadMarks(stateDir);
  return { marks, released: releasedIds(marks), lastHeld: lastHeldIn(stateDir) };
}

/**
 * The held filings of the last pass in `stateDir`, none when the file cannot be read.
 * @param stateDir the board's state directory
 */
function lastHeldIn(stateDir: string): HeldEntry[] {
  try {
    return loadHeld(stateDir);
  } catch {
    return [];
  }
}

/**
 * The `filing-held` signals of this pass, written as the source's list when they differ from the last pass's, and the held filings beside them: this pass's, and the last pass's that a person has marked, which stay so that a
 * released or dismissed filing is still listed by its title.
 * @param stateDir the board's state directory
 * @param marked what the pass started from
 * @param held what the pass holds
 */
export function writeHeld(stateDir: string, marked: Marked, held: Held): void {
  const last = held.before.filter(({ kind }) => kind === "filing-held");
  if (JSON.stringify(last) !== JSON.stringify(held.signals)) setSignals(stateDir, "board-filing", held.signals);
  const current = new Set(held.entries.map(({ id }) => id));
  const entries = [...held.entries, ...marked.lastHeld.filter(({ id }) => !current.has(id) && isMarked(marked.marks, id))];
  if (JSON.stringify(marked.lastHeld) !== JSON.stringify(entries)) saveHeld(stateDir, entries);
}

/**
 * The run's ticket key in a finding's id, `found:<run key>:<hash>`, or null for a detector's id.
 * @param id the item's or finding's id
 */
export const runOf = (id: string): string | null => (id.startsWith(FOUND_PREFIX) ? (id.split(":")[1] ?? null) : null);

/**
 * The line of a ticket's description for a filing that was filed as one with it. PURE.
 * @param filing what it was found as, and the run that found it
 */
export const alsoFoundLine = (filing: Readonly<{ title: string; runKey: string | null }>): string => `Also found as "${filing.title}" by ${filing.runKey ?? "the board"}'s worker`;

/**
 * A line for each filing a person merged into `id`: what it was found as, and by whom, as the last pass held it.
 * @param marked what the pass started from
 * @param id the item's or finding's id
 */
export function alsoFoundLines(marked: Marked, id: string): string[] {
  return mergedInto(marked.marks, id).flatMap((member) => {
    const entry = marked.lastHeld.find((held) => held.id === member);
    return entry === undefined ? [] : [alsoFoundLine(entry)];
  });
}
