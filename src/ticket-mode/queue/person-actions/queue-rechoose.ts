import { present } from "../../../lib/present.ts";
import type { PlanStep } from "../../board-view/steps/plan-steps.types.ts";
import { stalledAfterMerge } from "../../board-view/steps/plan-steps/after-merge.ts";
import { isFilledTicket } from "../../filled-tickets/filled.ts";
import type { Entry, Queue, RunChoice } from "../queue-entries-and-outcomes.ts";
import { enqueue, find, replace } from "../queue-entries-and-outcomes.ts";
import { logEvent, markTakenOver } from "../run-log.ts";
import { continuationOf, queueContinuation, queueNextStep } from "../steps/queue-next-step.ts";
import type { AgainAnswer, AgainResult, Choosing, FinishedAnswer, QueuedChoice, QueueOnChoiceResult, QueueRequest, Rechoice, RechooseAnswer, RechosenSoFar } from "./queue-rechoose.types.ts";

/**
 * Queue the `request`'s tickets, as Queue does: each not on `queue` is added ({@link enqueue}, which throws, adding nothing, for a parent), and each already on it is
 * queued again on the request's choice ({@link rechoose}). One the board had filled becomes a person's when a person asks (HEY-632, {@link takeOver}). The choices answer each ticket, read back from the queue they leave, never from the request. PURE.
 */
export function queueOnChoice(queue: Queue, request: QueueRequest): QueueOnChoiceResult {
  const { tickets, choice, now, planFirst, keepExisting = false, byPerson = false } = request;
  const added = enqueue(queue, tickets, { choice, now, planFirst: planFirst ?? undefined });
  const again = tickets.filter(({ key }) => find(queue, key) !== undefined);
  let rechosen: RechosenSoFar = { queue: added, results: new Map() };
  for (const { key } of again) {
    const done = againOn(rechosen.queue, { key, choice, now }, keepExisting ? keep : rechoose);
    if (done.result !== undefined) rechosen = { queue: done.queue, results: new Map([...rechosen.results, [key, done.result]]) };
  }
  const choices = tickets.flatMap(({ key }) => choiceRead(rechosen.queue, key, rechosen.results.get(key)));
  return byPerson ? takeOver(queue, { queue: rechosen.queue, choices }) : { queue: rechosen.queue, choices };
}

/** What a person's request leaves, its `queue` and `choices`, with every ticket the board had filled on `before` made theirs, and said so in its choice (HEY-632). A finished run that queued nothing stays the board's. PURE. */
function takeOver(before: Queue, { queue, choices }: QueueOnChoiceResult): QueueOnChoiceResult {
  let taken = queue;
  const said = choices.map((choice) => {
    if (choice.outcome === "queued" || choice.outcome === "finished" || !isFilledTicket(before, choice.key)) return choice;
    taken = markTakenOver(taken, choice.key);
    return { ...choice, takenOver: true as const };
  });
  return { queue: taken, choices: said };
}


/** `queue` as it is, and the `unchanged` result for the ticket of `again`, which is on it. PURE. */
const keep: Choosing = (queue, again) => kept(queue, again.key);

/** Queue `again`'s ticket, which is on `queue`, again: a finished run is {@link queueFinished}; any other takes the choice as `choose` does. PURE. */
function againOn(queue: Queue, again: Rechoice, choose: Choosing): AgainAnswer {
  return find(queue, again.key)?.phase === "finished" ? queueFinished(queue, again, choose) : choose(queue, again);
}

/**
 * Queue the ticket of `again`, a finished run on `queue` (HEY-106). A finished run is not a queued one, so it is never answered `unchanged`. Its choice is stored first, as `choose` does ({@link rechoose} for a run that has started), so the step takes it. When
 * its partial pull requests merged and a step of the plan remains, that step is queued as the board's own sweep does ({@link queueNextStep}), and the answer is `next-step`. Otherwise nothing is queued and the answer is `finished`, with why. PURE.
 */
function queueFinished(queue: Queue, again: Rechoice, choose: Choosing): FinishedAnswer {
  const { key, choice, now } = again;
  const rechosen = choose(queue, again);
  const changed = rechosen.result?.outcome === "next-round" ? rechosen.result : undefined;
  const from = changed === undefined ? {} : { from: changed.from };
  const stored = changed === undefined ? undefined : choice;
  const entry = present(find(rechosen.queue, key), "the finished run queued again");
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
function kept(queue: Queue, key: string): RechooseAnswer {
  const { model, effort } = present(find(queue, key), "the run already on the queue");
  return { queue, result: { outcome: "unchanged", from: { model, effort } } };
}

/** The choice `queue` holds for `key`, with the `result` of queuing it again on it (none for a key just added), or nothing when `key` is not on it. PURE. */
function choiceRead(queue: Queue, key: string, result: AgainResult | undefined): QueuedChoice[] {
  const entry = find(queue, key);
  if (entry === undefined) return [];
  const { model, effort } = entry;
  const isMoved = result?.from !== undefined && result.outcome !== "unchanged";
  return [{ key, outcome: result?.outcome ?? "queued", model, effort, ...(isMoved && { from: result.from }), ...((result?.outcome === "next-step") && nextOf(entry)), ...(result?.why !== undefined && { why: result.why }) }];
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

const isSameChoice = (a: RunChoice, b: RunChoice): boolean => a.model === b.model && a.effort === b.effort;

/**
 * Queue the ticket of `again`, which is already on `queue`, on the choice it names. Only its `model` and `effort` change: its batch, blockers, plan, paths and every other
 * field stay. A run that has started or finished keeps its live round on what it started with, and every later round (a feedback round, a retry, the next step) reads the
 * entry's own fields, so the change is stored now and takes effect from its next round. A change is logged as `requeued` with `why: "choice"`, naming the old and the new; an
 * equal choice changes and logs nothing. A key not on the queue is left alone, and has no result. PURE.
 */
export function rechoose(queue: Queue, again: Rechoice): RechooseAnswer {
  const { key, choice, now } = again;
  const entry = find(queue, key);
  if (entry === undefined) return { queue, result: undefined };
  const from: RunChoice = { model: entry.model, effort: entry.effort };
  const to: RunChoice = { model: choice.model, effort: choice.effort };
  if (isSameChoice(from, to)) return { queue, result: { outcome: "unchanged", from } };
  const isStarted = entry.phase !== "queued";
  const logged = logEvent(replace(queue, key, (each) => ({ ...each, ...to })), key, { at: now, body: { kind: "requeued", why: "choice", from, to, ...(isStarted && { next: true as const }) } });
  return { queue: logged, result: { outcome: isStarted ? "next-round" : "changed", from } };
}
