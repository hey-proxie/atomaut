import { stalledAfterMerge } from "../board-view/plan-steps.ts";
import type { PlanStep } from "../board-view/plan-steps.types.ts";
import { enqueue, find, replace, type Entry, type PlanFirst, type Queue, type RunChoice } from "./queue-entries-and-outcomes.ts";
import { continuationOf, queueContinuation, queueNextStep } from "./queue-next-step.ts";
import { logEvent } from "./run-log.ts";
import type { Ticket } from "../ticket-source/source.ts";

/**
 * What queuing a ticket already on the board did to its model and effort (A11-543):
 * `changed` for a queued run, which now starts on the new choice; `next-round` for a run that has started or finished, whose live round keeps the
 * choice it started on and whose next round takes the new one; `unchanged` when the choice was already the record's.
 */
export type RechooseOutcome = "changed" | "next-round" | "unchanged";

/** What `rechoose` did to one key: its outcome, and the choice the record held before. */
export type RechooseResult = Readonly<{ outcome: RechooseOutcome; from: RunChoice }>;

/**
 * What queuing a finished run did (HEY-106), which no choice of model and effort answers: `next-step` when it queued the plan step that remains, `finished` when it queued nothing, since a finished run is no queued one. `from` is the choice the record held before,
 * when the request changed it.
 */
export type FinishedOutcome = "next-step" | "finished";

/** What queuing one key already on the board did: a {@link RechooseResult}, or what it did to a finished run, with the `why` of a run it did not queue. */
type AgainResult = Readonly<{ outcome: RechooseOutcome | FinishedOutcome; from?: RunChoice; why?: string }>;

/** Ticket `key` is queued again on `choice` at `now`. */
export type Rechoice = Readonly<{ key: string; choice: RunChoice; now: number }>;

/**
 * What the board holds for one key after a queue request, read back from the stored record: `queued` for a ticket the request added, otherwise what `rechoose` did, or what queuing a finished run did (HEY-106). `from` is the choice the record held before, for `changed`,
 * `next-round` and a finished run whose choice the request changed. `step` is the plan step a `next-step` run is queued for, `remains` and `merged` are what a `next-step` run with no step is queued for (HEY-225: the declared words, and the pull requests that merged), and `why` is why a `finished` run was not queued.
 */
export type QueuedChoice = Readonly<{ key: string; outcome: "queued" | RechooseOutcome | FinishedOutcome; model: string; effort: string; from?: RunChoice; step?: PlanStep; remains?: string; merged?: readonly string[]; why?: string }>;

/**
 * The tickets a person's Queue sends, on `choice`, at `now`, and the plan-first choice the new ones are planned on, when they are. With `keepExisting`, a ticket already on
 * the queue keeps the choice it has: the request named none of its own, so `choice` is only the person's saved one, which is for new tickets.
 */
export type QueueRequest = Readonly<{ tickets: readonly Ticket[]; choice: RunChoice; now: number; planFirst: PlanFirst | null; keepExisting?: boolean }>;

/**
 * Queue the `request`'s tickets, as Queue does: each not on `queue` is added ({@link enqueue}, which throws, adding nothing, for a parent), and each already on it is
 * queued again on the request's choice ({@link rechoose}). The choices answer each ticket, read back from the queue they leave, never from the request. PURE.
 */
export function queueOnChoice(queue: Queue, request: QueueRequest): Readonly<{ queue: Queue; choices: readonly QueuedChoice[] }> {
  const { tickets, choice, now, planFirst, keepExisting = false } = request;
  const added = enqueue(queue, tickets, { choice, now, planFirst });
  const again = tickets.filter(({ key }) => find(queue, key) !== undefined);
  const rechosen = again.reduce<Readonly<{ queue: Queue; results: ReadonlyMap<string, AgainResult> }>>((so, { key }) => {
    const done = againOn(so.queue, { key, choice, now }, keepExisting ? keep : rechoose);
    return done.result === undefined ? so : { queue: done.queue, results: new Map([...so.results, [key, done.result]]) };
  }, { queue: added, results: new Map() });
  return { queue: rechosen.queue, choices: tickets.flatMap(({ key }) => choiceRead(rechosen.queue, key, rechosen.results.get(key))) };
}

/** What queuing a ticket already on the queue does to its choice: {@link rechoose} takes the choice named, {@link keep} leaves the one it has. */
type Choosing = (queue: Queue, again: Rechoice) => ReturnType<typeof rechoose>;

/** `queue` as it is, and the `unchanged` result for the ticket of `again`, which is on it. PURE. */
const keep: Choosing = (queue, again) => kept(queue, again.key);

/** Queue `again`'s ticket, which is on `queue`, again: a finished run is {@link queueFinished}; any other takes the choice as `choose` does. PURE. */
function againOn(queue: Queue, again: Rechoice, choose: Choosing): Readonly<{ queue: Queue; result: AgainResult | undefined }> {
  return find(queue, again.key)?.phase === "finished" ? queueFinished(queue, again, choose) : choose(queue, again);
}

