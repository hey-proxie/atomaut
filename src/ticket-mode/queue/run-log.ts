// @ts-check
// module: a run's event log, kept on the queue by ticket (A11-219, ADR 0006) -- PURE
//
// WHAT HAPPENED TO A RUN, EACH WITH ITS TIME, FOR THE PAGE'S TIMELINE. The log is not a field of the entry: `dismiss` and `remove` delete the entry, and `retry`, the review and talk rounds, the next-step run and the update
// re-queue each build a new entry from the fields they name, so a log on the entry would lose its own last line, or be carried by hand in each of them. It is `Queue.runLog`, by ticket key, beside the entries.
//
// EACH TRANSITION THAT RECORDS ONE LOGS IT ON A CHANGE IT ALREADY DETECTS, through {@link logEvent}, and a transition that is not given a time logs nothing, so the pure transitions the board and the tests share keep their
// old signatures. Every call the pool and the server make gives it.
import { countAutoAnswer, countNeedsYou, countPersonAnswer } from "./interventions.ts";
import { boardStopReason, itemAsked } from "../escalation.ts";
import type { Verdict } from "../../review/review-verdict.ts";
import type { Woke } from "../wait-on/wait-types.ts";
import type { MergedStep } from "../board-view/plan-steps.ts";
import type { Queue } from "./queue-entries-and-outcomes.ts";

/** The most events kept for one ticket: its last ones. */
export const RUN_LOG_MAX = 200;

/** The most logs kept for tickets no longer on the queue (dismissed or removed): the ones whose last event is newest. */
export const GONE_LOGS_MAX = 50;

/** The longest a reason is kept in an event: the first line of what was said, cut here. */
const REASON_MAX = 160;

/** The longest a re-reviewer's reasons are kept in a `rereview` event (A11-290): the whole verdict file, cut here. */
export const REREVIEW_REASONS_MAX = 2000;

/**
 * Why a round was started: new feedback, red checks, a conflict, a person's Respond (`asked`), a person's approval of draft pull requests, a talk session, or the reviewer's second look at a blocked head after the block was
 * answered without a commit (`rereview`), which the board counts as one of its own rounds though it queues no worker. A round the board started because the ticket's Decisions changed is `decisions`: it counts toward no cap either, since a person wrote the change (A11-305). A round the board held its run for, when the ticket's CI passed twice its budget, is `ci-budget`: it counts toward no cap, since
 * the cap is for review findings (A11-261). The two rounds of a stand-off (A11-290), the planner's and the worker's, count toward no cap either: a stand-off is routed once for each head, so it cannot repeat. So do the rounds at the cap (A11-343): the planner's (`cap-planner`), the worker's that follows its Decision (`cap-round`), and the one a run takes when the ticket it waited on merged (`wait-ended`). So does the planner's round that breaks a wait cycle of blockers alone (`cycle-planner`, A11-497).
 */
export type RoundCause = "feedback" | "checks" | "conflict" | "asked" | "decisions" | "approved" | "talk" | "rereview" | "ci-budget" | "standoff-planner" | "standoff-worker" | "cap-planner" | "cap-round" | "wait-ended" | "cycle-planner";

/**
 * Why a ticket was queued again: a person's retry, the next plan step after a merge, a stop for an update, a plan written again, a stop behind a ticket its worker waits on (A11-272), a hold for its ticket's CI spend (A11-261), or the step
 * it waited with while a conflict round on one of its earlier pull requests ran (`conflict-round`, A11-286), or a round on the pull request of the step below it, which it is stacked on (`step-round`, A11-557),
 * or a restart that caught it still starting, before its agent opened (`restart`, A11-294), or the board's own retry of a run that crashed on a transient network error (`crash-retry`, A11-345), or the board's start of a run again, after its retries were used, once its network calls succeed (`network-recovered`, A11-399), or a run that ended `wrong-repo` naming a repository of the organisation, which the board moved there and started again (`rerouted`, A11-355), or a run the board stopped and started again with a fresh agent instead of parking it for a person (`fallback`, A11-490), or a ticket already on the board that was queued again on another model or effort (`choice`, A11-543), or a run held at the Claude login screen that the board queued again once the host's login worked (`login-restored`, HEY-120).
 */
export type RequeueWhy = "retry" | "next-step" | "update" | "replan" | "blocker" | "ci-budget" | "conflict-round" | "step-round" | "restart" | "crash-retry" | "network-recovered" | "rerouted" | "cycle-broken" | "fallback" | "choice" | "login-restored" | "continue" | "next-pass";

