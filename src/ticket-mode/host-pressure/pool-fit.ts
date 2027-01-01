// @ts-check
/**
 * Admission by fit, as the pool asks it (HEY-143): before a run, a reviewer, the publish run or a new-ticket run starts. What does not fit waits with its reason, and is asked again on the next pass.
 *
 * A HOST NOBODY HAS LOOKED AT HOLDS NOTHING BACK: a pool given no `hostView`, as in every test that names none, starts as before.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import type { PullRead } from "../board-view/pull-reviews/pull-review-state.types.ts";
import { filledRunsOf } from "../filled-tickets/filled.ts";
import { filledHolding, giveWayReading, hasPendingFleetJob, isNewFilledStart, placeCheckOf } from "../filled-tickets/give-way.ts";
import type { HasPlace, IsFilled, LineOf } from "../filled-tickets/give-way.types.ts";
import { githubGate } from "../github-line/gate.ts";
import type { GithubGate } from "../github-line/gate.types.ts";
import { tellFromBoard } from "../pane-screen/pool-pane-input.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, updateEach } from "../pool/pool-state.ts";
import { liveRunCount } from "../queue/live-runs.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { isLive } from "../queue/queue-entries-and-outcomes.ts";
import { runOf } from "../queue/queue-transitions.ts";
import { keptSlots } from "../queue-store/queue/held-back.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { admit } from "./admission.ts";
import type { Candidate } from "./admission.types.ts";
import type { Admitting, FilledStarts, FitGate, FitState, PassSoFar, RunWait, Start, Wait, WaitOf, WithFitWait } from "./pool-fit.types.ts";
import { roleOf, ticketRunKeys } from "./run-keys.ts";



export const newFitState = (): FitState => ({ claims: [], waits: new Map(), reviewerKeys: new Map(), said: new Set(), owed: new Map(), starting: new Set() });

/** {@link waitFor} on `context`, for `candidate`, which is no queue entry and is called `label`: its wait is kept for the board until it is admitted. */
export function waitKept(context: PoolContext, label: string, candidate: Candidate): Wait | null {
  const wait = waitFor(context, label, candidate);
  if (wait === null) context.fit.waits.delete(label);
  else context.fit.waits.set(label, wait);
  return wait;
}

/** The labels `short-run-turn/turn.ts`'s `boardRunLabel` gives. */
const BOARD_RUN = /^the (publish|writer|verifier) run/;

/** Forget on `context` why the publish and new-ticket runs waited: each one still queued is asked again, and one removed waits for nothing. */
export function forgetBoardWaits(context: PoolContext): void {
  for (const label of context.fit.waits.keys()) if (BOARD_RUN.test(label)) context.fit.waits.delete(label);
}

/**
 * Why `candidate`, the start called `label`, waits on the host of `context` now, or null when it may start, which claims what it needs. A start asked about again gives up what it claimed before: a pass asks twice when the
 * login is checked between.
 */
export function waitFor(context: PoolContext, label: string, candidate: Candidate): Wait | null {
  const host = context.deps.hostView?.();
  if (host === undefined) return null;
  const { fit } = context;
  fit.claims = fit.claims.filter((claim) => (claim.at >= host.sample.at || fit.starting.has(claim.for)) && claim.for !== label);
  const admission = admit(candidate, host, { runs: liveRunCount(context.store.get()), claims: fit.claims, reviewing: isAnyReviewing(context) });
  if ("wait" in admission) return admission;
  fit.claims.push({ ...admission.claim, at: context.now(), for: label });
  return null;
}

/** Whether any reviewer of the pool `context` is still reviewing, by {@link reviewersUnderWay}. PURE. */
const isAnyReviewing = (context: PoolContext): boolean => reviewersUnderWay(context) > 0;

/**
 * Runs `start`, the start called `label` that `context` admitted, and keeps what it claimed until it ends: a sample taken meanwhile does not show it yet, and another start is asked about while its claim waits (HEY-337).
 * The claim is then dated at the end of the start, so a later sample drops it.
 * @param context the pool
 * @param label what the start is called
 * @param start the start itself
 */
export async function holdingClaim<T>(context: PoolContext, label: string, start: Start<T>): Promise<T> {
  const { fit } = context;
  try {
    fit.starting.add(label);
    return await start();
  } finally {
    fit.starting.delete(label);
    fit.claims = fit.claims.map((claim) => (claim.for === label ? { ...claim, at: context.now() } : claim));
  }
}

/**
 * How many reviewers are still reviewing (HEY-290), by the `pullReads` of the pool and the heads it has `reviewerRereviewed`: each live for its head, which has no verdict yet or has a re-review under way. One whose verdict is posted has finished, though its
 * pane still stands. A block dismissed while its re-review runs leaves the read with no re-review, so `reviewerRereviewed` is asked too. PURE.
 */
export function reviewersUnderWay({ pullReads, reviewerRereviewed }: PoolContext): number {
  const isDismissedUnderRereview = (url: string, { head, verdict }: PullRead): boolean => verdict === "dismissed" && reviewerRereviewed.has(`${url}@${head}`);
  return [...pullReads].filter(([url, read]) => read.reviewing && (read.verdict === null || read.rereview === true || isDismissedUnderRereview(url, read))).length;
}

