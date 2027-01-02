// @ts-check
/**
 * The record and the held list as they are now (HEY-675): each step of the acting reads them again, so that a note which left the list or grew is neither closed nor filed.
 */
import { groupHeld } from "../../board-filing/held/held.ts";
import { readAll } from "../../board-filing/route/held-read.ts";
import type { RecordCalls } from "../../queue-store/triage-runs.types.ts";
import type { Now } from "./act.types.ts";
import { standingOf } from "./standing.ts";

/**
 * What stands now on the board of `stateDirectory`. THROWS when the record cannot be read.
 * @param stateDirectory the board's state directory
 * @param calls the record's calls
 */
export async function standingNow(stateDirectory: string, calls: Pick<RecordCalls, "triageRecord">): Promise<Now> {
  const kept = await calls.triageRecord({ stateDir: stateDirectory });
  if (kept === null) throw new Error("the board has no database to record in");
  return { standing: standingOf(kept.verdicts, groupHeld(readAll(stateDirectory).held)), filings: kept.filings };
}
