/** The repository's merge flow as the code host says it, read again once the last reading is ten minutes old. */
// @ts-check

import { factOf } from "../../lib/unreadable.ts";
import type { Unreadable } from "../../lib/unreadable.types.ts";
import type { MergeFlow } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

/** What a merge flow that could not be read is named by: the host could not say whether auto-merge is allowed and the arm workflow is on the default branch. */
const FLOW_UNREAD = "the merge flow (whether auto-merge is allowed, and the arm workflow on the default branch)";

/** How long what the board read of a repository's merge flow is believed (A11-291): the flow changes by a pull request and a setting, both slow, and the card needs the reason once a pull request has sat for a quarter of an hour. */
const MERGE_FLOW_TTL_MS = 10 * 60_000;

/** Whether `repository` can merge a pull request by itself, as the code host last said within {@link MERGE_FLOW_TTL_MS}, read now when it did not (A11-291). Undefined for a host that cannot be asked, and an Unreadable for a repository it could not read: neither is "no flow".
 * A read that fails keeps what was last known, so a reason that depends on it does not flip and rewrite the queue with the host's weather. A host that throws is no reading either (the contract says it does not).
 * @param context the pool
 * @param repository the repository whose merge flow is read
 */
export async function mergeFlowOf(context: PoolContext, repository: string): Promise<MergeFlow | Unreadable | undefined> {
  const { codeHost, mergeFlows, now } = context;
  if (codeHost.readMergeFlow === undefined) return undefined;
  const known = mergeFlows.get(repository);
  if (known !== undefined && now() - known.at < MERGE_FLOW_TTL_MS) return factOf(known.flow, FLOW_UNREAD);
  const flow = (await readFlowOrNull(codeHost, repository)) ?? known?.flow ?? null;
  mergeFlows.set(repository, { at: now(), flow });
  return factOf(flow, FLOW_UNREAD);
}

/** What the code host says of a repository's merge flow, or null when it could not say or threw.
 * @param codeHost the code host to ask
 * @param repository the repository whose merge flow is read
 */
async function readFlowOrNull(codeHost: PoolContext["codeHost"], repository: string): Promise<MergeFlow | null> {
  try {
    return (await codeHost.readMergeFlow?.(repository)) ?? null;
  } catch {
    return null;
  }
}
