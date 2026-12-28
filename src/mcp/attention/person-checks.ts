// @ts-check
/** module: the `person-check` items of `needs_attention` and `check_in` (HEY-491): one for each open After-merge check the board's queue shows as waiting on a person, with the call that records its result, and a `person-check-parked` one for each the person parked (HEY-493). */
import type { QueueRead } from "../board/board-reads.types.ts";
import type { AttentionItem } from "../needs-attention.types.ts";

/**
 * One item for each check of `queue` that needs a person, and one, in the watching lane, for each the person parked (HEY-493). A failed one that waits for its follow-up is neither: `record_check` would be refused on it. PURE.
 * @param queue the queue read, with the person's list of checks
 */
export function personCheckItems(queue: Pick<QueueRead, "afterMergeChecks">): AttentionItem[] {
  return (queue.afterMergeChecks ?? []).flatMap((check): AttentionItem[] => {
    const { id, key, listedAt, needsYou, line, parked } = check;
    if (parked !== undefined) {
      return [{ kind: "person-check-parked", key, since: listedAt, reason: `${id} waits until ${parked.until} by the person's choice: ${parked.why} (${line})`,
        act: `none until then; record_check(id: "${id}", ...) records its result sooner or changes the date` }];
    }
    if (needsYou === null) return [];
    return [{ kind: "person-check", key, since: listedAt, reason: `${id} waits on a person (${needsYou}): ${line}`,
      act: `record_check(id: "${id}", result: "passed" or "failed", evidence: "<what you saw>", confirm: true) once you have run it; or result: "later" with until: "<YYYY-MM-DD>" and why it waits` }];
  });
}