/** The admission of one pass over the queue of `context`: `fits` says whether the run of an entry starts, and keeps in `waiting` why the others do not, by their key. A filled run that gives way (HEY-523) claims nothing. `already` are the runs an earlier gate of the pass has admitted. */
export function fitGate(context: PoolContext, already: readonly Entry[] = []): Readonly<FitGate> {
  const waiting = new Map<string, Wait>(), github = githubGate(context), starts = filledStartsOf(context, already, github);
  const doesFit = (entry: Entry): boolean => {
    const wait = github.waitOf(entry) ?? givingWay(entry, starts) ?? waitFor(context, runOf(entry), candidateOf(context, entry)) ?? crowding(context, entry, starts);
    starts.asked.set(runOf(entry), wait);
    return isAdmitted(entry, wait, { waiting, github });
  };
  return { fits: doesFit, waiting };
}

/** Whether the run of `entry` starts, by its `wait`: why it does not is kept in `waiting`, and the `github` gate is told of one that does. */
function isAdmitted(entry: Entry, wait: Wait | null, { waiting, github }: Admitting): boolean {
  if (wait === null) {
    github.passes(entry);
    return true;
  }
  waiting.set(entry.ticket.key, wait);
  return false;
}

/** What a pass of `context` keeps for its filled starts, with the runs `already` admitted and its `github` gate: the queue is read for them once, when the first is asked about. */
function filledStartsOf(context: PoolContext, already: readonly Entry[], github: GithubGate): FilledStarts {
  const isFilled = filledRunsOf(context.store.get());
  const asked = new Map<string, Wait | null>(already.map((entry) => [runOf(entry), null]));
  let reading: LineOf | null = null;
  return { isFilled, asked, lineOf: (entry) => (reading ??= readingOf(context, isFilled, { asked, github }))(entry) };
}

/** The wait of `entry` when it gives way to other work, as the one reading of the pass in `starts` has it; null otherwise. */
function givingWay(entry: Entry, starts: FilledStarts): Wait | null {
  if (!isNewFilledStart(entry, starts.isFilled)) return null;
  const wait = starts.lineOf(entry);
  return wait === null ? null : { wait, brief: wait, givesWay: true };
}

/** The wait of the admitted `entry`, by what the pass knows in `starts`, when it is filled new work beside another filled run and would leave a person's ticket no room on the host of `context`; null otherwise. The first filled run is never held. */
function crowding(context: PoolContext, entry: Entry, starts: FilledStarts): Wait | null {
  if (!isNewFilledStart(entry, starts.isFilled) || filledHolding(entry, context.store.get().entries, starts).length === 0) return null;
  return waitForAPerson(context, runOf(entry));
}

/**
 * Why the filled start called `label` on `context`, which {@link waitFor} has just admitted, waits after all (HEY-632): with what it claimed, a person's ticket would find too few cores or too little memory to start. It then gives its claim back.
 * The person's ticket is a worker of a kind with no history, and asking about it claims nothing.
 */
function waitForAPerson(context: PoolContext, label: string): Wait | null {
  const host = context.deps.hostView?.();
  if (host === undefined) return null;
  const { fit } = context;
  const admission = admit({ role: "worker", keys: [] }, host, { runs: liveRunCount(context.store.get()), claims: fit.claims, reviewing: isAnyReviewing(context) });
  if (!("wait" in admission)) return null;
  fit.claims = fit.claims.filter((claim) => claim.for !== label);
  const wait = admission.on === "memory" ? "waits for memory: a person's ticket would find too little after it" : "waits for cores: a person's ticket would find too few after it";
  return { wait, brief: wait, givesWay: true };
}

/** What answers the filled starts of a pass of `context`, read now, with `isFilled`, what the pass has `asked` and its `github` gate. On a host nobody has looked at, nothing gives way. */
function readingOf(context: PoolContext, isFilled: IsFilled, { asked, github }: PassSoFar): LineOf {
  const host = context.deps.hostView?.();
  if (host === undefined) return () => null;
  const queue = context.store.get(), hasPlace = placeCheckOf(queue, context.now());
  return giveWayReading({ queue, ledger: host.ledger, waiting: context.deps.budgetWaits?.() ?? [], isFilled, canPlace: placeCheckWith(github, hasPlace), asked, kept: keptSlots(queue, context.now()) });
}

/** `hasPlace`, but for a start the `github` gate holds: it waits for GitHub and claims no place, so no filled run gives way to it (HEY-690). */
const placeCheckWith = (github: GithubGate, hasPlace: HasPlace): HasPlace => (entry) => github.waitOf(entry) === null && hasPlace(entry);

/** What the run of `entry` is, to admission, under the `settings` of the board. */
function candidateOf({ settings }: PoolContext, entry: Entry): Candidate {
  const role = roleOf(entry, { plans: settings.planner !== null });
  return { role, keys: ticketRunKeys(role, entry, Object.keys(settings.clones)) };
}

