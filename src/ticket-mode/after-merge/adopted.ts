// @ts-check
/**
 * module: the After-merge checks the board takes on by a release's own data (HEY-42): each names an existing check and what the board watches for to decide it. PURE.
 *
 * AN ADOPTED CHECK IS ONE THE BOARD CAN DECIDE FROM WHAT IT HOLDS, though its plan named a runner that cannot. Only the record changes: its line, its ticket and its plan stay as they were written.
 */
import { withoutKeys } from "../../lib/without-keys.ts";
import type { CheckRecord, ChecksFile } from "./checks.ts";
import type { ObserveSpec } from "./observe.ts";

const DAY_MS = 24 * 60 * 60_000;

/** A check the board takes on: what it watches for, and the ticket that asked it to. */
export type Adopted = Readonly<{ spec: ObserveSpec; by: string }>;

/** Each adopted check, by its id. A11-282's line was for a session that is no runner; the board holds the readings it asks about. */
export const ADOPTED_CHECKS: Readonly<Record<string, Adopted>> = {
  "A11-282#1": { spec: { kind: "loop-hour", pass: "present", windowMs: 7 * DAY_MS }, by: "HEY-42" },
};

/** Whether the board is to take `check` on, at once or when the verifier run that holds it has ended: it is adopted, open and unwatched, and no run is to be queued for it. PURE. */
export const isToBeAdopted = (check: CheckRecord): boolean => check.state === "open" && check.observe === undefined && ADOPTED_CHECKS[check.id] !== undefined;

/**
 * The file with each adopted check that is still open and unwatched given to the board, to watch from `now`, and freed of what held it for a verifier run. A closed check, a watched one, an id the file does not
 * hold, and a check a verifier run holds are left as they are: that run's outcome is the check's. Returns `file` itself when none is taken. PURE.
 */
export function adoptChecks(file: ChecksFile, now: number): ChecksFile {
  const taken = Object.entries(ADOPTED_CHECKS).flatMap(([id, { spec }]) => {
    const check = file.checks[id];
    const free = check !== undefined && isToBeAdopted(check) && (check.verifier?.run ?? null) === null;
    return free ? [[id, boardsOwn(check, spec, now)] as const] : [];
  });
  return taken.length === 0 ? file : { checks: { ...file.checks, ...Object.fromEntries(taken) } };
}

/** The record of `check` as the board's own, watching for `spec` from `now`. PURE. */
const boardsOwn = (check: CheckRecord, spec: ObserveSpec, now: number): CheckRecord =>
  ({ ...withoutKeys(check, "needs", "verifier", "waitingFor", "handedOff", "dueAt"), runner: "board", observe: { spec, from: now } });