/** The model and effort a run is on, as a `requeued` event names them: `from` and `to` are the choice before and after a `choice` requeue, and `next` marks a run already started, whose live round keeps `from` and whose next round takes `to`. A log written before them reads without. */
export type EventChoice = Readonly<{ model: string; effort: string }>;

/**
 * What the board did about a pull request that conflicts with its base or is behind it (A11-286, {@link BaseMergeStep}): it asked the host to merge the base in (`merging`, for a conflict; `behind`, for a branch that is only behind), it started a conflict round
 * because the merge reported a real conflict (`round`), it left the pull request to the worker that holds the run's workspace (`waiting`), it could not start a round because the run has used the board's own (`capped`), or it started none because the run waits on a person, whose card says the conflict (`held`, A11-293).
 */
export type BaseMergeStep = "merging" | "behind" | "round" | "waiting" | "capped" | "held";

/** What answered a run that needed a person: a person's Respond, approval or talk, their answer through the board's answer route (A11-250), or the run's own terminal. */
export type AnsweredBy = "respond" | "approve" | "talk" | "answer" | "terminal";

/**
 * What came of a write of the run's result to the tracker that failed (A11-304): the board will try `retrying` again, the tracker `refused` it (a request that cannot succeed), or it kept failing for more than an hour and the board `gave-up`.
 * The worker's own outcome is not touched by any of them.
 */
export type TrackerWriteStep = "retrying" | "refused" | "gave-up";

/**
 * Who queued a run when it was not a person: the board, to fill an idle slot from the ready backlog (`idle-fill`, A11-559), because the last ticket that blocked it was done (`unblocked`, HEY-171), or through the operator run (`operator`, HEY-324). A `queued` event written before this has neither field, and reads as a person's queue.
 */
export type QueuedOrigin = Readonly<{ by: "board"; reason: "idle-fill" | "unblocked" | "operator" }>;

/**
 * The board sent a waiting worker the prompt for its wait (HEY-43). `why` is {@link Woke}'s own word. `wait` names what the run declared, each item as `<kind> <id>` (`fleetJob fj-1`, `ciRun owner/repo#9`), joined by `; `, or
 * `background <what it named>` for a wait its own shell holds. `pending` is what was still pending when a `late` prompt was sent, where the wait was declared. `accepted` says whether herdr took the prompt; when it did not, `refusal` is the first line of why.
 */
type WakeBody = Readonly<{ kind: "wake"; why: Woke["why"]; wait: string; pending?: string; accepted: boolean; refusal?: string }>;

/**
 * What happened to a process the ticket owns (HEY-261): it was `started`, the run `stopped` it, it `ended` by itself, it `failed` too often, its time `limit` passed, the board stopped it because the ticket ended (`ticket-ended`), or its unit
 * was gone with nothing said (`lost`). The event's `detail` says why, and is empty when there is nothing to say.
 */
export type TicketProcessStep = "started" | "stopped" | "ended" | "failed" | "limit" | "ticket-ended" | "lost";

/** A pull request the reviewer approved, and the head it approved. */
export type ApprovedPull = Readonly<{ url: string; head: string }>;

