// @ts-check
/**
 * A queued ticket as the tracker has it now.
 */

import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";

/**
 * The ticket as the tracker has it now, so an edit made after it was queued reaches the worker. Its branch stays the one it was queued with,
 * which a retry's worktree is already on. A ticket the tracker no longer has is briefed as it was queued.
 * @param context The pool context.
 * @param queued The ticket as it was queued.
 */
export async function ticketNow(context: PoolContext, queued: Ticket): Promise<Ticket> {
  const { source } = context;
  const fresh = await source.read(queued.key);
  return fresh === null ? queued : { ...fresh, branch: queued.branch };
}
