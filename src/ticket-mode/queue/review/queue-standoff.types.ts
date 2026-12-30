import type { Verdict } from "../../../review/review-verdict.types.ts";
import type { Entry } from "../queue-entries-and-outcomes.ts";

/** What a re-review that the verdict door refused came to: the pull request and head, the reviewer's block the worker answered (null when its text was not read), the verdict the re-reviewer wrote, its file as it wrote it, and the worker's replies on the pull request (null when none was read). */
export type RereviewResult = Readonly<{ url: string; head: string; blockAt?: string; review: string | null; verdict: Verdict; reasons: string; reply: string | null; decisions: string | null }>;

/** What the deciding agent decided and whether the ticket's Decisions hold it already (A11-553). */
export type Decided = Readonly<{ decision: PlannerDecision; recorded: boolean }>;

/** What a contested block is (A11-553): the pull request and head the board saw blocked, the block's text as the reviewer wrote it, the worker's replies since the block, and when the board saw them. */
export type Contest = Readonly<{ url: string; head: string; review: string; reply: string; at: number }>;
// @ts-check

/**
 * What the deciding agent decided about a stand-off (A11-290, A11-553): it `amended` the disputed decision in the plan, `upheld` the decision and the review's reasons, or `overridden` the review's block as a reviewer defect, and why. The board
 * refuses an `overridden` decision that a security finding or a red check forbids (`standoff-override.ts`) and records it as `upheld`.
 */
export type PlannerDecision = Readonly<{ decision: "amended" | "upheld" | "overridden"; reason: string }>;

/**
 * A STAND-OFF (A11-290): a re-review of a pull request's head that stayed not convinced at an unchanged head, after the worker answered its block with no commit. It is recorded when the verdict door refuses the re-review (an equal patch),
 * and it goes to the planner first when the worker's reply disputes a decision of the plan or the ticket, then to the worker; a person sees it only after both routes have ended.
 * `review` is the reviewer's block the worker answered, as it wrote it (null when the host did not give its text); `reasons` is the re-reviewer's verdict file as it wrote it; `reply` is the worker's replies on the pull request since the block, or null when none was read; `decisions` is the lines of the ticket's Decisions that changed and summoned the re-review (null when none did): a re-review that stays not convinced after them goes to the planner at once, with them quoted. `stage` is where the stand-off stands: `open` (recorded, not routed), `planner` (the planner's round
 * is queued or running), `planned` (the planner has decided: `planner` says how), `worker` (the worker's round is queued or running) and `done` (both routes that apply have ended). `decidedAt` is when the planner's round ended.
 * `blockAt` (HEY-250) is the commit the block stands at when the head was rebased with the same patch and the reviewer's first verdict of it was refused; absent for a block at the head.
 * `contested` (A11-553) marks a stand-off the board opened itself: the worker answered a stale block with a reply and no push, so there is no re-review, `reasons` is the block's own text, and the stand-off goes to the deciding agent whatever the reply says.
 * `recorded` is false while the deciding agent's decision is not yet written into the ticket's Decisions (the tracker refused the write): the board writes it again on each watch, and an `overridden` decision waits for it.
 */
export type Standoff = Readonly<{
  url: string; head: string; blockAt?: string; review: string | null; reasons: string; reply: string | null; decisions: string | null;
  stage: "open" | "planner" | "planned" | "worker" | "done";
  planner?: PlannerDecision;
  decidedAt?: number;
  contested?: true;
  recorded?: false;
}>;

/** A re-review's result as the standoff records it, and when it was recorded. */
export type RereviewRecord = { result: RereviewResult; now?: number };

/** A run that is routed on a standoff: finished, and holding one. */
export type StandoffEntry = Entry & { standoff: Standoff };

/** A round the standoff starts for one stage, with the feedback it gets and when. */
export type StandoffRound = { stage: "planner" | "worker"; feedback: string; now: number };

/** The planner's decision on a standoff, and when it was made. */
export type PlannerDecisionAt = { decision: PlannerDecision; now: number };