/** What happened, without its time. */
type EventBody =
  | Readonly<{ kind: "queued"; model: string; effort: string; planFirst: boolean; by?: QueuedOrigin["by"]; reason?: QueuedOrigin["reason"]; finding?: true }>
  /** `link` is the ticket's address, where the plan is attached. */
  | Readonly<{ kind: "planned"; link: string | null }>
  | Readonly<{ kind: "started"; model: string; effort: string; instance: string | null }>
  /** `reason` is the first line of the feedback or the conflict, or null for a round no text started. `round-dropped` is a queued round whose pull requests all merged or closed before it started (HEY-196): its `cause` and `reason` are those of the `round` event that queued it, or null when the log holds none; `merged` is the pull requests of it that had merged, by address, and `unread` those the host could not say the state of (HEY-305). `approved` marks a Decisions round that ended with no worker because the reviewer approved those heads after reading the decision (HEY-325). `stateOnly` marks a `round` that answers only red checks, a conflict or a queue removal, which a merge settles. */
  | Readonly<{ kind: "round"; cause: RoundCause; reason: string | null; stateOnly?: true }>
  | Readonly<{ kind: "round-dropped"; cause: RoundCause | null; reason: string | null; merged?: readonly string[]; unread?: readonly string[]; approved?: readonly ApprovedPull[] }>
  | Readonly<{ kind: "pr-opened"; url: string }>
  | Readonly<{ kind: "verdict"; url: string; head: string; review: "approved" | "changes-requested" }>
  /**
   * What a re-review of a blocked head came to when the verdict door refused it for an equal patch (A11-290): `not-convinced` is "rereview: still not convinced", `convinced` an approval the door refused, and `needs-decision` (HEY-82) a decision a person owes. `reasons` is the re-reviewer's
   * verdict file, cut to {@link REREVIEW_REASONS_MAX} characters.
   */
  | Readonly<{ kind: "rereview"; url: string; head: string; verdict: Verdict; reasons: string }>
  /** What the board did with a stand-off (A11-290): routed it to the `planner` (the deciding agent) or the `worker`, or the deciding agent `decided` it (`detail` says how), or it was `settled` with no person: the head moved on or was approved after it. The board `contested` one itself (A11-553) when the worker answered a stale block with a reply and no push, and `recorded` the deciding agent's decision in the ticket's Decisions. */
  | Readonly<{ kind: "standoff"; url: string; head: string; step: "planner" | "worker" | "decided" | "settled" | "contested" | "recorded"; detail: string | null }>
  /** What the board did at the round cap (A11-343): routed the run to the `planner`, the planner `decided` to start one more round (`detail` is its Decision), marked the run `waiting` on a ticket, or the wait `resumed` as that ticket's pull request merged. */
  | Readonly<{ kind: "cap"; step: "planner" | "decided" | "waiting" | "resumed"; detail: string | null }>
  | Readonly<{ kind: "needs-you"; reason: string }>
  | WakeBody
  /** What the board's own push found when a worker handed back on a lost push access (A11-346): it `passed` (`detail` names the repositories, and the worker was told access is fine) or `failed` twice (`detail` is git's error, the `remote:` lines among it). The board pushed nothing more, and held no repository, when the run's pull request is in the merge queue (`pull-queued`) or has merged (`pull-merged`, HEY-188): `detail` is its address, and the worker was told. */
  | Readonly<{ kind: "push-check"; step: "passed" | "failed" | "pull-queued" | "pull-merged"; detail: string }>
  | Readonly<{ kind: "command-stopped"; command: string; pid: number; resource: "io" | "cpu"; heldMs: number; figure: string }>
  | Readonly<{ kind: "ticket-process"; name: string; step: TicketProcessStep; detail: string }>
  | Readonly<{ kind: "answered"; by: AnsweredBy }>
  | Readonly<{ kind: "pane-input"; by: "person" | "board"; sent: string }>
  /** The answerer answered the run's question from what is written down, instead of parking it for a person (A11-438): the answer's first line, its confidence (0 to 1) and the sources it cited, by label. */
  | Readonly<{ kind: "auto-answered"; answer: string; confidence: number; sources: readonly string[] }>
  | Readonly<{ kind: "published"; link: string | null }>
  | Readonly<{ kind: "merged"; url: string; commit?: string | null; mergedAt?: string | null }>
  /** `base` is the branch the pull request merges into, or null when the host did not say. */
  | Readonly<{ kind: "base-merge"; url: string; base: string | null; step: BaseMergeStep }>
  /**
   * The board reran a cancelled run of the required `checks` that blocked an approved, armed pull request at `head` (A11-342): each accepted rerun of a head is one of these, up to two (A11-403), and they are what bound it. `refused` is why the code host would not rerun it, in
   * its own first line: the board asks again at the next watch, up to three refusals for a head. `stopped` marks the one event a head gets when its third cancelled run was read and the board stopped rerunning (A11-403): it is no try, and it is written once.
   */
  | Readonly<{ kind: "cancelled-rerun"; url: string; head: string; checks: readonly string[]; refused?: string; stopped?: true }>
  /** `outcome` is the kind of outcome the run ended on, and `reason` the one it gave, where it has one. */
  | Readonly<{ kind: "finished"; outcome: string; reason?: string }>
  /** A failed write of the run's result to the tracker (A11-304): the `failures`th, and the first line of the error the tracker or the network gave. */
  | Readonly<{ kind: "tracker-write"; step: TrackerWriteStep; failures: number; error: string }>
  /** The round's transcript could not be read, so no outcome record was written for it (A11-430): `reason` says why. Its tokens are unknown, never 0. */
  | Readonly<{ kind: "outcome-unread"; reason: string }>
  | Readonly<{ kind: "dismissed" }>
  | Readonly<{ kind: "removed" }> & PlanKept
  | Readonly<{ kind: "requeued"; why: RequeueWhy; from?: EventChoice; to?: EventChoice; next?: true }>;

