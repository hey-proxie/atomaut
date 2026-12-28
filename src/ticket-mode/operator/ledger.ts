// @ts-check
/**
 * The operator run's ledger (A11-555): one record for each session the operator started, kept for {@link KEEP_DAYS} days in the board's database (`queue-store/operator-runs.ts`, HEY-310). It is the operator's clock (the last run's `at`, so a board
 * restart does not reset the 30 minutes), its day's count (the runs of this UTC day), its memory of what it did to an item (so an item is not acted on again before a round it started has had time, and is routed to the chairman after
 * two actings), and the record of what each run cost and how its answer stood. An older release keeps it in a file of the board's state directory ({@link OPERATOR_LEDGER_FILE}): its runs are moved into the database once, and the file is left as
 * it is. THE BOARD'S ALONE: no run writes it (`hook.ts` lists the old file's name among the board's files; the database, which holds the queue too, is not on that list).
 *
 * A leaf: it imports only `node:fs` and `node:path` at run time (its types are type-only imports), so the ticket hook, started for every tool call of every run, can name the file without loading the operator.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { ItemRef, OperatorLedger, RunRecord } from "./index.types.ts";
import type { Lookback } from "./ledger.types.ts";

/** The ledger's file name, the board's to write: a run that writes it is refused by the ticket hook. */
export const OPERATOR_LEDGER_FILE = "operator-runs.json";

/** How many days of runs are kept. */
export const KEEP_DAYS = 14;

/** A ledger that holds nothing. */
export const EMPTY_LEDGER: OperatorLedger = { runs: [] };

/**
 * The path of the ledger in `stateDirectory`.
 * @param stateDirectory the board's state directory
 */
export const ledgerPath = (stateDirectory: string): string => join(stateDirectory, OPERATOR_LEDGER_FILE);

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether `run` has the shape of a run's record. PURE.
 * @param run a parsed value
 */
export const isRunRecord = (run: unknown): run is RunRecord =>
  isPlainObject(run) && typeof run.at === "number" && Array.isArray(run.actions) && Array.isArray(run.refused) && Array.isArray(run.routed) && Array.isArray(run.offered);
const isLedger = (value: unknown): value is OperatorLedger => isPlainObject(value) && Array.isArray(value.runs) && value.runs.every(isRunRecord);

/**
 * The ledger in `stateDirectory`, or an empty one when there is no file. A file that cannot be read THROWS: read as empty, it would start a session at every turn and lose the day's count.
 * @param stateDirectory the board's state directory
 */
export function loadLedger(stateDirectory: string): OperatorLedger {
  const path = ledgerPath(stateDirectory);
  if (!existsSync(path)) return EMPTY_LEDGER;
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isLedger(parsed)) throw new Error(`${path} is not the operator's ledger, so no operator run starts until it is repaired or removed`);
  return parsed;
}

/** The UTC date of `at` (ms), `YYYY-MM-DD`: the day the cap counts by. PURE. */
export const utcDay = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** When the newest run of `ledger` started (ms), or null when none has. PURE. */
export const lastRunAt = (ledger: OperatorLedger): number | null => {
  let newest: number | null = null;
  for (const { at } of ledger.runs) if (newest === null || at > newest) newest = at;
  return newest;
};

/** How many runs of `ledger` started on the UTC day of `now`. PURE. */
export const runsOnDay = (ledger: OperatorLedger, now: number): number => ledger.runs.filter(({ at }) => utcDay(at) === utcDay(now)).length;

/**
 * The starts of the runs of `ledger`, within `look`'s window before its time, that acted on, or tried an action on, its item: an action taken, or one the board's own tool refused. An entry the board refused before any tool was
 * called (an action the item did not allow, one over the cap) is no attempt. Oldest first. PURE.
 */
export function actingsOn(ledger: OperatorLedger, look: Lookback): number[] {
  const isSame = (each: ItemRef): boolean => each.kind === look.ref.kind && each.key === look.ref.key;
  const hasActed = (run: RunRecord): boolean => run.actions.some(isSame) || run.refused.some((each) => each.tried && isSame(each));
  return ledger.runs.filter((run) => look.now - run.at < look.windowMs && hasActed(run)).map(({ at }) => at);
}
