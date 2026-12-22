// @ts-check
/**
 * Whose processes a caller of `atomaut process` may touch (HEY-261): a run its own ticket's, and the Owner's shell, which is no run's, the ticket it names. It guards against a mistake, not against a hostile process of the same Unix user.
 */
import { existsSync } from "node:fs";
import { runUnitName } from "../run-scope/scope.ts";
import { ticketFilesDir } from "./record.ts";

/** What tells who calls: the ticket the environment names, the run's unit of the scope the caller is in, and the ticket `--ticket=` names; null for each that there is not. */
export type Caller = Readonly<{ ticket: string | null; unit: string | null; named: string | null }>;

/** The ticket whose processes the caller may touch, and the folder of its files. */
export type Owned = Readonly<{ key: string; ticketDir: string }>;

/** A ticket's key, which is also the name of its folder. */
const KEY = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/** The ticket `caller` may act for, whose files are under `stateDir`, or why there is none. */
export function ownedBy(caller: Caller, stateDir: string): Owned | string {
  const key = keyOf(caller);
  if ("refusal" in key) return key.refusal;
  const ticketDir = ticketFilesDir(stateDir, key.key);
  return KEY.test(key.key) && existsSync(ticketDir) ? { key: key.key, ticketDir } : `this board has no folder for a ticket ${key.key} (${ticketDir})`;
}

/** The key a caller may act for, whose environment names `ticket`, who is in the scope of `unit` and gave `named`, or why there is none. PURE. */
function keyOf({ ticket, unit, named }: Caller): Readonly<{ key: string }> | Readonly<{ refusal: string }> {
  const isInRun = ticket !== null || unit !== null;
  if (named !== null) return isInRun ? { refusal: "a run touches its own ticket's processes only, so --ticket is not for a run" } : { key: named };
  if (ticket === null) return { refusal: isInRun ? "this run has no ticket of its own (ATOMAUT_TICKET is not set), so it can own no process" : "outside a run, name the ticket with --ticket=<KEY> (for list, log and stop)" };
  return unit === null || unit === runUnitName(ticket) ? { key: ticket } : { refusal: `ATOMAUT_TICKET says ${ticket}, but this run is another's (${unit}): a run touches its own ticket's processes only` };
}
