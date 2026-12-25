// @ts-check
/**
 * Admission by fit, as the pool asks it (HEY-143): before a run, a reviewer, the publish run or a new-ticket run starts. What does not fit waits with its reason, and is asked again on the next pass.
 *
 * A HOST NOBODY HAS LOOKED AT HOLDS NOTHING BACK: a pool given no `hostView`, as in every test that names none, starts as before.
 */
import { tellFromBoard } from "../pane-screen/pool-pane-input.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { ReviewBrief } from "../../plugins/contracts/reviewer.ts";
import { log, messageOf, updateEach } from "../pool/pool-state.ts";
import type { PullRead } from "../board-view/pull-review-state.types.ts";
import { type Entry, isLive, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { liveRunCount } from "../queue/live-runs.ts";
import { runOf } from "../queue/queue-transitions.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { waitKey } from "../wait-on/wait-types.ts";
import { admit, type Candidate, type Claim } from "./admission.ts";
import type { WaitOn } from "../board-view/view-types-and-filters.ts";
import { roleOf, ticketRunKeys } from "./run-keys.ts";

/** Why a start waits: in full, and in a few words. */
export type Wait = Readonly<{ wait: string; brief: string; on?: WaitOn }>;

/**
 * What the pool keeps of admission between passes: the claims of the starts no sample shows yet, each with what it is `for`, the waits of what is no queue entry (a reviewer, the publish and new-ticket runs) by what each
 * is called, the keys of each reviewer started, by its unit, the waits already said, the brief of each re-review `owed` to a head (`url@head`) whose retired reviewer could not be replaced for want of room or of a claim, and what is `starting` now, by what each is called.
 */
export type FitState = { claims: (Claim & Readonly<{ for: string }>)[]; readonly waits: Map<string, Wait>; readonly reviewerKeys: Map<string, readonly string[]>; readonly said: Set<string>; readonly owed: Map<string, ReviewBrief>; readonly starting: Set<string> };

export const newFitState = (): FitState => ({ claims: [], waits: new Map(), reviewerKeys: new Map(), said: new Set(), owed: new Map(), starting: new Set() });

/** {@link waitFor} on `ctx`, for `candidate`, which is no queue entry and is called `label`: its wait is kept for the board until it is admitted. */
export function waitKept(ctx: PoolContext, label: string, candidate: Candidate): Wait | null {
  const wait = waitFor(ctx, label, candidate);
  if (wait === null) ctx.fit.waits.delete(label);
  else ctx.fit.waits.set(label, wait);
  return wait;
}

/** The labels `short-run-turn/turn.ts`'s `boardRunLabel` gives. */
const BOARD_RUN = /^the (publish|writer|verifier) run/;

/** Forget on `ctx` why the publish and new-ticket runs waited: each one still queued is asked again, and one removed waits for nothing. */
export function forgetBoardWaits(ctx: PoolContext): void {
  for (const label of [...ctx.fit.waits.keys()]) if (BOARD_RUN.test(label)) ctx.fit.waits.delete(label);
}

/**
 * Why `candidate`, the start called `label`, waits on the host of `ctx` now, or null when it may start, which claims what it needs. A start asked about again gives up what it claimed before: a pass asks twice when the
 * login is checked between.
 */
export function waitFor(ctx: PoolContext, label: string, candidate: Candidate): Wait | null {
  const host = ctx.deps.hostView?.();
  if (host === undefined) return null;
  const { fit } = ctx;
  fit.claims = fit.claims.filter((claim) => (claim.at >= host.sample.at || fit.starting.has(claim.for)) && claim.for !== label);
  const admission = admit(candidate, host, { runs: liveRunCount(ctx.store.get()), claims: fit.claims, reviewing: isAnyReviewing(ctx) });
  if ("wait" in admission) return admission;
  fit.claims.push({ ...admission.claim, at: ctx.now(), for: label });
  return null;
}

/** Whether any reviewer of the pool `ctx` is still reviewing, by {@link reviewersUnderWay}. PURE. */
const isAnyReviewing = (ctx: PoolContext): boolean => reviewersUnderWay(ctx) > 0;

/**
 * Runs `start`, the start called `label` that `ctx` admitted, and keeps what it claimed until it ends: a sample taken meanwhile does not show it yet, and another start is asked about while its claim waits (HEY-337).
 * The claim is then dated at the end of the start, so a later sample drops it.
 * @param ctx the pool
 * @param label what the start is called
 * @param start the start itself
 */
export async function holdingClaim<T>(ctx: PoolContext, label: string, start: () => Promise<T>): Promise<T> {
  const { fit } = ctx;
  fit.starting.add(label);
  return start().finally(() => {
    fit.starting.delete(label);
    fit.claims = fit.claims.map((claim) => (claim.for === label ? { ...claim, at: ctx.now() } : claim));
  });
}

/**
 * How many reviewers are still reviewing (HEY-290), by the `pullReads` of the pool and the heads it has `reviewerRereviewed`: each live for its head, which has no verdict yet or has a re-review under way. One whose verdict is posted has finished, though its
 * pane still stands. A block dismissed while its re-review runs leaves the read with no re-review, so `reviewerRereviewed` is asked too. PURE.
 */
export function reviewersUnderWay({ pullReads, reviewerRereviewed }: PoolContext): number {
  const dismissedUnderRereview = (url: string, { head, verdict }: PullRead): boolean => verdict === "dismissed" && reviewerRereviewed.has(`${url}@${head}`);
  return [...pullReads].filter(([url, read]) => read.reviewing && (read.verdict === null || read.rereview === true || dismissedUnderRereview(url, read))).length;
}

/** The admission of one pass over the queue of `ctx`: `fits` says whether the run of an entry starts, and keeps in `waiting` why the others do not, by their key. */
export function fitGate(ctx: PoolContext): Readonly<{ fits: (entry: Entry) => boolean; waiting: ReadonlyMap<string, Wait> }> {
  const waiting = new Map<string, Wait>();
  const fits = (entry: Entry): boolean => {
    const wait = waitFor(ctx, runOf(entry), candidateOf(ctx, entry));
    if (wait !== null) waiting.set(entry.ticket.key, wait);
    return wait === null;
  };
  return { fits, waiting };
}

/** What the run of `entry` is, to admission, under the `settings` of the board. */
function candidateOf({ settings }: PoolContext, entry: Entry): Candidate {
  const role = roleOf(entry, { plans: settings.planner !== null });
  return { role, keys: ticketRunKeys(role, entry, Object.keys(settings.clones)) };
}

/** Put on each card of the board of `ctx` why its run waits, as `waiting` has it, and take off the wait of every other entry. Writes the queue only when a card changes. */
export function recordFitWaits(ctx: PoolContext, waiting: ReadonlyMap<string, Wait>): void {
  const { entries } = ctx.store.get();
  const reasonOf = waitingRuns(entries, waiting);
  const changed = entries.filter((entry) => entry.fitWait?.wait !== reasonOf(entry)?.wait || entry.fitWait?.on !== reasonOf(entry)?.on);
  if (changed.length === 0) return;
  updateEach(ctx, changed, (queue, key) => withFitWait(queue, key, reasonOf(changed.find((entry) => entry.ticket.key === key)!)));
}

/** The wait of each queued entry of `entries`, by `waiting`: every member of a batch waits as its one run does. PURE. */
function waitingRuns(entries: readonly Entry[], waiting: ReadonlyMap<string, Wait>): (entry: Entry) => Wait | undefined {
  const byRun = new Map(entries.flatMap((entry) => (waiting.has(entry.ticket.key) ? [[runOf(entry), waiting.get(entry.ticket.key)!] as const] : [])));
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
  delete (rest as { fitWait?: unknown }).fitWait;
  return rest;
}

/** Every start that waits to fit on the board of `ctx`, by what it is called. */
export function heldForFit(ctx: PoolContext): Readonly<{ run: string } & Wait>[] {
  const entries = ctx.store.get().entries.flatMap(({ ticket, fitWait }) => (fitWait === undefined ? [] : [{ run: ticket.key, ...fitWait }]));
  return [...entries, ...[...ctx.fit.waits].map(([run, wait]) => ({ run, ...wait }))];
}

/** The phase of the run scoped under `unit` on the board of `ctx`, or null when the queue names no such run. */
export const phaseOfRun = (ctx: PoolContext, unit: string): string | null => entryOfUnit(ctx, unit)?.phase ?? null;

/** Whether the run scoped under `unit` on the board of `ctx` is live and its current `working` outcome declares a fleet job wait that has not ended (HEY-246): it drives the fleet from the board's side, whatever its processes show. */
export function waitsOnFleetJob(ctx: PoolContext, unit: string): boolean {
  const entry = entryOfUnit(ctx, unit);
  if (entry === undefined || !isLive(entry)) return false;
  const ended = new Set((entry.working?.ended ?? []).map(waitKey));
  return (entry.working?.waits ?? []).some((wait) => wait.kind === "fleetJob" && !ended.has(waitKey(wait)));
}

/** Type `text` into the run scoped under `unit` on the board of `ctx`, if it is running: a parked run waits on a person, and typing into it would set its agent working. */
export function tellRun(ctx: PoolContext, unit: string, text: string): Promise<void> {
  const entry = entryOfUnit(ctx, unit);
  if (entry?.phase !== "running") return Promise.resolve();
  const { key } = entry.ticket;
  return tellFromBoard(ctx, key, text).then(() => {}, (err: unknown) => log(`host pressure: ${key}'s worker was not told what the board saw its run do (${messageOf(err).split("\n")[0]})`));
}

/** The entry whose run is scoped under `unit` on the board of `ctx`, a live one before any other. */
export function entryOfUnit(ctx: PoolContext, unit: string): Entry | undefined {
  const members = ctx.store.get().entries.filter((entry) => runUnitName(entry.batch ?? entry.ticket.key) === unit);
  return members.find(isLive) ?? members[0];
}
