// @ts-check
import { countAutoAnswer, countNeedsYou, countPersonAnswer } from "./interventions.ts";
import { boardStopReason, itemAsked } from "../decisions/escalation.ts";
import type { Verdict } from "../../review/review-verdict.types.ts";
import type { Woke } from "../wait-on/wait-types.ts";
import type { MergedStep } from "../board-view/plan-steps.types.ts";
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

/**
 * What happened, without its time. A `planned` event's `link` is the ticket's address, where the plan is attached.
 * A `round`'s `reason` is the first line of the feedback or the conflict, or null for a round no text started. A `round-dropped` event is a queued round whose pull requests all merged or closed before it started: its `cause` and `reason` are those of the `round` event that queued it, or null when the log holds none; `merged` is the pull requests of it that had merged, by address, and `unread` those the host could not say the state of. `approved` marks a queued round that ended with no worker because the reviewer approved those heads: a Decisions round's after reading the decision, or one for requested changes (HEY-363). `stateOnly` marks a `round` that answers only red checks, a conflict or a queue removal, which a merge settles. `blocks` marks a `round` that answers only the reviewer's requested changes, at those heads, which an approval ends (HEY-363).
 * A `decision-held` event says a change of the ticket's Decisions could get no round (HEY-348): `held` with the first added line and why no round started, and `cleared` when the change was taken back. `atWork` marks one held while its run was at work. A `dismissed` event's `left` is a pull request still open as the run left the board with a decision held. See `held-decisions.ts`.
 * A `rereview` event is what a re-review of a blocked head came to when the verdict door refused it for an equal patch: `not-convinced` is "rereview: still not convinced", `convinced` an approval the door refused, and `needs-decision` a decision a person owes. `reasons` is the re-reviewer's verdict file, cut to {@link REREVIEW_REASONS_MAX} characters.
 * A `standoff` event is what the board did with a stand-off: it routed it to the `planner` (the deciding agent) or the `worker`, or the deciding agent `decided` it (`detail` says how), or it was `settled` with no person: the head moved on or was approved after it. The board `contested` one itself when the worker answered a stale block with a reply and no push, and `recorded` the deciding agent's decision in the ticket's Decisions.
 * A `cap` event is what the board did at the round cap: it routed the run to the `planner`, the planner `decided` to start one more round (`detail` is its Decision), it marked the run `waiting` on a ticket, or the wait `resumed` as that ticket's pull request merged.
 * An `auto-answered` event is a question the answerer answered from what is written down, instead of parking it for a person: the answer's first line, its confidence (0 to 1) and the sources it cited, by label.
 * A `push-check` event is what the board's own push found when a worker handed back on a lost push access: it `passed` (`detail` names the repositories, and the worker was told access is fine) or `failed` twice (`detail` is git's error, the `remote:` lines among it). The board pushed nothing more, and held no repository, when the run's pull request is in the merge queue (`pull-queued`) or has merged (`pull-merged`): `detail` is its address, and the worker was told.
 * A `base-merge` event's `base` is the branch the pull request merges into, or null when the host did not say.
 * A `cancelled-rerun` event is a rerun of a cancelled run of the required `checks` that blocked an approved, armed pull request at `head`: each accepted rerun of a head is one of these, up to two, and they are what bound it. `refused` is why the code host would not rerun it, in its own first line: the board asks again at the next watch, up to three refusals for a head. `stopped` marks the one event a head gets when its third cancelled run was read and the board stopped rerunning: it is no try, and it is written once.
 * A `finished` event's `outcome` is the kind of outcome the run ended on, and `reason` the one it gave, where it has one.
 * A `tracker-write` event is a failed write of the run's result to the tracker: the `failures`th, and the first line of the error the tracker or the network gave.
 * An `outcome-unread` event is a round whose transcript could not be read, so no outcome record was written for it: `reason` says why. Its tokens are unknown, never 0.
 */