/** Put on each card of the board of `context` why its run waits, as `waiting` has it, and take off the wait of every other entry. Writes the queue only when a card changes. */
export function recordFitWaits(context: PoolContext, waiting: ReadonlyMap<string, Wait>): void {
  const { entries } = context.store.get();
  const reasonOf = waitingRuns(entries, waiting);
  const changed = entries.filter((entry) => entry.fitWait?.wait !== reasonOf(entry)?.wait || entry.fitWait?.on !== reasonOf(entry)?.on);
  if (changed.length === 0) return;
  for (const entry of changed) sayGivingWay(context, entry, reasonOf(entry));
  const reasons = new Map(changed.map((entry) => [entry.ticket.key, reasonOf(entry)]));
  updateEach(context, changed, (queue, key) => withFitWait(queue, key, reasons.get(key)));
}

/** Say once, in the log of `context`, that `entry` begins to give way, or changes what to with its new `wait`, with the host's load, or that it no longer does: the history the check after merge reads (HEY-572). */
function sayGivingWay(context: PoolContext, entry: Entry, wait: Wait | undefined): void {
  const { ticket: { key }, fitWait } = entry;
  const before = givingWayWords(fitWait);
  const after = givingWayWords(wait);
  if (before === after) return;
  log(after === null ? `${key} no longer gives way` : `${key} ${after}${loadWords(context)}`);
}

/** The words of `wait` when it gives way to a person's ticket, else null. PURE. */
const givingWayWords = (wait: Readonly<Wait> | undefined): string | null => (wait?.givesWay === true && wait.wait.startsWith("gives way to ") ? wait.wait : null);

/** The load and cores of the host of `context` as a log line ends with them, or nothing when they are not known. */
function loadWords(context: PoolContext): string {
  const sample = context.deps.hostView?.()?.sample;
  return sample !== undefined && "load" in sample ? ` (load ${sample.load.toFixed(1)} of ${sample.cores} cores)` : "";
}

/** The wait of each queued entry of `entries`, by `waiting`: every member of a batch waits as its one run does. PURE. */
function waitingRuns(entries: readonly Entry[], waiting: ReadonlyMap<string, Wait>): WaitOf {
  const byRun = new Map(entries.flatMap((entry) => {
    const wait = waiting.get(entry.ticket.key);
    return wait === undefined ? [] : [[runOf(entry), wait] as const];
  }));
  return (entry) => (entry.phase === "queued" ? byRun.get(runOf(entry)) : undefined);
}

/** `queue` with `wait` on the run `key`, or none. PURE. */
function withFitWait(queue: Queue, key: string, wait: Wait | undefined): Queue {
  const entries = queue.entries.map((entry) => {
    if (entry.ticket.key !== key) return entry;
    return wait === undefined ? withoutFitWait(entry) : { ...entry, fitWait: wait };
  });
  return { ...queue, entries };
}

/** `entry` with no wait to fit. PURE. */
function withoutFitWait(entry: Entry): Entry {
  const rest = { ...entry };
  delete (rest as WithFitWait).fitWait;
  return rest;
}

/** Every start that waits to fit on the board of `context`, by what it is called. A run that gives way says nothing about the host, so it is left out. */
export function heldForFit(context: PoolContext): Readonly<RunWait & Wait>[] {
  const entries = context.store.get().entries.flatMap(({ ticket, fitWait }) => (fitWait === undefined || fitWait.givesWay === true ? [] : { run: ticket.key, ...fitWait }));
  return [...entries, ...[...context.fit.waits].map(([run, wait]) => ({ run, ...wait }))];
}

/** The phase of the run scoped under `unit` on the board of `context`, or null when the queue names no such run. */
export const phaseOfRun = (context: PoolContext, unit: string): string | null => entryOfUnit(context, unit)?.phase ?? null;

/** Whether the run scoped under `unit` on the board of `context` is live and its current `working` outcome declares a fleet job wait that has not ended (HEY-246): it drives the fleet from the board's side, whatever its processes show. */
export function isWaitingOnFleetJob(context: PoolContext, unit: string): boolean {
  const entry = entryOfUnit(context, unit);
  return entry !== undefined && hasPendingFleetJob(entry);
}

/** Type `text` into the run scoped under `unit` on the board of `context`, if it is running: a parked run waits on a person, and typing into it would set its agent working. */
export async function tellRun(context: PoolContext, unit: string, text: string): Promise<void> {
  const entry = entryOfUnit(context, unit);
  if (entry?.phase !== "running") return;
  const { key } = entry.ticket;
  const attempted = await attemptAsync(() => tellFromBoard(context, key, text));
  if (!attempted.ok) log(`host pressure: ${key}'s worker was not told what the board saw its run do (${messageOf(attempted.error).split("\n", 1)[0]})`);
}

/** The entry whose run is scoped under `unit` on the board of `context`, a live one before any other. */
export function entryOfUnit(context: PoolContext, unit: string): Entry | undefined {
  const members = context.store.get().entries.filter((entry) => runUnitName(entry.batch ?? entry.ticket.key) === unit);
  return members.find(isLive) ?? members[0];
}
