import type { CommandRunner, TranscriptReader, TurnCounts } from "./index.types.ts";
import type { ClearBeforeOptions, ClearBeforeOutcome } from "./merge-queue-wait.types.ts";
import { loadavg, availableParallelism } from "node:os";
import { join } from "node:path";
import { transcriptCounts } from "../routes/engineer-escalation.ts";
import { prepareContext } from "./fyi-queue.ts";
import { sessionsFile } from "./seat-reset.ts";
import { CONTEXT_ACTION, NO_CLOCK, TRANSCRIPT_READER, newestTranscriptRead } from "./fyi-delivery-and-limits.ts";
import type { HostLoad } from "./fyi-delivery-and-limits.types.ts";
export { orderClockIn } from "../ticket-mode/seat-prompt/order-clock.ts";
export { MERGE_QUEUE_WAIT_LIMIT_MS, refusalReport, splitRefusals, startBudgetDeferrals } from "./merge-queue-wait/refusal-reading.ts";
export { deferralAges, readDeferralHistory, stalledOrdersOf } from "./merge-queue-wait/deferral-history.ts";
export { CLAIM_ORDERS_FILE, claimOrdersIn, claimOrdersPath } from "./merge-queue-wait/claim-orders-record.ts";
export { readLedgerDeliveries, readTextOrNull } from "./merge-queue-wait/ledger-deliveries-reading.ts";
export { SPARE_CLAIM_BOUND_MS, cycleVerdict, isSpareRole, spareDecision, spareInstances, spareRoles } from "./merge-queue-wait/spare-instances.ts";
export type { SpareWorktree } from "./merge-queue-wait/spare-instances.types.ts";
export { ESCALATION_LABEL, REASK_AFTER_MS, stuckRowOf, stuckSubjectOf } from "./merge-queue-wait/stuck-cause-keys.ts";
export type { Asker } from "./merge-queue-wait/stuck-cause-keys.types.ts";
export { escalateStuck } from "./merge-queue-wait/stuck-escalation.ts";
export { rowComments, sessionStateOf } from "./merge-queue-wait/row-label-reask.ts";

/**
 * #4630: THE SAME NEWEST TRANSCRIPT, READ FOR HOW MANY TURNS AND COMPACTIONS A SESSION HAS HAD ({@link transcriptCounts}); `null` when no transcript names it. A count a
 * transcript could not give is `null` inside the answer, never zero: the escalation treats a figure it could not read as one that has not reached its cap.
 * @param label the session's label.
 * @param root the directory the transcripts are under, `~/.claude/projects` by default.
 * @param reader the seam the transcript is read through.
 * @param reader.readText reads a transcript file's text.
 * @param reader.readHead reads the first lines of a transcript file.
 */
export function instanceCounts(label: string, root: string = join(process.env.HOME ?? "", ".claude", "projects"), reader: TranscriptReader = TRANSCRIPT_READER): TurnCounts | null {
  return newestTranscriptRead(label, root, { reader, pick: transcriptCounts });
}

/**
 * {@link prepareContext} in the shape #2483 gave its callers, which the tests that pin that behaviour still read: `sent` is "cleared",
 * so a compacted or kept seat reads the same to every caller that only asks whether to send the first-contact preamble.
 * @param run the seam `gh` calls run through.
 * @param label the session the context is prepared for.
 * @param options the wait, the context's directory, the roster file and the clock.
 * @param options.sleep the wait between reads, in ms, when one is given.
 * @param options.contextRoot the directory the context is read from.
 * @param options.sessions the roster file.
 * @param options.clock the clock the wait is measured on.
 */
export function clearBeforeOrder(run: CommandRunner, label: string, { sleep, contextRoot, sessions = sessionsFile(), clock = NO_CLOCK }: ClearBeforeOptions = {}): ClearBeforeOutcome {
  const { action, refusal } = prepareContext(run, label, { sleep, contextRoot, sessions, clock });
  return { sent: action === CONTEXT_ACTION.CLEARED, refusal };
}

/**
 * A run may name the 1-minute load instead of reading it, which is what lets a test drive the wake ENTRY (a subprocess) without being
 * refused by the load of the machine it runs on -- the seam `A11Y_MEMINFO_PATH` is for the memory hold. The host never sets it.
 */
export const HOST_LOAD_ENV = "A11Y_HOST_LOAD";

/**
 * @param environment the environment, where a test may name the load.
 * @returns what the tick reads of this host: the production seam `deliver` is handed (#3560).
 */
export function readHostLoad(environment: Record<string, string | undefined> = process.env): HostLoad {
  const named = Number(environment[HOST_LOAD_ENV]);
  const namedText = environment[HOST_LOAD_ENV];
  return { load: namedText ? named : loadavg()[0], cores: availableParallelism() };
}
