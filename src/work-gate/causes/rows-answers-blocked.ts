/**
 * Split out of `src/work-gate/causes/rows-answers.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: blockedReferentOrders, blockedWithoutReferent. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { waitingOn, todayIso } from "../../waiting-condition.ts";
import { subjectMention, subjectRef } from "../../review-attribution.ts";
import { NEEDS_CHAIRMAN_LABEL as CHAIRMAN_LABEL, BLOCKED_LABEL } from "../../project-vocabulary.ts";
import { MAX_ROW_ORDERS_PER_TICK, labelsOf } from "../vocabulary.ts";

/**
 * One order per `blocked` row that names nothing, keyed on the row (#1799).
 *
 * TO `product-manager`: the label is process, and `agent-practices.md` names them first reader for
 * "filing and amendments ... holds, lane labels".
 *
 * ONLY WHEN THE SHELF IS EMPTY, like `epic-unfiled`: a stale `blocked` label while claimable work exists
 * is untidy; with the queue empty it is the only thing between the org and a full shelf.
 *
 * INCIDENT BEHIND THE ORDER'S TEXT (moved out of it, #3444: the agent reading the order cannot use it):
 * until 2026-09-21 this prompt said a comment alone was fine. #1520 -- a measurement waiting for a run count to reach 20, which is neither
 * a row, a date nor a person -- was then correctly re-answered FOUR TIMES IN NINE HOURS (23:43, 01:44, 05:45, 08:21), each a full turn
 * reaching the identical conclusion, because nothing could record that the question had been answered.
 * On 2026-09-20 eleven rows carried the `blocked` label with the queue empty behind them, one (#1731) about code fixed the day before.
 */
export function blockedReferentOrders(rows: any[], readyRows: any[], today: string = todayIso()) {
  if (readyRows.length > 0) return [];
  return blockedWithoutReferent(rows, today).slice(0, MAX_ROW_ORDERS_PER_TICK)
    .map((row: any) => ({
      session: "product-manager",
      cause: "blocked-unexaminable",
      subject: `row-${subjectRef(row.repoKey, row.number)}`,
      discriminator: subjectRef(row.repoKey, row.number),
      prompt: `${subjectMention(row)}${row.title ? ` (${row.title})` : ""} is labelled \`${BLOCKED_LABEL}\` and names NOTHING a `
        + "machine can check -- no `blockedBy` edge, no `Not-before:` line. NOTHING IN THIS ORG CAN SEE "
        + `IT: \`${BLOCKED_LABEL}\` is filtered out before any cause runs, so only a person re-reading the row can `
        + "ever lift it.\n"
        + "Read it and do ONE of three things: record the real blocker as data "
        + "(`gh issue edit " + `${row.number}` + " --add-blocked-by <n>`, or a `Not-before: YYYY-MM-DD` "
        + `line in the body); or REMOVE the \`${BLOCKED_LABEL}\` label if the condition has already become true; `
        + "or, if the wait is real and neither of those two can express it, say on the row IN ONE LINE "
        + "what would clear it and who would notice, AND ADD A `Not-before:` FOR WHEN IT SHOULD NEXT BE "
        + "RE-CHECKED -- a week out is usually right.\n"
        + "THE `Not-before:` IS NOT OPTIONAL ON THAT LAST OPTION: nothing can record that the question "
        + "was answered, so an explanation with no horizon is not a terminal state; it is a loop the org "
        + "has been instructed to run.\n"
        + "A HORIZON IS ALSO THE HONEST ANSWER TO ROT. An unexaminable wait is exactly the kind that "
        + "quietly becomes true -- so it should go quiet for a while and then be asked ONCE more, not go "
        + "quiet forever and not be asked every two hours. Pick the date by when you would want to know "
        + "if nothing had changed.\n"
        + "THE CONDITION HAS OFTEN ALREADY CLEARED: check that first.",
      causeKey: `product-manager/blocked-unexaminable/row-${subjectRef(row.repoKey, row.number)}`,
    }));
}

/**
 * `blocked` ROWS THAT NAME NOTHING A MACHINE CAN CHECK -- the root cause, not the pile.
 *
 * THE THREE WHYS, run 2026-09-20 when the chairman asked why nobody was working:
 *
 *   1. The engineer pool had ZERO claimable rows -- 1 of 38 was free and it was lane-owned.
 *   2. The whole remaining supply was ELEVEN rows labelled `blocked`, untouched since 19 Sep.
 *   3. Nothing re-examines them: `blocked` is in `NOT_STARTABLE` and filtered out AT READ TIME, so no
 *      cause can see one; and the nightly prose check caught 1 of the 11 (#72, whose body happens to
 *      say "Blocked on npmjs"). TEN WERE INVISIBLE TO EVERY CHECK IN THE SYSTEM.
 *
 * AND THE FOURTH WHY, which is where the fix belongs: #1780 added `blockedBy` and `Not-before:` as
 * PREFERRED alternatives and left `blocked` legal, unexaminable and unmigrated. So the pile both
 * persisted AND regenerated. A cause that drained today's eleven would fix the symptom; this one fires
 * on the PROPERTY -- a `blocked` label naming nothing -- so it also catches every new one.
 *
 * `blocked` IS NOT BANNED, and should not be: a wait neither mechanism can express is real (#1520 waits
 * on a hosted-runner behaviour, not a row or a date). What is refused is a `blocked` that says nothing
 * at all, because a claim nobody can evaluate is one only a human re-reading the row can ever lift --
 * which is exactly how these eleven got to be a day stale with the queue empty behind them.
 */
export function blockedWithoutReferent(rows: any[], today: string = todayIso()) {
  return (rows ?? []).filter((row) => labelsOf(row).includes(BLOCKED_LABEL)
    && waitingOn(row, today) === null
    // `needs:chairman` IS A REFERENT, AND OMITTING IT MADE THIS CAUSE LOOP.
    //
    // It names a person, it is machine-readable, `chairman-blocked` already routes it, and removing it
    // is the act of clearing -- every property `blockedBy` and `Not-before:` have. It existed before
    // this cause did, and the prompt's three options were therefore the wrong three.
    //
    // MEASURED 2026-09-20 on #72 ("configure npm trusted publishing, then revoke the token"), which
    // waits on an npm org-owner logging into npmjs.com -- a chairman action. `product-manager` read the
    // three options, correctly found that neither `--add-blocked-by` nor `Not-before:` fits, took the
    // third (name in one line what would clear it) and wrote a complete, accurate comment. The row then
    // still carried `blocked` and still named nothing checkable, SO THE CAUSE FIRED AGAIN -- and would
    // have forever. It cost one turn rather than one every two hours only because `product-manager`
    // recognised its own prior comment and declined to re-post.
    && !labelsOf(row).includes(CHAIRMAN_LABEL));
}
