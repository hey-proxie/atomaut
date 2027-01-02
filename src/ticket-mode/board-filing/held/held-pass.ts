// @ts-check
/**
 * What the filing pass (`sweep.ts`) reads of a person's marks (HEY-160) and writes of the filings it holds: the marks and the last pass's held filings it starts from, and the held signals and filings it ends with.
 */
import { setSignals } from "../../board-signals/store.ts";
import { FOUND_PREFIX } from "../ledger.ts";
import { loadHeld, saveHeld } from "./held.ts";
import type { HeldEntry } from "./held.types.ts";
import type { FoundFiling, Held, Marked } from "./held-pass.types.ts";
import { isMarked, loadMarks, mergedInto, releasedIds } from "./marks.ts";

/**
 * The marks of `stateDirectory` and the held filings of the last pass. THROWS when the marks cannot be read, since a pass must not file what a person dismissed. The held filings are the pass's own, written again from this pass's holds,
 * so a file that cannot be read is none.
 * @param stateDirectory the board's state directory
 */
export function readMarked(stateDirectory: string): Marked {
  const marks = loadMarks(stateDirectory);
  return { marks, released: releasedIds(marks), lastHeld: lastHeldIn(stateDirectory) };
}

/**
 * The held filings of the last pass in `stateDirectory`, none when the file cannot be read.
 * @param stateDirectory the board's state directory
 */
function lastHeldIn(stateDirectory: string): HeldEntry[] {
  try {
    return loadHeld(stateDirectory);
  } catch {
    return [];
  }
}

/**
 * The `filing-held` signals of this pass, written as the source's list when they differ from the last pass's, and the held filings beside them: this pass's, and the last pass's that a person has marked, which stay so that a
 * released or dismissed filing is still listed by its title.
 * @param stateDirectory the board's state directory
 * @param marked what the pass started from
 * @param held what the pass holds
 */
export function writeHeld(stateDirectory: string, marked: Marked, held: Held): void {
  const last = held.before.filter(({ kind }) => kind === "filing-held");
  if (JSON.stringify(last) !== JSON.stringify(held.signals)) setSignals(stateDirectory, "board-filing", held.signals);
  const current = new Set(held.entries.map(({ id }) => id));
  const entries = [...held.entries.map((entry) => keepingPlaces(entry, marked.lastHeld)), ...marked.lastHeld.filter(({ id }) => !current.has(id) && isMarked(marked.marks, id))];
  if (JSON.stringify(marked.lastHeld) !== JSON.stringify(entries)) saveHeld(stateDirectory, entries);
}

/**
 * `entry` with the places it was held with in `last`, when this pass holds it without any: a shared reason that waits for another try keeps what a person was shown (HEY-720). PURE.
 * @param entry a filing this pass holds
 * @param last the last pass's held filings
 */
function keepingPlaces(entry: HeldEntry, last: readonly HeldEntry[]): HeldEntry {
  const places = entry.places ?? last.find(({ id }) => id === entry.id)?.places;
  return places === undefined ? entry : { ...entry, places };
}

/**
 * The run's ticket key in a finding's id, `found:<run key>:<hash>`, or null for a detector's id.
 * @param id the item's or finding's id
 */
export const runOf = (id: string): string | null => (id.startsWith(FOUND_PREFIX) ? (id.split(":", 2)[1] ?? null) : null);

/**
 * The line of a ticket's description for a filing that was filed as one with it. PURE.
 * @param filing what it was found as, and the run that found it
 */
export const alsoFoundLine = (filing: FoundFiling): string => `Also found as "${filing.title}" by ${filing.runKey ?? "the board"}'s worker`;

/**
 * A line for each filing a person merged into `id`: what it was found as, and by whom, as the last pass held it.
 * @param marked what the pass started from
 * @param id the item's or finding's id
 */
export function alsoFoundLines(marked: Marked, id: string): string[] {
  return mergedInto(marked.marks, id).flatMap((member) => {
    const entry = marked.lastHeld.find((held) => held.id === member);
    return entry === undefined ? [] : alsoFoundLine(entry);
  });
}
