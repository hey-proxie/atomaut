// @ts-check
/** The cause of a hold: the run that added up to the most, and the command of it that may be stopped. */
import type { RunProcess } from "../../host-readings/run-processes.types.ts";
import { CAUSE_SHARE, keyOf } from "../command-keys.ts";
import type { Cause, Tally } from "../hold.types.ts";

/**
 * The cause of a hold, from what each run added up to (`totals`, by unit) and the `commands` that may be stopped, heaviest first. PURE.
 *
 * @param totals what each run's processes added up to, by its unit
 * @param commands the processes that may be stopped
 */
export function causeOf(totals: ReadonlyMap<string, number>, commands: readonly Tally[]): Cause | null {
  const all = totals.values().reduce((sum, each) => sum + each, 0);
  const [largest] = totals.entries().toArray().toSorted((a, b) => b[1] - a[1]);
  if (largest === undefined || all === 0) return null;
  const [unit, figure] = largest;
  const share = figure / all;
  const heaviest = commands.find((tally) => tally.process.unit === unit);
  const command = share < CAUSE_SHARE || heaviest?.process.unread === true ? null : (heaviest ?? null);
  return { unit, figure, share, command };
}

/** The tallies of those of `processes` that may be stopped, out of the hold's `tallies`, heaviest first. */
export function commandsOf(tallies: Iterable<Tally>, processes: readonly RunProcess[]): Tally[] {
  const alive = new Set(processes.map(keyOf));
  return Iterator.from(tallies).filter((tally) => !tally.guarded && tally.total > 0 && alive.has(keyOf(tally.process))).toArray().toSorted((a, b) => b.total - a.total);
}
