// @ts-check
/**
 * The board's half of the fleet's trial waits (HEY-558; the contract is `a11ign/control`'s `src/fleet-trial-waits/`). Each pass, off the tick: a wait is ended for each run that no longer waits for boxes, the wait of
 * each run that does is registered or refreshed once a minute, and each question the fleet answers with is typed into the pane of the ticket that holds the idle box. `told` starts that holder's 10 minutes, so it is
 * said only after the pane took the text. The fleet's notices (`notices.ts`) are delivered the same way.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { FleetClientAbsentError } from "../fleet-boxes/read.ts";
import { tellFromBoard } from "../pane-screen/pool-pane-input.ts";
import { untilStop } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { underWay } from "../pool/work-under-way.ts";
import { answerOf } from "./answer.ts";
import type { Ask, BoxWaiter, Failure, Refreshed, Sync } from "./index.types.ts";
import { TrialMemory } from "./memory.ts";
import { dueNotices } from "./notices.ts";
import { FleetTrialUnknownError } from "./unknown.ts";
import { boxWaiters, stopArguments, toldArguments, waitArguments } from "./waiting.ts";

/** The least time between two calls that refresh one run's wait. */
export const REFRESH_EVERY_MS = 60_000;
/** How long the fleet keeps a wait that is not refreshed, after which there is nothing left to end. */
export const WAIT_LAPSES_MS = 5 * 60_000;

const memories = new WeakMap<PoolContext, TrialMemory>();

/**
 * Starts one sync of `context`'s board unless one is under way, the client is off, or there is nothing to register, end or ask for. It returns at once.
 * @param context the pool
 */
export function syncTrialWaits(context: PoolContext): void {
  const memory = memoryOf(context);
  const at = context.now();
  if (!memory.isIdleAt(at)) return;
  const waiters = boxWaiters(context.store.get().entries);
  if (waiters.length === 0 && memory.registered.size === 0 && !memory.areNoticesDue(at)) return;
  memory.begin();
  void underWay(context, "the sync of the fleet's trial waits", syncOnce({ context, memory, at }, waiters));
}

function memoryOf(context: PoolContext): TrialMemory {
  const held = memories.get(context) ?? new TrialMemory();
  memories.set(context, held);
  return held;
}

/** The `sync` of the runs `waiters`: stops, then refreshes and their deliveries beside the notices call, then the notices' deliveries, so a slow notices call holds back no question of a wait. It never rejects. */
async function syncOnce(sync: Sync, waiters: readonly BoxWaiter[]): Promise<void> {
  const done = await attemptAsync(async () => {
    await stopEnded(sync, waiters);
    const refreshes = waiters.filter((waiter) => isRefreshDue(sync, waiter)).map((waiter) => refresh(sync, waiter));
    await deliverBoth(sync, Promise.all(refreshes), dueNotices(sync));
  });
  if (!done.ok) log(`fleet trial waits: ${messageOf(done.error)}`);
  sync.memory.end();
}

/** Ends, for `sync`, each registered wait of a ticket that is not among `waiters`. */
async function stopEnded(sync: Sync, waiters: readonly BoxWaiter[]): Promise<void> {
  const waiting = new Set(waiters.map(({ key }) => key));
  const ended = sync.memory.registered.keys().filter((key) => !waiting.has(key)).toArray();
  await Promise.all(ended.map((key) => stop(sync, key)));
}

/** Ends the wait of `key` for `sync`. A stop that fails is tried again at the next sync, until the wait has lapsed. */
async function stop(sync: Sync, key: string): Promise<void> {
  const { context, memory, at } = sync;
  const held = memory.registered.get(key);
  if (held === undefined) return;
  if (at - held.liveAt >= WAIT_LAPSES_MS) return void memory.registered.delete(key);
  const stopped = await attemptAsync(() => context.fleetReads.fleetTrial(stopArguments(key)));
  if (!stopped.ok) return noteFailure(sync, { about: `call:${key}`, ticket: key, error: stopped.error });
  memory.wentWell(`call:${key}`);
  memory.registered.delete(key);
}

/** Whether the wait of `waiter` is to be registered in `sync`: it never was, its wanted boxes changed, or a minute has passed. */
function isRefreshDue(sync: Sync, waiter: BoxWaiter): boolean {
  const held = sync.memory.registered.get(waiter.key);
  return held === undefined || held.want !== waiter.want.join(" ") || sync.at - held.calledAt >= REFRESH_EVERY_MS;
}

