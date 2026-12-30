// @ts-check
/**
 * The pull requests a running run opened, kept on the run whatever its outcome lists.
 */

import { pullLabel } from "../../../board-view/pull-label.ts";
import { readOpenedRecord } from "../../../pull-reading/opened-record.ts";
import type { Entry } from "../../../queue/queue-entries-and-outcomes.ts";
import { recordOpened } from "../../../queue/waits/queue-wait-pulls.ts";
import type { PoolContext } from "../../pool-context.types.ts";
import { log, runMembers, runPlace, updateEach } from "../../pool-state.ts";
import { watchableOpened } from "../pool-opened-repos.ts";

/**
 * Keep the pull requests a running run opened on the run, whatever its outcome lists. Written only when the hook's record holds an address the run does not have, and in a repository the run works in: an address in any other is left in the record, unwatched, and
 * checked again on the next read (`pool-opened-repos.ts`).
 * @param context the pool's context
 * @param entry the running run
 */
export async function recordOpenedPulls(context: PoolContext, entry: Entry): Promise<void> {
  const { pulls: recorded, problem } = readOpenedRecord(runPlace(context, entry).dir);
  sayOnce(context, entry, problem);
  const opened = await watchableOpened(context, entry, recorded);
  if (context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key)?.phase !== "running") return;
  const held = new Set((entry.opened ?? []).map(({ url }) => url));
  if (opened.every(({ url }) => held.has(url))) return;
  updateEach(context, runMembers(context, entry), (queue, key) => recordOpened(queue, key, opened));
  log(`${entry.batch ?? entry.ticket.key} opened ${opened.filter(({ url }) => !held.has(url)).map(({ url }) => pullLabel(url)).join(", ")}, which the board now watches as its own`);
}

/**
 * Say in the log, once for each run and problem, what is wrong with the record of the pull requests a run opened: until it reads whole, one it opened since may not be watched. Nothing recorded earlier is forgotten.
 * @param context the pool's context
 * @param context.recordSaid the problems already said in the log
 * @param entry the run whose record was read
 * @param problem what is wrong with the record, or null when it reads whole
 */
function sayOnce({ recordSaid }: PoolContext, entry: Entry, problem: string | null): void {
  const said = `${entry.ticket.key}: ${problem}`;
  if (problem === null || recordSaid.has(said)) return;
  recordSaid.add(said);
  log(`${entry.batch ?? entry.ticket.key}: ${problem}, so a pull request it opened since the last read may not be watched; the pull requests already recorded still are`);
}
