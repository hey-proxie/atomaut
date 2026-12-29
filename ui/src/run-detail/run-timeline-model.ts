/** Each event is worded from its own fields, never from an example line on a board: the examples only illustrate the wording. */
import { baseMergeWords } from "../../../src/ticket-mode/board-view/base-merge-words.ts";
import { cancelledRerunWords } from "../../../src/ticket-mode/board-view/cancelled-rerun-words.ts";
import { pullLabel } from "../../../src/ticket-mode/board-view/pull-label.ts";
import { runTimeline } from "../../../src/ticket-mode/board-view/run-timeline.ts";
import type { TimelineEvent } from "../../../src/ticket-mode/board-view/run-timeline.types.ts";
import type { AnsweredBy, BaseMergeStep, RequeueWhy, RoundCause, RunEvent, TicketProcessStep, TrackerWriteStep } from "../../../src/ticket-mode/queue/run-log.types.ts";
import type { Wait } from "../../../src/ticket-mode/wait-on/index.types.ts";
import { WAIT_ITEM_SEPARATOR } from "../../../src/ticket-mode/wait-on/wait-types.ts";
import type { RunEntry } from "../runs/index.types.ts";
import { length, NOTE_JOIN, since } from "../runs/runs-model.ts";
import type { ApprovedPull, CommandStoppedEvent, Context, DotTone, FinishedEvent, ProcessStepWords, PushCheckStep, RequeuedEvent, RereviewEvent, StandoffStep, StartedEvent, TimelineRow, WakeEvent } from "./run-timeline-model.types.ts";
const SHORT_HEAD = 7;

/** The cause of a round, in words: why the run was started again on its pull request. */
const ROUND_WORDS: Readonly<Record<RoundCause, string>> = {
  feedback: "Feedback round", checks: "Fixing red checks", conflict: "Resolving a conflict", asked: "Answering a question", decisions: "Meeting a change of the ticket's Decisions", approved: "Working on the approved drafts", talk: "Talk session", rereview: "Second look at a blocked head", "ci-budget": "Held for its CI spend", "standoff-planner": "Planner deciding a stand-off", "standoff-worker": "Answering a stand-off", "cap-planner": "Planner deciding at the round cap", "cap-round": "One more round, with the planner's Decision", "wait-ended": "Round after the ticket it waited on merged", "cycle-planner": "Planner breaking a wait cycle",
};

/** How a re-review the verdict door refused ended (A11-290, HEY-82), in words. */
const REREVIEW_TEXT: Readonly<Record<RereviewEvent["verdict"], string>> = {
  "not-convinced": "rereview: still not convinced", convinced: "rereview: convinced, but the door refused it", "needs-decision": "rereview: needs a decision",
};

const PUSH_CHECK_WORDS: Readonly<Record<PushCheckStep, string>> = {
  passed: "Push access checked by the board: it works",
  failed: "Push access checked by the board: the push failed",
  "pull-queued": "Push refused: the pull request is in the merge queue, so the repository is not held",
  "pull-merged": "Push refused: the pull request has merged, so the repository is not held",
};
const PUSH_CHECK_TONES: Readonly<Record<PushCheckStep, "green" | "red" | "amber">> = { passed: "green", failed: "red", "pull-queued": "amber", "pull-merged": "amber" };
/** What the board did with a stand-off (A11-290, A11-553), in words. */
const STANDOFF_WORDS: Readonly<Record<StandoffStep, string>> = {
  contested: "The worker contested a block: stand-off opened", planner: "Stand-off sent to the deciding agent", worker: "Stand-off sent to the worker", decided: "The deciding agent decided the stand-off",
  recorded: "The deciding agent's decision written into the ticket", settled: "Stand-off settled with no person",
};

/** What the board did at the round cap (A11-343), in words. */
const CAP_WORDS: Readonly<Record<"planner" | "decided" | "waiting" | "resumed", string>> = { planner: "Sent to the planner at the round cap", decided: "Planner recorded a Decision", waiting: "Planner marked the run as waiting on a ticket", resumed: "The ticket it waited on merged" };

