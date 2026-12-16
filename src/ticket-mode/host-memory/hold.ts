// @ts-check
/**
 * The pool's hold on starts while the host runs short of memory (HEY-141): `fill()` asks it on each pass. While it stands nothing starts, one `host-memory` board signal names the largest run, and that run's
 * worker is told once. The board kills nothing for memory: the caps of `run-scope/` do that.
 *
 * ONLY A RUNNING RUN IS TYPED INTO. A parked run waits on a person, and typing into it would set its agent working: the board would then drop the question it parked on.
 *
 * THE HOLD OUTLIVES A RESTART OF THE INSTANCE THROUGH ITS OWN SIGNAL, whose `told` is the run whose worker was typed to. An instance that starts while the signal is on file takes the hold as standing, so a restart
 * at 82% neither starts runs into the shortage nor tells a worker again.
 */
import { withinTime } from "../../install/time-limit.ts";
import { attempt } from "../../lib/attempt.ts";
import { type BoardSignal, loadSignals, setSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool-context.ts";
import { tellFromBoard } from "../pool-pane-input.ts";
import { log, messageOf } from "../pool-state.ts";
import { type Entry, isLive } from "../queue/queue-entries-and-outcomes.ts";
import { runUnitName } from "../run-scope/scope.ts";
import type { MemoryReading, RunMemory } from "./reading.ts";
import { gbWords, holdSentence, keepsHold, LIFT_UNDER_PERCENT, percentWords, startsHold, ticketKeyOf, usedPercent } from "./words.ts";

/** A reading that has figures. */
type Figures = Exclude<MemoryReading, Readonly<{ unavailable: string }>>;

/**
 * What the pool keeps of the hold between passes. `since` is when the hold that stands began, `said` the sentence it began with, `told` the key of the run whose worker was typed to, `passedOver` the largest run last said to be
 * one that cannot be told, `refusedSaid` the run whose typing was last said to be refused, `signalled` the signal list last written, and `telling` the message, under way while `sending`.
 */
export type MemoryHoldState = {
  restored: boolean; since: number | null; said: string | null; told: string | null; passedOver: string | null; refusedSaid: string | null; unreadableSaid: boolean; unwrittenSaid: boolean; signalled: string | null;
  sending: boolean; telling: Promise<void>;
};

/** A pool's hold state before anything has been read. */
export const newMemoryHoldState = (): MemoryHoldState =>
  ({ restored: false, since: null, said: null, told: null, passedOver: null, refusedSaid: null, unreadableSaid: false, unwrittenSaid: false, signalled: null, sending: false, telling: Promise.resolve() });

/** A hold that stands: `reason` as the figures are now, and `said` as it was when the hold began, which the log says once. */
export type MemoryHold = Readonly<{ reason: string; said: string }>;

/** The run that uses the most: the ticket's key when it is a ticket's run, what it is called, what it uses, and the board's entry for it when it has one. */
type Largest = Readonly<{ key: string | null; name: string; bytes: number; entry: Entry | undefined }>;

/** The hold on the starts of the pool `ctx` as `read` finds the host's memory now, or null when nothing is held. A reading that cannot be made holds nothing. Never throws. */
export async function memoryHold(ctx: PoolContext, read: () => Promise<MemoryReading>): Promise<MemoryHold | null> {
  const reading = await readWithin(ctx, read);
  restore(ctx);
  if ("unavailable" in reading) return unreadable(ctx, reading.unavailable);
  const state = ctx.memoryHold;
  state.unreadableSaid = false;
  const stands = state.since === null ? startsHold : keepsHold;
  return stands(usedPercent(reading)) ? hold(ctx, reading) : lift(ctx, reading);
}

/** The reading of `read`, within the `readMs` of `ctx`; one that throws or does not answer is unavailable, with why. */
async function readWithin(ctx: PoolContext, read: () => Promise<MemoryReading>): Promise<MemoryReading> {
  try {
    return await withinTime(ctx.readMs, "the host's memory read", read());
  } catch (err) {
    return { unavailable: messageOf(err).split("\n")[0]! };
  }
}

/** Once in the life of the pool `ctx`, take up the hold whose signal is on file. A file that cannot be read is left: the write of the signal says so. */
function restore(ctx: PoolContext): void {
  const state = ctx.memoryHold;
  if (state.restored) return;
  state.restored = true;
  const signal = filedSignal(ctx);
  if (signal === undefined) return;
  Object.assign(state, { since: signal.since ?? ctx.now(), said: signal.reason, told: signal.told ?? null, signalled: JSON.stringify([signal]) });
}

/** The `host-memory` signal on the board's file of `ctx`, if there is one and the file can be read. */
function filedSignal(ctx: PoolContext): BoardSignal | undefined {
  const filed = attempt(() => loadSignals(ctx.settings.stateDir));
  return filed.ok ? filed.value.find(({ kind }) => kind === "host-memory") : undefined;
}

/** The pass of a hold that stands in `ctx`, on the figures `reading`: the signal is brought up to date and the largest run is told. */
function hold(ctx: PoolContext, reading: Figures): MemoryHold {
  const state = ctx.memoryHold;
  const reason = holdSentence(reading);
  state.since ??= ctx.now();
  state.said ??= reason;
  const largest = largestRun(ctx, reading.runs);
  tell(ctx, reading, largest);
  writeSignal(ctx, [signalOf({ reason, since: state.since, largest, told: state.told })]);
  return { reason, said: state.said };
}

/** A pass of `ctx` that holds nothing on the figures `reading`: a hold that stood is over, and its signal is cleared. */
function lift(ctx: PoolContext, reading: Figures): null {
  if (ctx.memoryHold.since !== null) log(`fill: the host's memory is ${percentWords(reading)} used, under ${LIFT_UNDER_PERCENT}%, so the hold on starts for memory is over`);
  release(ctx);
  return null;
}

/** A pass of `ctx` whose reading could not be made, for `why`: nothing is held, and that is said once while it lasts. */
function unreadable(ctx: PoolContext, why: string): null {
  const state = ctx.memoryHold;
  if (!state.unreadableSaid) log(`host memory: ${why}, so no start is held for memory`);
  state.unreadableSaid = true;
  release(ctx);
  return null;
}

/** Forget the hold of `ctx`, and clear its signal if one was written. */
function release(ctx: PoolContext): void {
  const state = ctx.memoryHold;
  Object.assign(state, { since: null, said: null, told: null, passedOver: null, refusedSaid: null });
  if (state.signalled !== null) writeSignal(ctx, []);
}

/** The run of `runs`, the largest first, as the board of `ctx` knows it, or null when no run could be read. */
function largestRun(ctx: PoolContext, runs: readonly RunMemory[]): Largest | null {
  const top = runs[0];
  if (top === undefined) return null;
  const members = ctx.store.get().entries.filter((each) => runOf(each) === top.unit);
  const entry = members.find((each) => each.phase === "running") ?? members[0];
  const key = entry?.ticket.key ?? ticketKeyOf(top);
  return { key, name: key ?? top.unit, bytes: top.bytes, entry };
}

/** The unit the run of `entry` is capped under. PURE. */
const runOf = (entry: Entry): string => runUnitName(entry.batch ?? entry.ticket.key);

/** The one signal of a hold, which `reason` says, standing `since`, over the `largest` run, with the run whose worker was `told`, which is kept for a restart. Its `act` names `stop` only for a live run, the only kind it ends. PURE. */
function signalOf({ reason, since, largest, told }: Readonly<{ reason: string; since: number; largest: Largest | null; told: string | null }>): BoardSignal {
  const lifts = `the hold lifts by itself under ${LIFT_UNDER_PERCENT}%`;
  return {
    kind: "host-memory", key: largest?.key ?? null, since,
    reason: largest === null ? reason : `${reason}; the largest run is ${largest.name} at ${gbWords(largest.bytes)}`,
    act: largest?.entry !== undefined && isLive(largest.entry) ? `\`stop\` that run if its memory does not fall; ${lifts}` : `no board action: ${lifts}`,
    ...(told === null ? {} : { told }),
  };
}

/** Write `signals` as the `host-memory` list of the board of `ctx` when it is not what was last written. A refusal is logged, and tried again on the next pass. */
function writeSignal(ctx: PoolContext, signals: readonly BoardSignal[]): void {
  const text = JSON.stringify(signals);
  if (ctx.memoryHold.signalled === text) return;
  const written = attempt(() => setSignals(ctx.settings.stateDir, "host-memory", signals));
  const state = ctx.memoryHold;
  if (!written.ok) return sayUnwritten(ctx, messageOf(written.error).split("\n")[0]!);
  state.unwrittenSaid = false;
  state.signalled = signals.length === 0 ? null : text;
}

/** Say once, while it lasts, that the card of `ctx` could not be written, for `why`. */
function sayUnwritten(ctx: PoolContext, why: string): void {
  const state = ctx.memoryHold;
  if (!state.unwrittenSaid) log(`host memory: the card could not be written, so it is tried again on each pass: ${why}`);
  state.unwrittenSaid = true;
}

/** Tell the `largest` run of the hold of `ctx`, on the figures `reading`, until its worker has been typed to: the message stays owed while the largest is a run that cannot be told, and a refused typing is tried again. */
function tell(ctx: PoolContext, reading: Figures, largest: Largest | null): void {
  const state = ctx.memoryHold;
  if (state.told !== null || state.sending || largest === null) return;
  const { entry, name } = largest;
  if (entry?.phase !== "running") return passOver(ctx, name);
  send(ctx, entry.ticket.key, workerWords(reading, largest.bytes));
}

/** Type `text` into the run of `key` for the hold that stands in `ctx`, one typing at a time. */
function send(ctx: PoolContext, key: string, text: string): void {
  const state = ctx.memoryHold;
  const { since } = state;
  state.sending = true;
  state.telling = tellFromBoard(ctx, key, text)
    .then(() => delivered(ctx, key, since), (err: unknown) => refused(ctx, key, err))
    .finally(() => { state.sending = false; });
}

/** The worker of the run of `key` has the message: kept with the card of `ctx` for a restart, unless the hold that stood `since` is over. */
function delivered(ctx: PoolContext, key: string, since: number | null): void {
  const state = ctx.memoryHold;
  if (state.since !== since) return;
  state.told = key;
  if (state.signalled !== null) writeSignal(ctx, (JSON.parse(state.signalled) as BoardSignal[]).map((signal) => ({ ...signal, told: key })));
}

/** Say once that the run of `key` could not be typed into, for what `err` says: a later pass of `ctx` tries again. */
function refused(ctx: PoolContext, key: string, err: unknown): void {
  const state = ctx.memoryHold;
  if (state.refusedSaid !== key) log(`host memory: ${key}'s worker was not told, so it is tried again while the hold stands (${messageOf(err).split("\n")[0]})`);
  state.refusedSaid = key;
}

/** What the worker of the largest run is told: the figures of `reading`, and the `bytes` its run uses. PURE. */
const workerWords = (reading: Figures, bytes: number): string =>
  `The host's memory is ${percentWords(reading)} used and your run is the largest (${gbWords(bytes)}). Stop or shrink the heavy command you are running now, and run heavy parallel commands under systemd-run as your brief says.`;

/** Say that the largest run, `name`, is not one the board of `ctx` types into, once while it stays the largest. */
function passOver(ctx: PoolContext, name: string): void {
  const state = ctx.memoryHold;
  if (state.passedOver !== name) log(`host memory: the largest run, ${name}, is not a running ticket run, so no worker is told`);
  state.passedOver = name;
}