/** What a removed run held of its ticket's plan (HEY-248): the merged steps, none marked `open`, and the plan's step count, so that queueing the ticket again resumes at the next step. */
export type PlanKept = Readonly<{ steps?: readonly MergedStep[]; planSteps?: number }>;

/** One thing that happened to a run, at `at` (milliseconds). */
export type RunEvent = EventBody & Readonly<{ at: number }>;

/** The kinds of event a log holds. */
export type RunEventKind = RunEvent["kind"];

/** The log of ticket `key`, oldest event first; empty when it has none. */
export const logOf = (queue: Queue, key: string): readonly RunEvent[] => queue.runLog?.[key] ?? [];

/**
 * `queue` with the newest `queued` event of each ticket of `keys` marked with `origin`: queued by the board, for the reason it gives (A11-559). A ticket whose log holds no `queued` event is left as it is. PURE.
 * @param queue the queue the tickets were just added to
 * @param keys the tickets the board queued
 * @param mark who queued them and why, and which tickets were filed for a finding (HEY-324), whose event says so
 */
export function markQueuedBy(queue: Queue, keys: readonly string[], mark: QueuedOrigin & Readonly<{ findings?: ReadonlySet<string> }>): Queue {
  const { findings, ...origin } = mark;
  const marked = (key: string, events: readonly RunEvent[]): readonly RunEvent[] => {
    const at = events.findLastIndex((event) => event.kind === "queued");
    const added = { ...origin, ...(findings?.has(key) === true ? { finding: true as const } : {}) };
    return at === -1 ? events : events.map((event, index) => (index === at && event.kind === "queued" ? { ...event, ...added } : event));
  };
  const logs = Object.fromEntries(Object.entries(queue.runLog ?? {}).map(([key, events]) => [key, keys.includes(key) ? marked(key, events) : events]));
  return { ...queue, runLog: logs };
}

/**
 * `queue` with the `round` event just logged for ticket `key`, at `at`, marked as answering nobody's words (HEY-305). A log that does not end with it, as when the run was handed back instead, is left as it is. PURE.
 * @param queue the queue the round was just queued on
 * @param key the ticket's key
 * @param at when the round was queued
 */
export function markStateOnly(queue: Queue, key: string, at: number): Queue {
  const log = logOf(queue, key);
  const last = log.at(-1);
  if (last?.kind !== "round" || last.at !== at) return queue;
  return { ...queue, runLog: { ...queue.runLog, [key]: [...log.slice(0, -1), { ...last, stateOnly: true }] } };
}

/**
 * What the code host said of how a pull request merged (HEY-171), as a `merged` event carries it: `commit` is the full SHA of the commit that merged it, and `mergedAt` when it merged (ISO), each null when the host did not say. Both are absent from
 * an event no read has reached yet, and from one logged before they were kept.
 */
export type MergedWith = Readonly<{ commit: string | null; mergedAt: string | null }>;

/**
 * `queue` with the `merged` event of the pull request `pull` names amended in place with `merged`'s commit and time (HEY-171), the way {@link markQueuedBy} amends a `queued` event. An event that already holds a commit (null counts: the host was
 * asked and did not say) is left as it is, and so is a log with no such event. PURE.
 * @param queue the queue whose log is amended
 * @param pull the ticket's key and the pull request's address
 * @param merged the commit and time the host read
 */
export function markMergedWith(queue: Queue, pull: Readonly<{ key: string; url: string }>, merged: MergedWith): Queue {
  const events = queue.runLog?.[pull.key];
  if (events === undefined) return queue;
  const amended = events.map((event) => (event.kind === "merged" && event.url === pull.url && event.commit === undefined ? { ...event, ...merged } : event));
  return { ...queue, runLog: { ...queue.runLog, [pull.key]: amended } };
}

/**
 * Whether the last thing that happened to ticket `key`'s run on this board left the ticket to a person ({@link leftToAPersonBy}). PURE.
 * @param queue the queue, whose run log is read
 * @param key the ticket's key
 */
export const leftToAPerson = (queue: Queue, key: string): boolean => leftToAPersonBy(queue, key) !== null;

/**
 * How the last thing that happened to ticket `key`'s run on this board left the ticket to a person: `removed` when a person took the queued run off the board, `needs-human` when the run ended with that outcome (the run log does not keep which
 * item of the escalation list it named, so every such end counts), or null when it did not. PURE.
 * @param queue the queue, whose run log is read
 * @param key the ticket's key
 */
