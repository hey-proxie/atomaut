// @ts-check
/**
 * The held filings and the person's marks, as the filing routes read them, and which marked filings still wait.
 */
import { loadHeld } from "../held/held.ts";
import type { HeldEntry } from "../held/held.types.ts";
import { isMarked, loadMarks } from "../held/marks.ts";
import type { FilingMarks } from "../held/marks.types.ts";
import { loadLedger } from "../ledger.ts";
import type { FilingLedger } from "../ledger.types.ts";
import type { Read } from "../route.types.ts";

/**
 * The held filings of `stateDir`, and the marks on them, as one read.
 * @param stateDirectory the board's state directory
 */
export function readAll(stateDirectory: string): Read {
  const entries = loadHeld(stateDirectory);
  const marks = loadMarks(stateDirectory);
  const ledger = loadLedger(stateDirectory);
  return { entries, marks, held: entries.filter((entry) => !isMarked(marks, entry.id) || isStillWaiting(entry, marks, ledger)), dropped: ledger.dropped ?? {} };
}

/**
 * Whether a filing a person released waits all the same: the ticket writer had no room for it, or the tracker is full or did not take it, and no ticket or writer run is recorded for it since (HEY-265). It is listed as waiting, and not as released.
 * @param entry the filing as the last pass held it
 * @param marks the person's marks
 * @param ledger the filing ledger
 */
function isStillWaiting(entry: HeldEntry, marks: FilingMarks, ledger: FilingLedger): boolean {
  const { id, why } = entry;
  const isWaits = ["writer", "retry", "tracker-full"].includes(why);
  return isWaits && Object.hasOwn(marks.released, id) && !Object.hasOwn(marks.dismissed, id) && !Object.hasOwn(marks.merged, id) && !Object.hasOwn(ledger.filed, id);
}