/**
 * Queue the ticket of `again`, a finished run on `queue` (HEY-106). A finished run is not a queued one, so it is never answered `unchanged`. Its choice is stored first, as `choose` does ({@link rechoose} for a run that has started), so the step takes it. When
 * its partial pull requests merged and a step of the plan remains, that step is queued as the board's own sweep does ({@link queueNextStep}), and the answer is `next-step`. Otherwise nothing is queued and the answer is `finished`, with why. PURE.
 */
function queueFinished(queue: Queue, again: Rechoice, choose: Choosing): Readonly<{ queue: Queue; result: AgainResult }> {
  const { key, choice, now } = again;
  const rechosen = choose(queue, again);
  const changed = rechosen.result?.outcome === "next-round" ? rechosen.result : undefined;
  const from = changed === undefined ? {} : { from: changed.from };
  const stored = changed === undefined ? undefined : choice;
  const entry = find(rechosen.queue, key)!;
  const next = continuationOf(entry);
  if (next === null || "refused" in next) return { queue: rechosen.queue, result: { outcome: "finished", ...from, why: notQueuedWhy(entry, stored, next?.refused) } };
  if ("step" in next) return { queue: queueNextStep(rechosen.queue, key, { step: next.step, now }), result: { outcome: "next-step", ...from } };
  return { queue: queueContinuation(rechosen.queue, { key, continues: next, now }), result: { outcome: "next-step", ...from } };
}

/** Why queuing the finished run `entry` queued nothing: the `refused` sentence of a merged partial run Queue does not continue (HEY-225), else the card's own sentence when its partial pull requests merged and left no step to queue, else that a finished run is not queued. `stored` is the choice the request stored, said to apply from the run's next round. PURE. */
function notQueuedWhy(entry: Entry, stored: RunChoice | undefined, refused: string | undefined): string {
  const said = refused ?? stalledAfterMerge(entry) ?? `its run is finished (${entry.outcome?.kind ?? "no outcome"}); queue starts no finished run`;
  return stored === undefined ? said : `${said}; ${stored.model} at ${stored.effort} effort is stored and applies from its next round`;
}

/** `queue` as it is, and the `unchanged` result for `key`, which is on it. PURE. */
function kept(queue: Queue, key: string): ReturnType<typeof rechoose> {
  const { model, effort } = find(queue, key)!;
  return { queue, result: { outcome: "unchanged", from: { model, effort } } };
}

/** The choice `queue` holds for `key`, with the `result` of queuing it again on it (none for a key just added), or nothing when `key` is not on it. PURE. */
function choiceRead(queue: Queue, key: string, result: AgainResult | undefined): QueuedChoice[] {
  const entry = find(queue, key);
  if (entry === undefined) return [];
  const { model, effort } = entry;
  const moved = result?.from !== undefined && result.outcome !== "unchanged";
  return [{ key, outcome: result?.outcome ?? "queued", model, effort, ...(moved ? { from: result.from } : {}), ...(result?.outcome === "next-step" ? nextOf(entry) : {}), ...(result?.why === undefined ? {} : { why: result.why }) }];
}

/** What the queued run `entry` is for, as a `next-step` answer says it (HEY-225): its plan step, or, for a continuation of work no step names, what remains and the pull requests that merged. PURE. */
function nextOf(entry: Entry): Pick<QueuedChoice, "step" | "remains" | "merged"> {
  const step = stepQueued(entry);
  if (step !== null) return { step };
  return entry.continues === undefined ? {} : { remains: entry.continues.remains, merged: entry.continues.prs };
}

/** The plan step the queued run `entry` is for: the step it is a further part of (HEY-353), else the one after the last recorded as finished, or none for a continuation of work no step names (HEY-225). PURE. */
function stepQueued(entry: Entry): PlanStep | null {
  if (entry.continues?.part !== undefined) return entry.continues.part;
  const last = entry.continues === undefined ? entry.steps?.at(-1) : undefined;
  return last === undefined ? null : { step: last.step + 1, of: last.of };
}

const sameChoice = (a: RunChoice, b: RunChoice): boolean => a.model === b.model && a.effort === b.effort;

/**
 * Queue the ticket of `again`, which is already on `queue`, on the choice it names. Only its `model` and `effort` change: its batch, blockers, plan, paths and every other
 * field stay. A run that has started or finished keeps its live round on what it started with, and every later round (a feedback round, a retry, the next step) reads the
 * entry's own fields, so the change is stored now and takes effect from its next round. A change is logged as `requeued` with `why: "choice"`, naming the old and the new; an
 * equal choice changes and logs nothing. A key not on the queue is left alone, and has no result. PURE.
 */
export function rechoose(queue: Queue, again: Rechoice): Readonly<{ queue: Queue; result: RechooseResult | undefined }> {
  const { key, choice, now } = again;
  const entry = find(queue, key);
  if (entry === undefined) return { queue, result: undefined };
  const from: RunChoice = { model: entry.model, effort: entry.effort };
  const to: RunChoice = { model: choice.model, effort: choice.effort };
  if (sameChoice(from, to)) return { queue, result: { outcome: "unchanged", from } };
  const started = entry.phase !== "queued";
  const logged = logEvent(replace(queue, key, (each) => ({ ...each, ...to })), key, { at: now, body: { kind: "requeued", why: "choice", from, to, ...(started ? { next: true as const } : {}) } });
  return { queue: logged, result: { outcome: started ? "next-round" : "changed", from } };
}
