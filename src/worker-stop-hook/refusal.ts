/** A turn with nothing to show for the row: refused with the two ways out, until the bound allows it and declares the row blocked. */
import type { ClaimedRow, HookResult, RefusalStopBound } from "../agents/worker-stop-hook.types.ts";
import { DEFAULT_ANSWERER } from "../decisions/decided-by.ts";
import { FAILURE_LEDGER_FILE, recordFailure } from "../failures/failure-ledger.ts";
import { rowWord } from "./claim.ts";
import { readRefusals, writeRefusals } from "./refusal-count.ts";
import { declareAtBound, MAX_REFUSALS } from "./worker-stop-hook-bound.ts";

/** The failure-ledger key of a stop the bound allowed: the worker ended a turn on a loose end the hook could not get it to close. */
export const STOP_HOOK_BOUND_KIND = "stop-hook-bound";

/**
 * What the refusal count decides when no pull request and no declaration satisfied the turn: the allowance a refused turn gets. `session` is the stopped
 * session, `stateDir` the state directory, `claim` the row's claim, `seams` the host's answers, `countPath` the count file and `row` the row's count word. The bound makes a hook that cannot be satisfied a reading, never a loop.
 * @param bound the refusal's stopped session, state directory, claim, host's answers, count file and row's count word
 * @param bound.session the stopped session
 * @param bound.stateDir the state directory
 * @param bound.claim the row's claim
 * @param bound.seams the host's answers
 */
export function decideRefusalStop(bound: RefusalStopBound): HookResult {
  const { session, claim, countPath, row } = bound;
  const refusals = readRefusals(countPath, row);
  if (refusals === null) return { code: 0, say: [`worker:stop-hook: ${countPath} could not be read, so the stop of ${session} is ALLOWED: a refusal that cannot be counted would not be bounded.`] };
  if (refusals >= MAX_REFUSALS) return boundAllowance(bound, refusals);
  const failed = writeRefusals(countPath, { row, refusals: refusals + 1 });
  if (failed !== null) return { code: 0, say: [`worker:stop-hook: ${countPath} could not be written (${failed}), so the stop of ${session} is ALLOWED: a refusal that cannot be counted would not be bounded.`] };
  return { code: 2, say: [refusal(claim, refusals + 1)] };
}

/**
 * The allowance the refusal bound gives: the stop is allowed, the failure is recorded and the row is declared blocked.
 * @param bound the stopped session, its state directory, the row's claim and the host's answers
 * @param bound.session the stopped session
 * @param bound.stateDir the state directory
 * @param bound.claim the row's claim
 * @param bound.seams the host's answers
 * @param refusals the refusals the row has had
 */
function boundAllowance({ session, stateDir, claim, seams }: RefusalStopBound, refusals: number): HookResult {
  const recorded = recordFailure({ logPath: `${stateDir}/${FAILURE_LEDGER_FILE}`, classKey: STOP_HOOK_BOUND_KIND, ref: `${claim.repo}#${claim.row}`, now: seams.now, report: () => undefined });
  const declared = declareAtBound({ session, state: "blocked", at: seams.now, row: claim.row, rowKey: claim.key, to: DEFAULT_ANSWERER }, seams);
  return { code: 0, say: [`worker:stop-hook: ${session} was refused ${refusals} times for ${claim.repo}#${claim.row} and ended its turn on no pull request and no declaration anyway; the stop is ALLOWED${recorded.refused === null ? ` and ${STOP_HOOK_BOUND_KIND} is on the failure ledger` : ` (NOT RECORDED: ${recorded.refused})`}, and ${declared === null ? `the row is declared blocked and routed to ${DEFAULT_ANSWERER}` : `NOT DECLARED (${declared}): the row is not routed by this hook`}.`] };
}

/**
 * The reason a refused turn is told, naming BOTH commands: the pull request when the work is pushed, a `blocked` declaration when it cannot go on.
 * @param claim the row's claim
 * @param claim.key the tracker's key, empty for the first tracker
 * @param claim.row the row's number
 * @param claim.repo the tracker's repository
 * @param refusals the number of this refusal
 */
function refusal(claim: ClaimedRow, refusals: number): string {
  const word = rowWord(claim.key, claim.row);
  return [
    `STOP REFUSED (${refusals} of ${MAX_REFUSALS}): you hold ${claim.repo}#${claim.row} and it has no open pull request, and you have declared no state since this turn began.`,
    "Nobody is at this terminal: a turn that ends on a question or an offer ends on no one, and the gate has nothing to read until the row says what you are waiting for.",
    "Do ONE of these, then end the turn:",
    `  - the work is pushed:        atomaut pr:open   (opens the pull request; then \`atomaut worker:state waiting-ci <pr>\`)`,
    `  - you cannot go on:          atomaut worker:state blocked ${word} <reason>   (puts the answer label on the row, so the gate routes the question)`,
    "  - the work is not finished:  finish it; a decision that is yours is made and recorded on the row, never asked at the prompt.",
  ].join("\n");
}