type EventBody =
  | Readonly<{ kind: "queued"; model: string; effort: string; planFirst: boolean; by?: QueuedOrigin["by"]; reason?: QueuedOrigin["reason"]; finding?: true }>
  | Readonly<{ kind: "planned"; link: string | null }>
  | Readonly<{ kind: "started"; model: string; effort: string; instance: string | null }>
  | Readonly<{ kind: "round"; cause: RoundCause; reason: string | null; stateOnly?: true; blocks?: readonly ApprovedPull[] }>
  | Readonly<{ kind: "round-dropped"; cause: RoundCause | null; reason: string | null; merged?: readonly string[]; unread?: readonly string[]; approved?: readonly ApprovedPull[] }>
  | Readonly<{ kind: "decision-held"; step: "held"; reason: string | null; why: string; atWork?: true }>
  | Readonly<{ kind: "decision-held"; step: "cleared" }>
  | Readonly<{ kind: "pr-opened"; url: string }>
  | Readonly<{ kind: "verdict"; url: string; head: string; review: "approved" | "changes-requested" }>
  | Readonly<{ kind: "rereview"; url: string; head: string; verdict: Verdict; reasons: string }>
  | Readonly<{ kind: "standoff"; url: string; head: string; step: "planner" | "worker" | "decided" | "settled" | "contested" | "recorded"; detail: string | null }>
  | Readonly<{ kind: "cap"; step: "planner" | "decided" | "waiting" | "resumed"; detail: string | null }>
  | Readonly<{ kind: "needs-you"; reason: string }>
  | WakeBody
  | Readonly<{ kind: "push-check"; step: "passed" | "failed" | "pull-queued" | "pull-merged"; detail: string }>
  | Readonly<{ kind: "command-stopped"; command: string; pid: number; resource: "io" | "cpu"; heldMs: number; figure: string }>
  | Readonly<{ kind: "ticket-process"; name: string; step: TicketProcessStep; detail: string }>
  | Readonly<{ kind: "answered"; by: AnsweredBy }>
  | Readonly<{ kind: "pane-input"; by: "person" | "board"; sent: string }>
  | Readonly<{ kind: "auto-answered"; answer: string; confidence: number; sources: readonly string[] }>
  | Readonly<{ kind: "published"; link: string | null }>
  | Readonly<{ kind: "merged"; url: string; commit?: string | null; mergedAt?: string | null }>
  | Readonly<{ kind: "base-merge"; url: string; base: string | null; step: BaseMergeStep }>
  | Readonly<{ kind: "cancelled-rerun"; url: string; head: string; checks: readonly string[]; refused?: string; stopped?: true }>
  | Readonly<{ kind: "finished"; outcome: string; reason?: string }>
  | Readonly<{ kind: "tracker-write"; step: TrackerWriteStep; failures: number; error: string }>
  | Readonly<{ kind: "outcome-unread"; reason: string }>
  | Readonly<{ kind: "dismissed"; left?: string }>
  | Readonly<{ kind: "removed" }> & PlanKept
  | Readonly<{ kind: "requeued"; why: RequeueWhy; from?: EventChoice; to?: EventChoice; next?: true }>;

/** What a removed run held of its ticket's plan (HEY-248): the merged steps, none marked `open`, and the plan's step count, so that queueing the ticket again resumes at the next step. */
export type PlanKept = Readonly<{ steps?: readonly MergedStep[]; planSteps?: number }>;

/** One thing that happened to a run, at `at` (milliseconds). */
export type RunEvent = EventBody & Readonly<{ at: number }>;

/** The kinds of event a log holds. */
export type RunEventKind = RunEvent["kind"];

/**
 * The log of ticket `key`, oldest event first; empty when it has none. The log is kept on the queue by ticket, not on the entry: `dismiss` and `remove` delete the entry, and the re-queues rebuild it from named fields, so a log on the entry would lose its last line.
 * @param queue the queue whose run log is read
 * @param key the ticket's key
 */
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
  return markRound(queue, { key, at }, { stateOnly: true });
}

/**
 * `queue` with the `round` event just logged for ticket `key`, at `at`, marked as answering only the reviewer's requested changes on `blocks` (HEY-363), as {@link markStateOnly} marks its own. PURE.
 * @param queue the queue the round was just queued on
 * @param round the round's ticket and when it was queued
 * @param round.key the ticket's key
 * @param round.at when the round was queued
 * @param blocks the pull requests whose requested changes the round answers, with the head of each
 */
export function markBlocks(queue: Queue, round: Readonly<{ key: string; at: number }>, blocks: readonly ApprovedPull[]): Queue {
  return markRound(queue, round, { blocks });
}

