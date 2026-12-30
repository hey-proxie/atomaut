import type { TimelineEvent } from "../../../../src/ticket-mode/board-view/run-view/run-timeline.types.ts";
import type { RequeueWhy } from "../../../../src/ticket-mode/queue/run-log.types.ts";
import { length } from "../../runs/runs-model.ts";
import type { Context, TimelineRow } from "../run-timeline-model.types.ts";
import { agoOf, choiceOf, joined } from "./row-words.ts";
import type { FinishedEvent, RequeuedEvent, StartedEvent } from "./scoped-row.types.ts";

const REQUEUE_WORDS: Readonly<Record<RequeueWhy, string>> = { retry: "a retry", "next-step": "the next plan step", update: "an update", replan: "the plan written again", blocker: "a wait on another ticket", "ci-budget": "its CI budget", "conflict-round": "after its conflict round", "step-round": "after a round on the step below", restart: "a restart before its agent opened", "crash-retry": "an automatic retry after a network error", "network-recovered": "an automatic restart once the network was back", rerouted: "a move to the repository the worker named", "cycle-broken": "the planner breaking a wait cycle", fallback: "an automatic fallback instead of a stop for a person", choice: "a new model or effort", "login-restored": "the host's Claude login working again", continue: "what remains of a merged partial run", "next-pass": "the next pass of a repeating step" };

/** A run that ended other than well: the outcome kinds the board draws as Failed. */
const FAILED_OUTCOMES: ReadonlySet<string> = new Set(["crashed", "failed"]);

/**
 * The rows that need the run's own context: the start, the resume, the finish and the requeue. PURE.
 * @param event the event to word
 * @param rowContext what the row is worded against
 * @returns the row; an event of a kind the earlier rows word is never given to it, and throws
 */
export function scopedRow(event: TimelineEvent, rowContext: Context): TimelineRow {
  const ago = agoOf(event.at, rowContext.now);
  switch (event.kind) {
    case "started": { return startedRow(event, rowContext); }
    case "resumed": { return { text: "Working again", when: ago, tone: rowContext.newest && rowContext.going ? "amber" : "grey" }; }
    case "finished": { return finishedRow(event, rowContext); }
    case "requeued": { return requeuedRow(event, ago); }
    default: { throw new Error(`no timeline row is worded for an event of kind ${event.kind}`); }
  }
}

/**
 * The row of a started event: "Started", with the plan it was given and its dot, amber while the event is the run's newest and the run is still going. PURE.
 * @param event the started event to word
 * @param rowContext what the row is worded against
 * @param rowContext.planned whether the run's plan is the unattended one
 * @param rowContext.newest whether the event is the run's newest
 * @param rowContext.going whether the run is still going
 * @param rowContext.now the time now, in milliseconds
 * @returns the row
 */
function startedRow(event: StartedEvent, rowContext: Context): TimelineRow {
  const { planned, newest, going, now } = rowContext;
  const ago = agoOf(event.at, now);
  const note = event.rebuilt === true ? "from the run's times" : null;
  return { text: "Started", when: joined(ago, choiceOf(event.model, event.effort, planned ? "unattended plan" : null), note), tone: newest && going ? "amber" : "grey" };
}

/**
 * The row of a finished event: the tracker's cancel, the handing back to a person, or the run's outcome with how long the run took. PURE.
 * @param event the finished event to word
 * @param rowContext what the row is worded against
 * @param rowContext.newest whether the event is the run's newest
 * @param rowContext.canceled whether the ticket's tracker state is canceled
 * @param rowContext.startedAt when the run began, when the events say
 * @param rowContext.now the time now, in milliseconds
 * @returns the row
 */
function finishedRow(event: FinishedEvent, rowContext: Context): TimelineRow {
  const { newest, canceled, startedAt, now } = rowContext;
  const ago = agoOf(event.at, now);
  const note = event.rebuilt === true ? "from the run's times" : null;
  return newest && canceled ? { text: "Ticket canceled in the tracker", when: joined(ago, note), tone: "grey" } : (event.outcome === "needs-human" ? { text: "Handed back to a person", when: joined(ago, note), tone: "amber" } : {
    text: FAILED_OUTCOMES.has(event.outcome) ? "Run failed" : "Run finished",
    when: joined(startedAt === undefined ? ago : `after ${length(event.at - startedAt)}`, note),
    tone: FAILED_OUTCOMES.has(event.outcome) ? "red" : "grey",
  });
}

/**
 * The row of a requeued event: the model change when the queue says so, else "Queued again" with its why. PURE.
 * @param event the requeued event to word
 * @param ago how long ago the event was, in words
 * @returns the row
 */
function requeuedRow(event: RequeuedEvent, ago: string): TimelineRow {
  if (event.why === "choice" && event.from !== undefined && event.to !== undefined) return { text: `Model changed from ${event.from.model}/${event.from.effort} to ${event.to.model}/${event.to.effort}${event.next === true ? " (from its next round)" : ""}`, when: ago, tone: "grey" };
  return { text: "Queued again", when: joined(ago, REQUEUE_WORDS[event.why]), tone: "grey" };
}
