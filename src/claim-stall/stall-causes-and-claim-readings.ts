import { readFileSync } from "node:fs";
export {type CloneAnswer} from "../project/clone-of-key.ts";
export {cloneOfKey} from "../project/clone-of-key.ts";
import { parseWaits, conditionHolds, isItemWait } from "../holds/wait-condition.ts";
import type { ItemReader } from "./stall-causes-and-claim-readings.types.ts";


export {
  MINUTE_MS, CLAIM_STALLED, CONTINUATION_CAUSES, MAX_CONTINUATIONS, STALL_INTERVAL_MS, STALL_UNTOLD_RELEASE_MS, INTERRUPTED_SETTLE_MS,
  GONE_CONFIRM_MS, RESTART_RESEND_WINDOW_MS, STALL_STATE_FILE, KEPT_CLAIMS_FILE, RESTART_STATE_FILE, INTERRUPTED_TEXT, THRASH_TEXT, DONE_FOOTER,
} from "./stall-causes-and-claim-readings/stall-constants.ts";
export { type GitRun, type HostReads, Unreadable, gitRun, gitInvocation, fileMove, newestOwnCommit } from "./stall-causes-and-claim-readings/git-reads.ts";
export { holderWorkAtRisk, workAtRisk, workAtRiskInPrRepo } from "./stall-causes-and-claim-readings/holder-work-at-risk.ts";
export { type ClaimFacts, type Reading, type StallState, type OpenPr, type MergedPr, type ElsewherePrs, type ClaimInput } from "./stall-causes-and-claim-readings/claim-types.types.ts";
export { commentMove, sessionLabelAddedAt, readLabelEvents, prMention } from "./stall-causes-and-claim-readings/claim-dating.ts";
export { claimFactsFrom, once } from "./stall-causes-and-claim-readings/claim-facts.ts";
export { withRedChecks, WAIT_RELEASE_KINDS, readClaim, claimReading } from "./stall-causes-and-claim-readings/claim-reading.ts";

/**
 * #1281 (class `row-not-finishable`): THE `Waiting-for:` A CLAIM WOULD BE TAKEN ON, read as `waitingForOf` reads it for a holder -- a line of the row's body whose
 * condition `conditionHolds` says is `false`. A release on an unmet wait does not hold if the same wait is accepted again at the next claim, so the claim asks
 * the question the gate's release did. `readRef` is the reader of one referenced item's state (`null` when it could not be read) and `repo` the tracker the
 * row is in, which a bare `#n` of the line names. An UNKNOWN condition (`null`: an unread reference, `manual`, a line outside the grammar) is NOT unmet: a failed
 * read never refuses a claim. A met condition is not refused, so the row is claimable the tick it becomes true.
 * @param body the row's body
 * @param repository the tracker the row is in
 * @param readRef the reader of one referenced item's state, or `null` when it could not be read
 * @returns the unmet line's text, or `null` when none is unmet
 */
export function unmetWaitingFor(body: string | null, repository: string, readRef: ItemReader): string | null {
  const itemWaits = parseWaits(body).filter(isItemWait);
  for (const wait of itemWaits) {
    const fact = readRef({ repo: wait.repo ?? repository, number: wait.number });
    if (fact !== null && conditionHolds(wait, { items: { [wait.key]: fact } }) === false) return wait.text;
  }
  return null;
}

/**
 * A JSON object kept in a file beside the wake ledger, or `{}`. A missing file is EMPTY and an unparseable one is empty too:
 * every file this reads is a MEMORY (the nudge, the kept worktree, the last restart acted on) whose loss costs one repeat of
 * something, and a memory that could stop the tick would be worse than none.
 * @param path the file to read
 * @param read the reader of the file, defaulting to `readFileSync`
 */
export function readJsonObject(path: string, read: typeof readFileSync = readFileSync): Record<string, any> {
  try {
    const parsed = JSON.parse(String(read(path, "utf8")));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}
