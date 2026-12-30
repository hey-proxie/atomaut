// @ts-check
/**
 * The close of a new-ticket run's workspace.
 */

import { closeWorkspaceLater } from "../../pool/pool-close.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { forgetRun, writerPlace } from "../../pool/pool-state.ts";
import type { WriterRun } from "../../queue/queue-entries-and-outcomes.ts";

/**
 * Close a new-ticket run's workspace, and forget its run.
 * @param context the pool
 * @param run the run to close
 */
export function closeWriter(context: PoolContext, run: WriterRun): void {
  const { name } = writerPlace(context, run);
  if (run.workspace) closeWorkspaceLater(context, run.workspace);
  forgetRun(context, name);
}