const ANSWER_WORDS: Readonly<Record<AnsweredBy, string>> = { respond: "Respond", approve: "approval", talk: "Talk to it", answer: "the board's answer", decision: "a decision on the ticket", terminal: "the run's own terminal" };

const REQUEUE_WORDS: Readonly<Record<RequeueWhy, string>> = { retry: "a retry", "next-step": "the next plan step", update: "an update", replan: "the plan written again", blocker: "a wait on another ticket", "ci-budget": "its CI budget", "conflict-round": "after its conflict round", "step-round": "after a round on the step below", restart: "a restart before its agent opened", "crash-retry": "an automatic retry after a network error", "network-recovered": "an automatic restart once the network was back", rerouted: "a move to the repository the worker named", "cycle-broken": "the planner breaking a wait cycle", fallback: "an automatic fallback instead of a stop for a person", choice: "a new model or effort", "login-restored": "the host's Claude login working again", continue: "what remains of a merged partial run", "next-pass": "the next pass of a repeating step" };

/** The colour of a base-merge row: violet while the board merges the base in, as a pull request opened, and amber for a round, a wait or the cap, as a round is. */
const BASE_MERGE_TONES: Readonly<Record<BaseMergeStep, DotTone>> = { merging: "violet", behind: "violet", round: "amber", waiting: "amber", capped: "amber", held: "amber" };

/** What the board did about a write of the run's result to the tracker that failed (A11-304), in words. */
const TRACKER_WRITE_WORDS: Readonly<Record<TrackerWriteStep, string>> = { retrying: "Recording the result in the tracker failed, trying again", refused: "The tracker refused the result", "gave-up": "Recording the result in the tracker kept failing" };

/** The colour of a tracker-write row: amber while the board tries again, red once it asks a person. */
const TRACKER_WRITE_TONES: Readonly<Record<TrackerWriteStep, DotTone>> = { retrying: "amber", refused: "red", "gave-up": "red" };

/** What a step of a ticket process says after its name (HEY-261), and its dot. */
const PROCESS_STEPS: Readonly<Record<TicketProcessStep, ProcessStepWords>> = {
  started: { words: "started", tone: "grey" }, stopped: { words: "stopped", tone: "grey" }, ended: { words: "ended by itself", tone: "grey" }, failed: { words: "stopped after 4 failed starts", tone: "red" },
  limit: { words: "stopped at its time limit", tone: "amber" }, "ticket-ended": { words: "stopped: the ticket ended", tone: "grey" }, lost: { words: "lost", tone: "red" },
};

/** The words for the kind an item of a `wake` event's `wait` begins with, as the board's card says them (HEY-43). */
const WAIT_WORDS: Readonly<Record<string, string | undefined>> = { fleetJob: "fleet job", ciRun: "CI run", pullRequest: "pull request", ticket: "ticket", session: "the person's session:", fleetLease: "fleet lease", fleetFree: "the fleet to be free", fleetBoxes: "free boxes:", background: "background work", file: "file" } satisfies Record<Wait["kind"] | "background" | "fleetBoxes", string>;

/**
 * How long ago an event was: "just now" inside the first minute, then "5 min ago".
 * @param at when the event happened, in milliseconds
 * @param now the time now, in milliseconds
 */
const agoOf = (at: number, now: number): string => (now - at < 60_000 ? "just now" : `${since(at, now)} ago`);

const joined = (...parts: readonly (string | null)[]): string => parts.filter((part): part is string => part !== null && part !== "").join(NOTE_JOIN);

/** A run that ended other than well: the outcome kinds the board draws as Failed. */
const FAILED_OUTCOMES: ReadonlySet<string> = new Set(["crashed", "failed"]);

/**
 * The Timeline of a run, from its `log`: the events `runTimeline` gives, newest first, each as a row. The events are the backend's, from the log the board recorded or what the run's own times rebuild, and a reason is the backend's own first line. A run still going has its newest event, when that is "Started", in amber, as the running board draws it; once anything else has happened it is grey. The ticket the tracker canceled ends the run's newest finish in the words of the Cancelled board, and a run that ended asking a person is "Handed back to a person", as the Handed back board says it. A run with no event
 * (a log that was never recorded and times that rebuild nothing) has no Timeline. PURE.
 * @param entry the run whose Timeline is drawn
 * @param log the run's events, as its full read sends them
 * @param now the time now, in milliseconds
 */
