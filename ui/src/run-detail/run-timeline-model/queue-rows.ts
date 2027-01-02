import { pullLabel } from "../../../../src/ticket-mode/board-view/pull-label.ts";
import type { TimelineEvent } from "../../../../src/ticket-mode/board-view/run-view/run-timeline.types.ts";
import type { RoundCause } from "../../../../src/ticket-mode/queue/run-log.types.ts";
import type { TimelineRow } from "../run-timeline-model.types.ts";
import type { ApprovedPull, PushCheckStep } from "./queue-rows.types.ts";
import { choiceOf, joined,SHORT_HEAD } from "./row-words.ts";

/** The cause of a round, in words: why the run was started again on its pull request. */
const ROUND_WORDS: Readonly<Record<RoundCause, string>> = {
  feedback: "Feedback round", checks: "Fixing red checks", conflict: "Resolving a conflict", asked: "Answering a question", decisions: "Meeting a change of the ticket's Decisions", approved: "Working on the approved drafts", talk: "Talk session", rereview: "Second look at a blocked head", "ci-budget": "Held for its CI spend", "standoff-planner": "Planner deciding a stand-off", "standoff-worker": "Answering a stand-off", "cap-planner": "Planner deciding at the round cap", "cap-round": "One more round, with the planner's Decision", "wait-ended": "Round after the ticket it waited on merged", "cycle-planner": "Planner breaking a wait cycle",
};

const PUSH_CHECK_WORDS: Readonly<Record<PushCheckStep, string>> = {
  passed: "Push access checked by the board: it works",
  failed: "Push access checked by the board: the push failed",
  "pull-queued": "Push refused: the pull request is in the merge queue, so the repository is not held",
  "pull-merged": "Push refused: the pull request has merged, so the repository is not held",
};

const PUSH_CHECK_TONES: Readonly<Record<PushCheckStep, "green" | "red" | "amber">> = { passed: "green", failed: "red", "pull-queued": "amber", "pull-merged": "amber" };

/** Why the board queued a run, by the reason of its event; a reason this page does not know says only that the board did. */
const BOARD_QUEUED_WORDS: Readonly<Record<string, string>> = { "idle-fill": "Queued by the board to fill an idle slot", unblocked: "Queued by the board: its blockers are done", operator: "Queued by the operator run", triage: "Queued by the board: triage filed it" };

/** The words of a run the board queued for `reason`. PURE. */
const boardQueuedWords = (reason = ""): string => BOARD_QUEUED_WORDS[reason] ?? "Queued by the board";

/**
 * The rows of what a run is given and goes through: the queue, the plan, the rounds, the dropped round and the push check. PURE.
 * @param event the event to word
 * @param ago how long ago the event was, in words
 * @param note the note of a rebuilt event, or null
 * @returns the row, or null for a kind this does not word
 */
export function queuedRow(event: TimelineEvent, ago: string, note: string | null): TimelineRow | null {
  switch (event.kind) {
    case "queued": { return { text: event.by === "board" ? boardQueuedWords(event.reason) : "Queued", when: joined(ago, choiceOf(event.model, event.effort, event.planFirst ? "plan first" : null), note), tone: "grey" }; }
    case "planned": { return { text: "Plan written", when: joined(ago, note), tone: "grey" }; }
    case "round": { return { text: ROUND_WORDS[event.cause], when: joined(ago, event.reason, note), tone: "amber" }; }
    case "round-dropped": { return event.approved === undefined ? (event.cause === "decisions"
      ? { text: "Decisions round dropped before it started: the change to the ticket's Decisions went unanswered", when: joined(ROUND_WORDS.decisions, event.reason, ago, note), tone: "amber" }
      : { text: "Queued round dropped before it started: its pull requests merged or closed", when: joined(event.cause === null ? null : ROUND_WORDS[event.cause], event.reason, ago, note), tone: "grey" }) : settledRow(event.cause, event.approved, joined(event.reason, ago, note)); }
    case "push-check": { return { text: PUSH_CHECK_WORDS[event.step] ?? PUSH_CHECK_WORDS.failed, when: joined(ago, event.detail, note), tone: PUSH_CHECK_TONES[event.step] ?? "red" }; }
    default: { return null; }
  }
}

/** The row of a round that ended with no worker, worded by the `cause` it was queued for, with each `approved` pull request and its head before `rest`. PURE. */
function settledRow(cause: string | null, approved: readonly ApprovedPull[], rest: string): TimelineRow {
  const pulls = approved.map(({ url, head }) => `${pullLabel(url)} at ${head.slice(0, SHORT_HEAD)}`);
  const text = cause === "decisions" ? "Decisions round ended without a worker: the reviewer read the decision and approved" : "Feedback round ended without a worker: the reviewer approved";
  return { text: `${text} the pull request as it stands`, when: joined(...pulls, rest), tone: "grey" };
}
