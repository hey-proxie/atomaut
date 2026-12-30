// @ts-check
/** Closes the pane of a reviewer that has ended. */
import type { ReviewerRef } from "../../../plugins/contracts/reviewer.types.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log } from "../../pool/pool-state.ts";
import type { ReviewerPort } from "../../reviewer-port/reviewer-port.ts";
import { closeReviewer } from "../end-reviewer.ts";

/** Closes through `port`, on the pool `context`, the reviewer for `ref` that has ended; one still working is left as it is, and a refusal is said. */
export async function closeEndedReviewer(context: PoolContext, port: ReviewerPort, ref: ReviewerRef): Promise<void> {
  const answer = await closeReviewer(context, port, ref);
  if ("refusal" in answer) log(answer.refusal);
}
