// @ts-check
import type { ReplanMove } from "../board-view/file-holds/moved-paths.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { planFiles, plannedAgainstIn } from "../pool-ticket-text/plan-files.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PlannedAgainst } from "../queue/ticket-reads/queue-ticket-text.types.ts";

/**
 * The stamp of the plan of a next step, which keeps none on its run, when a file the plan names is gone (HEY-444): read from the plan's files. Undefined for any other run.
 * @param context the pool's context
 * @param entry the queued run
 * @param moved the moves of the paths the run claims now
 */
export async function stampForMoves(context: PoolContext, entry: Entry, moved: readonly ReplanMove[]): Promise<PlannedAgainst | undefined> {
  if (entry.planRead === undefined || moved.every(({ to }) => to !== null)) return undefined;
  const files = await planFiles(context, entry.ticket);
  return (await plannedAgainstIn(files, context.settings.plan)) ?? undefined;
}