/** Registers or refreshes the wait of `waiter` for `sync`, and answers the questions nobody was told yet. A call that fails may still have registered the wait, so it is recorded first, to be ended later. */
async function refresh(sync: Sync, waiter: BoxWaiter): Promise<readonly Ask[]> {
  const { context, memory, at } = sync;
  const { key } = waiter;
  const held = { want: waiter.want.join(" "), calledAt: at, liveAt: memory.registered.get(key)?.liveAt ?? at };
  memory.registered.set(key, held);
  const called = await attemptAsync(async () => answerOf("wait", await context.fleetReads.fleetTrial(waitArguments(waiter))));
  if (called.ok) return recordAnswer(sync, { key, held, answer: called.value });
  noteFailure(sync, { about: `call:${key}`, ticket: key, error: called.error });
  return [];
}

/** The asks of the `refreshed` wait's answer, after noting that the fleet has that wait as of `sync`. */
function recordAnswer(sync: Sync, refreshed: Refreshed): readonly Ask[] {
  const { memory, at } = sync;
  const { key, held, answer } = refreshed;
  const { asks, skipped, unread } = answer;
  memory.registered.set(key, { ...held, liveAt: at });
  if (skipped > 0) memory.sayOnce(`skipped:${key}`, `${key}: left out ${skipped} malformed asks`);
  if (unread === null) memory.wentWell(`call:${key}`);
  else memory.sayOnce(`call:${key}`, `${key} waits, but the fleet could not be read: ${unread}`);
  return asks;
}

/** A `failure` of a call of `sync`: a client too old for it, or none, turns the feature off for a while, and any other failure is said once. */
function noteFailure(sync: Sync, failure: Failure): void {
  const { about, ticket, error } = failure;
  if (!(error instanceof FleetClientAbsentError || error instanceof FleetTrialUnknownError)) return sync.memory.sayOnce(about, `${ticket}: ${messageOf(error)}`);
  sync.memory.turnOff(sync.at);
  sync.memory.sayOff(`${messageOf(error)}, so no holder of an idle trial box is asked`);
}

/** Delivers for `sync` what the refreshes `answered`, then what was `noticed` and not among it. */
async function deliverBoth(sync: Sync, answered: Promise<readonly (readonly Ask[])[]>, noticed: Promise<readonly Ask[]>): Promise<void> {
  const answers = await answered;
  const asks = answers.flat();
  await deliverAll(sync, asks);
  await deliverAll(sync, unlisted(await noticed, asks));
}

/** The `notices` whose ids are not among `asks`, which were delivered already. */
function unlisted(notices: readonly Ask[], asks: readonly Ask[]): readonly Ask[] {
  const listed = new Set(asks.map(({ id }) => id));
  return notices.filter(({ id }) => !listed.has(id));
}

/** Delivers for `sync` each question of `asks` once, however many answers listed it. A stopping board types no more. */
async function deliverAll(sync: Sync, asks: readonly Ask[]): Promise<void> {
  const byId = new Map(asks.map((each) => [each.id, each]));
  for (const ask of untilStop(byId.values())) await deliver(sync, ask);
}

/** Types `ask` into its holder's pane unless that was done already in `sync`'s board, then says it was told. */
async function deliver(sync: Sync, ask: Ask): Promise<void> {
  const { context, memory } = sync;
  if (!memory.untold.has(ask.id) && !(await typeAsk(sync, ask))) return;
  const about = `tell:${ask.holder}`;
  const told = await attemptAsync(() => context.fleetReads.fleetTrial(toldArguments(ask.id)));
  if (!told.ok) return noteFailure(sync, { about, ticket: ask.holder, error: told.error });
  memory.untold.delete(ask.id);
  memory.wentWell(about);
}

/** Types `ask` of `sync` into the pane of its holder's live run, and answers whether the pane took it. */
async function typeAsk(sync: Sync, ask: Ask): Promise<boolean> {
  const { context, memory } = sync;
  const about = `tell:${ask.holder}`;
  if (!isLiveRun(context, ask.holder)) {
    memory.sayOnce(about, `${ask.holder} holds an idle trial box and has no live run, so it is not told`);
    return false;
  }
  const sent = await attemptAsync(() => tellFromBoard(context, ask.holder, ask.text));
  if (sent.ok) memory.untold.add(ask.id);
  else noteFailure(sync, { about, ticket: ask.holder, error: sent.error });
  return sent.ok;
}

const isLiveRun = (context: PoolContext, key: string): boolean =>
  context.store.get().entries.some((entry) => entry.ticket.key === key && entry.phase === "running" && entry.workspace !== undefined);