/** `queue` with `mark` on the `round` event that ends the log of `key` and was logged at `at`; as it is when the log does not end with one. PURE. */
function markRound(queue: Queue, { key, at }: Readonly<{ key: string; at: number }>, mark: Readonly<{ stateOnly?: true; blocks?: readonly ApprovedPull[] }>): Queue {
  const log = logOf(queue, key);
  const last = log.at(-1);
  if (last?.kind !== "round" || last.at !== at) return queue;
  return { ...queue, runLog: { ...queue.runLog, [key]: [...log.slice(0, -1), { ...last, ...mark }] } };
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

/**
 * Whether ticket `key`'s log holds an event that `matches`.
 * @param queue the queue whose run log is read
 * @param key the ticket's key
 * @param matches the test an event must pass
 */
export const logHas = (queue: Queue, key: string, matches: (event: RunEvent) => boolean): boolean => logOf(queue, key).some(matches);

/**
 * Append `body` to ticket `key`'s log, at `at`, count a Needs-you event as one person-intervention that day (A11-257) and an answer by who gave it (A11-438), and keep the log's last {@link RUN_LOG_MAX} events and the logs of the {@link GONE_LOGS_MAX} tickets that ended most recently. With no `at` it logs nothing:
 * a caller that has no clock is a pure helper's, which records no time. PURE.
 * @param queue the queue the event is logged on
 * @param key the ticket's key
 * @param options when the event happened, and the event without its time
 * @param options.at when the event happened, in milliseconds, or undefined to log nothing
 * @param options.body the event, without its time
 */
export function logEvent(queue: Queue, key: string, { at, body }: { at: number | undefined; body: EventBody }): Queue {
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
 * @param queue the queue the event is logged on
 * @param key the ticket's key
 * @param body the event to name
 */
function withStopNamed(queue: Queue, key: string, body: EventBody): EventBody {
  const entry = queue.entries.find((each) => each.ticket.key === key);
  if (body.kind !== "needs-you" || entry?.talk === true) return body;
  const reason = boardStopReason(body.reason, itemAsked(entry?.outcome, (asked) => shortReason(asked) === body.reason));
  return { ...body, reason: shortReason(reason) ?? reason };
}

/**
 * The first line of `text`, trimmed and cut to a short line; null when it has no words. PURE.
 * @param text the text whose first line is kept
 */
export function shortReason(text: string): string | null {
  const line = text.split("\n").map((each) => each.trim()).find((each) => each !== "");
  if (line === undefined) return null;
  return line.length > REASON_MAX ? `${line.slice(0, REASON_MAX - 1)}…` : line;
}

/**
 * How an event counts in the day's tally, or undefined when it does not: a Needs-you card is a person-intervention (A11-257), and a question answered by the answerer, or by a person through the answer route, is counted
 * apart by who answered it (A11-438). PURE.
 * @param body the event being logged
 */
function countedOf(body: EventBody): ((queue: Queue, at: number) => Queue) | undefined {
  if (body.kind === "needs-you") return countNeedsYou;
  if (body.kind === "auto-answered") return countAutoAnswer;
  return body.kind === "answered" && body.by === "answer" ? countPersonAnswer : undefined;
}

/**
 * Whether `event` is the one ticket `key`'s log ends with, the same at the same time: logged twice, it is one person-intervention.
 * @param queue the queue whose run log is read
 * @param key the ticket's key
 * @param event the event to compare with the log's last one
 */
function repeats(queue: Queue, key: string, event: RunEvent): boolean {
  const last = logOf(queue, key).at(-1);
  return last !== undefined && JSON.stringify(last) === JSON.stringify(event);
}

/**
 * The logs with those of tickets no longer on the queue cut to the {@link GONE_LOGS_MAX} whose last event is newest, a tie going to the one logged later. PURE.
 * @param queue the queue whose entries say which tickets are still on it
 * @param logs the run logs to cut, by ticket key
 */
function withoutOldGone(queue: Queue, logs: Readonly<Record<string, readonly RunEvent[]>>): Readonly<Record<string, readonly RunEvent[]>> {
  const onQueue = new Set(queue.entries.map((entry) => entry.ticket.key));
  const gone = Object.keys(logs).filter((key) => !onQueue.has(key));
  if (gone.length <= GONE_LOGS_MAX) return logs;
  const lastAt = (key: string): number => logs[key]?.at(-1)?.at ?? 0;
  const dropped = new Set(gone.map((key, order) => ({ key, order })).sort((a, b) => lastAt(b.key) - lastAt(a.key) || b.order - a.order).slice(GONE_LOGS_MAX).map(({ key }) => key));
  return Object.fromEntries(Object.entries(logs).filter(([key]) => !dropped.has(key)));
}