export function timelineOf(entry: RunEntry, log: readonly RunEvent[], now: number): readonly TimelineRow[] {
  const events = runTimeline(entry, log);
  const startedAt = events.find((event) => event.kind === "started")?.at ?? entry.startedAt;
  const isCanceled = entry.trackerState === "canceled" || entry.trackerState === "duplicate";
  const newestAt = newestRunStepAt(events);
  return events.map((event, index) => rowOf(event, { now, startedAt, newest: index === newestAt, going: entry.phase !== "finished", canceled: isCanceled, planned: entry.planned === true })).toReversed();
}

/** Where the newest of the `events` that the run itself went through is. A held decision and the end of a ticket request are notes about the run, so the event before them stays the newest. PURE. */
const newestRunStepAt = (events: readonly TimelineEvent[]): number => events.findLastIndex((event) => event.kind !== "decision-held" && event.kind !== "request-ended");

/**
 * The row of one event.
 * @param event the event to word
 * @param rowContext what the row is worded against
 * @param rowContext.now the time now, in milliseconds
 * @param rowContext.startedAt when the run began, when the events say
 * @param rowContext.newest whether the event is the run's newest
 * @param rowContext.going whether the run is still going
 * @param rowContext.canceled whether the ticket's tracker state is canceled
 * @param rowContext.planned whether the run's plan is the unattended one
 */
function rowOf(event: TimelineEvent, { now, startedAt, newest, going, canceled, planned }: Context): TimelineRow {
  const ago = agoOf(event.at, now);
  const note = event.rebuilt === true ? "from the run's times" : null;
  return queuedRow(event, ago, note) ?? verdictRow(event, ago, note) ?? personRow(event, ago) ?? stateRow(event, ago, note) ?? heldRow(event, ago, note) ?? processRow(event, ago) ?? endedRow(event, ago) ?? scopedRow(event, { now, startedAt, newest, going, canceled, planned });
}

/** Why the board queued a run, by the reason of its event; a reason this page does not know says only that the board did. */
const BOARD_QUEUED_WORDS: Readonly<Record<string, string>> = { "idle-fill": "Queued by the board to fill an idle slot", unblocked: "Queued by the board: its blockers are done", operator: "Queued by the operator run" };

/** The words of a run the board queued for `reason`. PURE. */
const boardQueuedWords = (reason = ""): string => BOARD_QUEUED_WORDS[reason] ?? "Queued by the board";

/**
 * The rows of what a run is given and goes through: the queue, the plan, the rounds, the dropped round and the push check. PURE.
 * @param event the event to word
 * @param ago how long ago the event was, in words
 * @param note the note of a rebuilt event, or null
 * @returns the row, or null for a kind this does not word
 */
