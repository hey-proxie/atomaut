// @ts-check
/** module: the `person-check` items of `needs_attention` and `check_in` (HEY-491): one for each open After-merge check the board's queue shows as waiting on a person, with the call that records its result. */
import type { AttentionItem } from "../needs-attention.types.ts";
import type { QueueRead } from "../board/board-reads.types.ts";

/**
 * One item for each check of `queue` that needs a person. A failed one that waits for its follow-up does not: `record_check` would be refused on it. PURE.
 * @param queue the queue read, with the person's list of checks
 */
export function personCheckItems(queue: Pick<QueueRead, "afterMergeChecks">): AttentionItem[] {
  return (queue.afterMergeChecks ?? []).filter(({ needsYou }) => needsYou !== null).map(({ id, key, listedAt, needsYou, line }) => ({
    kind: "person-check" as const, key, since: listedAt, reason: `${id} waits on a person (${needsYou}): ${line}`,
    act: `record_check(id: "${id}", result: "passed" or "failed", evidence: "<what you saw>", confirm: true) once you have run it`,
  }));
}