export function leftToAPersonBy(queue: Queue, key: string): "removed" | "needs-human" | null {
  const last = logOf(queue, key).findLast(({ kind }) => kind === "finished" || kind === "queued" || kind === "started" || kind === "removed");
  if (last?.kind === "removed") return "removed";
  return last?.kind === "finished" && last.outcome === "needs-human" ? "needs-human" : null;
}

/** Whether ticket `key`'s log holds an event that `matches`. */
export const logHas = (queue: Queue, key: string, matches: (event: RunEvent) => boolean): boolean => logOf(queue, key).some(matches);

/**
 * Append `body` to ticket `key`'s log, at `at`, count a Needs-you event as one person-intervention that day (A11-257) and an answer by who gave it (A11-438), and keep the log's last {@link RUN_LOG_MAX} events and the logs of the {@link GONE_LOGS_MAX} tickets that ended most recently. With no `at` it logs nothing:
 * a caller that has no clock is a pure helper's, which records no time. PURE.
 */
export function logEvent(queue: Queue, key: string, at: number | undefined, body: EventBody): Queue {
  if (at === undefined) return queue;
  const event: RunEvent = { ...withStopNamed(queue, key, body), at };
  const kept = [...logOf(queue, key), event].slice(-RUN_LOG_MAX);
  const logged = { ...queue, runLog: withoutOldGone(queue, { ...queue.runLog, [key]: kept }) };
  if (repeats(queue, key, event)) return logged;
  return countedOf(body)?.(logged, at) ?? logged;
}

/**
 * `body`, an event of ticket `key` on `queue`, with a Needs-you reason that says which item of the escalation list it is, or that it is on none (HEY-136): every writer's event passes here, so the board's own stops are named as a run's are. A talk session's stop
 * only says it waits for the person in its terminal, and stays as written. PURE.
 */
function withStopNamed(queue: Queue, key: string, body: EventBody): EventBody {
  const entry = queue.entries.find((each) => each.ticket.key === key);
  if (body.kind !== "needs-you" || entry?.talk === true) return body;
  const reason = boardStopReason(body.reason, itemAsked(entry?.outcome, (asked) => shortReason(asked) === body.reason));
  return { ...body, reason: shortReason(reason) ?? reason };
}

/** The first line of `text`, trimmed and cut to a short line; null when it has no words. PURE. */
export function shortReason(text: string): string | null {
  const line = text.split("\n").map((each) => each.trim()).find((each) => each !== "");
  if (line === undefined) return null;
  return line.length > REASON_MAX ? `${line.slice(0, REASON_MAX - 1)}…` : line;
}

/**
 * How an event counts in the day's tally, or undefined when it does not: a Needs-you card is a person-intervention (A11-257), and a question answered by the answerer, or by a person through the answer route, is counted
 * apart by who answered it (A11-438). PURE.
 */
function countedOf(body: EventBody): ((queue: Queue, at: number) => Queue) | undefined {
  if (body.kind === "needs-you") return countNeedsYou;
  if (body.kind === "auto-answered") return countAutoAnswer;
  return body.kind === "answered" && body.by === "answer" ? countPersonAnswer : undefined;
}

/** Whether `event` is the one ticket `key`'s log ends with, the same at the same time: logged twice, it is one person-intervention. */
function repeats(queue: Queue, key: string, event: RunEvent): boolean {
  const last = logOf(queue, key).at(-1);
  return last !== undefined && JSON.stringify(last) === JSON.stringify(event);
}

/** The logs with those of tickets no longer on the queue cut to the {@link GONE_LOGS_MAX} whose last event is newest, a tie going to the one logged later. PURE. */
function withoutOldGone(queue: Queue, logs: Readonly<Record<string, readonly RunEvent[]>>): Readonly<Record<string, readonly RunEvent[]>> {
  const onQueue = new Set(queue.entries.map((entry) => entry.ticket.key));
  const gone = Object.keys(logs).filter((key) => !onQueue.has(key));
  if (gone.length <= GONE_LOGS_MAX) return logs;
  const lastAt = (key: string): number => logs[key]?.at(-1)?.at ?? 0;
  const dropped = new Set(gone.map((key, order) => ({ key, order })).sort((a, b) => lastAt(b.key) - lastAt(a.key) || b.order - a.order).slice(GONE_LOGS_MAX).map(({ key }) => key));
  return Object.fromEntries(Object.entries(logs).filter(([key]) => !dropped.has(key)));
}