function queuedRow(event: TimelineEvent, ago: string, note: string | null): TimelineRow | null {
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

/** The row of a change of the Decisions no round could start for, sent `ago`: that the `event` holds it, with why, or that it no longer waits, with the `note` of a rebuilt event. Null for any other kind. PURE. */
function heldRow(event: TimelineEvent, ago: string, note: string | null): TimelineRow | null {
  if (event.kind !== "decision-held") return null;
  return event.step === "held"
    ? { text: "No round could start for a change of the ticket's Decisions", when: joined(event.why, event.reason, ago, note), tone: "amber" }
    : { text: "The change of the ticket's Decisions no longer waits for a round", when: joined(ago, note), tone: "grey" };
}

/** The row of a round that ended with no worker, worded by the `cause` it was queued for, with each `approved` pull request and its head before `rest`. PURE. */
function settledRow(cause: string | null, approved: readonly ApprovedPull[], rest: string): TimelineRow {
  const pulls = approved.map(({ url, head }) => `${pullLabel(url)} at ${head.slice(0, SHORT_HEAD)}`);
  const text = cause === "decisions" ? "Decisions round ended without a worker: the reviewer read the decision and approved" : "Feedback round ended without a worker: the reviewer approved";
  return { text: `${text} the pull request as it stands`, when: joined(...pulls, rest), tone: "grey" };
}

/**
 * The rows of the pull request and its verdict: opened, merged, the verdict itself, the re-review and the cancelled re-run. PURE.
 * @param event the event to word
 * @param ago how long ago the event was, in words
 * @param note the note of a rebuilt event, or null
 * @returns the row, or null for a kind this does not word
 */
function verdictRow(event: TimelineEvent, ago: string, note: string | null): TimelineRow | null {
  switch (event.kind) {
    case "verdict": { return event.review === "approved"
      ? { text: `Approved at ${event.head.slice(0, SHORT_HEAD)}`, when: joined(pullLabel(event.url), ago), tone: "green" }
      : { text: `Changes requested at ${event.head.slice(0, SHORT_HEAD)}`, when: joined(pullLabel(event.url), ago), tone: "amber" }; }
    case "pr-opened": { return { text: "Pull request opened", when: joined(pullLabel(event.url), ago, note), tone: "violet" }; }
    case "merged": { return { text: "Pull request merged", when: joined(pullLabel(event.url), ago, note), tone: "violet" }; }
    case "rereview": { return { text: REREVIEW_TEXT[event.verdict], when: joined(pullLabel(event.url), `at ${event.head.slice(0, SHORT_HEAD)}`, ago), tone: "amber" }; }
    case "cancelled-rerun": { return { text: cancelledRerunWords(event), when: joined(ago, note), tone: event.refused === undefined && event.stopped === undefined ? "violet" : "amber" }; }
    default: { return null; }
  }
}

/**
 * The rows about a person: the wait on one, the wake, the answer, the automatic answer and the typing into the terminal. PURE.
 * @param event the event to word
 * @param ago how long ago the event was, in words
 * @returns the row, or null for a kind this does not word
 */
function personRow(event: TimelineEvent, ago: string): TimelineRow | null {
  switch (event.kind) {
    case "needs-you": { return { text: "Waiting on a person", when: ago, tone: "amber" }; }
    case "wake": { return wakeRow(event, ago); }
    case "answered": { return { text: "Answered", when: joined(ago, ANSWER_WORDS[event.by]), tone: "grey" }; }
    case "auto-answered": { return { text: `Answered automatically: ${event.answer}`, when: joined(ago, `${Math.round(event.confidence * 100)}% sure`, event.sources.length === 0 ? null : `from ${event.sources.join(", ")}`), tone: "green" }; }
    case "pane-input": { return { text: "Typed into its terminal", when: joined(ago, event.sent), tone: "grey" }; }
    default: { return null; }
  }
}

/**
 * The rows of the run's own state and the board's acts on it: the stand-off, the cap, the publish, the base merge, the tracker write, the unread outcome and the stopped command. PURE.
 * @param event the event to word
 * @param ago how long ago the event was, in words
 * @param note the note of a rebuilt event, or null
 * @returns the row, or null for a kind this does not word
 */
function stateRow(event: TimelineEvent, ago: string, note: string | null): TimelineRow | null {
  switch (event.kind) {
    case "standoff": { return { text: STANDOFF_WORDS[event.step], when: joined(pullLabel(event.url), event.detail, ago), tone: event.step === "settled" ? "green" : "amber" }; }
    case "cap": { return { text: CAP_WORDS[event.step], when: joined(ago, event.detail), tone: event.step === "resumed" ? "green" : "amber" }; }
    case "published": { return { text: "Published", when: joined(ago, note), tone: "violet" }; }
    case "base-merge": { return { text: baseMergeWords(event.url, event.base, event.step), when: joined(ago, note), tone: BASE_MERGE_TONES[event.step] }; }
    case "tracker-write": { return { text: TRACKER_WRITE_WORDS[event.step], when: joined(ago, event.error, note), tone: TRACKER_WRITE_TONES[event.step] }; }
    case "outcome-unread": { return { text: "Its tokens could not be read: no outcome record for this round", when: joined(ago, event.reason, note), tone: "red" }; }
    case "command-stopped": { return commandStoppedRow(event, ago, note); }
    default: { return null; }
  }
}

/**
 * The row of a command that was stopped: by the board for what it held of the host, or at its own memory cap (HEY-467). PURE.
 * @param event the stop
 * @param ago how long ago it was, in words
 * @param note the note of a rebuilt event, or null
 * @returns the row
 */
function commandStoppedRow(event: CommandStoppedEvent, ago: string, note: string | null): TimelineRow {
  if (event.resource === "memory") return { text: `Command stopped for memory: ${event.command}`, when: joined(event.figure === "" ? null : `grew past ${event.figure}`, ago, note), tone: "amber" };
  return { text: `Command stopped by the board: ${event.command}`, when: joined(`held the host's ${event.resource === "io" ? "disk" : "CPU"} for ${Math.round(event.heldMs / 60_000)} min while others waited`, ago, note), tone: "amber" };
}

/**
 * The row of a step of a process the ticket owns (HEY-261). PURE.
 * @param event the event to word
 * @param ago how long ago the event was, in words
 * @returns the row, or null for a kind this does not word
 */
function processRow(event: TimelineEvent, ago: string): TimelineRow | null {
  if (event.kind !== "ticket-process") return null;
  const { words, tone } = PROCESS_STEPS[event.step];
  return { text: `Process ${event.name} ${words}`, when: joined(event.detail, ago), tone };
}

/**
 * The rows of what leaves the board or its queue: dismissed, removed and a talk session that did not happen. PURE.
 * @param event the event to word
 * @param ago how long ago the event was, in words
 * @returns the row, or null for a kind this does not word
 */
function endedRow(event: TimelineEvent, ago: string): TimelineRow | null {
  switch (event.kind) {
    case "request-ended": { return { text: "Asked for a ticket: nothing to file", when: joined(ago, event.reason.split("\n", 1)[0]), tone: "grey" }; }
    case "dismissed": { return { text: "Dismissed", when: ago, tone: "grey" }; }
    case "removed": { return { text: "Removed", when: ago, tone: "grey" }; }
    case "talk-dropped": { return event.step === "removed"
      ? { text: "Talk session removed before it started", when: ago, tone: "grey" }
      : { text: "Talk session could not start", when: joined(ago, event.reason ?? null), tone: "red" }; }
    default: { return null; }
  }
}

/**
 * The rows that need the run's own context: the start, the resume, the finish and the requeue. PURE.
 * @param event the event to word
 * @param rowContext what the row is worded against
 * @returns the row; an event of a kind the earlier rows word is never given to it, and throws
 */
function scopedRow(event: TimelineEvent, rowContext: Context): TimelineRow {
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

/** The row of the wake prompt `event`, sent `ago`: that the board woke the worker and why, or that herdr refused the prompt. PURE. */
function wakeRow(event: WakeEvent, ago: string): TimelineRow {
  if (!event.accepted) return { text: "The board's wake prompt was refused", when: joined(ago, event.refusal ?? null), tone: "amber" };
  const woke = "The board woke the worker because";
  if (event.why === "late") return { text: `${woke} its wait passed its deadline`, when: joined(ago, event.pending === undefined ? null : `still pending: ${event.pending}`), tone: "amber" };
  return { text: `${woke} ${waitWords(event.wait)} ${event.why}`, when: ago, tone: event.why === "failed" ? "red" : "grey" };
}

/** A `wake` event's `wait` in words, item by item; as it is written when an item of `wait` begins with a kind this page does not know, so nothing is hidden. PURE. */
function waitWords(wait: string): string {
  const items = wait.split(WAIT_ITEM_SEPARATOR).map((item) => {
    const [kind, ...id] = item.split(" ");
    return WAIT_WORDS[kind] === undefined ? null : [WAIT_WORDS[kind], ...id].join(" ");
  });
  return items.includes(null) ? wait : items.join(WAIT_ITEM_SEPARATOR);
}

/**
 * The model and effort a run was given, "sonnet/high", and after a comma how its plan was made ("plan first", "unattended plan"), as the boards' Queued and Started rows say it.
 * @param model the model the run was given, or empty when none
 * @param effort the effort the run was given, or empty when none
 * @param plan how the run's plan was made, or null when it is not said
 */
function choiceOf(model: string, effort: string, plan: string | null): string | null {
  if (model === "") return plan;
  const choice = effort === "" ? model : `${model}/${effort}`;
  return plan === null ? choice : `${choice}, ${plan}`;
}
