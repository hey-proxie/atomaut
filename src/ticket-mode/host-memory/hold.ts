// @ts-check
/**
 * The pool's hold on starts while the host runs short of memory (HEY-141): `fill()` asks it on each pass. While it stands nothing starts, one `host-memory` board signal names the largest run, and that run's
 * worker is told once. The board kills nothing for memory: the caps of `run-scope/` do that.
 *
 * THE HOLD OUTLIVES A RESTART OF THE INSTANCE THROUGH ITS OWN SIGNAL. An instance that starts while its signal is on file takes the hold as standing and its worker as told, so a restart at 82% neither starts
 * runs into the shortage nor tells the worker again.
 */
import { withinTime } from "../../install/time-limit.ts";
import { attempt } from "../../lib/attempt.ts";
import { type BoardSignal, loadSignals, setSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool-context.ts";
import { tellFromBoard } from "../pool-pane-input.ts";
import { log, messageOf } from "../pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { runUnitName } from "../run-scope/scope.ts";
import type { MemoryReading, RunMemory } from "./reading.ts";
import { gbWords, holdSentence, keepsHold, LIFT_UNDER_PERCENT, percentWords, runLabel, startsHold, usedPercent } from "./words.ts";

/** A reading that has figures. */
type Figures = Exclude<MemoryReading, Readonly<{ unavailable: string }>>;

/** What the pool keeps of the hold between passes. `since` is when the hold that stands began, `said` the sentence it began with, `signalled` the signal list last written and `telling` the message under way. */
export type MemoryHoldState = { restored: boolean; since: number | null; said: string | null; told: boolean; unreadableSaid: boolean; signalled: string | null; telling: Promise<void> };

/** A pool's hold state before anything has been read. */
export const newMemoryHoldState = (): MemoryHoldState => ({ restored: false, since: null, said: null, told: false, unreadableSaid: false, signalled: null, telling: Promise.resolve() });

/** A hold that stands: `reason` as the figures are now, and `said` as it was when the hold began, which the log says once. */
export type MemoryHold = Readonly<{ reason: string; said: string }>;

/** The run that uses the most: the ticket's key when it is a ticket's run, what it is called, and what it uses. */
type Largest = Readonly<{ key: string | null; name: string; bytes: number }>;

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
  Object.assign(state, { since: signal.since ?? ctx.now(), said: signal.reason, told: true, signalled: JSON.stringify([signal]) });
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
  writeSignal(ctx, [signalOf({ reason, since: state.since, largest })]);
  tell(ctx, reading, largest);
  return { reason, said: state.said };
}

/** A pass of `ctx` that holds nothing on the figures `reading`: a hold that stood is over, and its signal is cleared. */
function lift(ctx: PoolContext, reading: Figures): null {
  if (ctx.memoryHold.since !== null) log(`fill: the host's memory is ${percentWords(reading)} used, under ${LIFT_UNDER_PERCENT}%, so runs start again`);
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
  Object.assign(state, { since: null, said: null, told: false });
  if (state.signalled !== null) writeSignal(ctx, []);
}

/** The run of `runs`, the largest first, as the board of `ctx` knows it, or null when no run could be read. */
function largestRun(ctx: PoolContext, runs: readonly RunMemory[]): Largest | null {
  const top = runs[0];
  if (top === undefined) return null;
  const entry = ctx.store.get().entries.find((each) => runOf(each) === top.unit);
  const label = runLabel(top);
  const key = entry?.ticket.key ?? (label === top.unit ? null : label);
  return { key, name: key ?? label, bytes: top.bytes };
}

/** The unit the run of `entry` is capped under. PURE. */
const runOf = (entry: Entry): string => runUnitName(entry.batch ?? entry.ticket.key);

/** The one signal of a hold, which `reason` says, standing `since`, over the `largest` run. Its `act` names `stop` only for a run it can stop. PURE. */
function signalOf({ reason, since, largest }: Readonly<{ reason: string; since: number; largest: Largest | null }>): BoardSignal {
  const lifts = `the hold lifts by itself under ${LIFT_UNDER_PERCENT}%`;
  return {
    kind: "host-memory", key: largest?.key ?? null, since,
    reason: largest === null ? reason : `${reason}; the largest run is ${largest.name} at ${gbWords(largest.bytes)}`,
    act: (largest?.key ?? null) === null ? `no board action: ${lifts}` : `\`stop\` that run if its memory does not fall; ${lifts}`,
  };
}

/** Write `signals` as the `host-memory` list of the board of `ctx` when it is not what was last written. A refusal is logged, and tried again on the next pass. */
function writeSignal(ctx: PoolContext, signals: readonly BoardSignal[]): void {
  const text = JSON.stringify(signals);
  if (ctx.memoryHold.signalled === text) return;
  const written = attempt(() => setSignals(ctx.settings.stateDir, "host-memory", signals));
  if (!written.ok) return log(`host memory: the card could not be written, so it is tried again on the next pass: ${messageOf(written.error).split("\n")[0]}`);
  const state = ctx.memoryHold;
  state.signalled = signals.length === 0 ? null : text;
}

/** Tell the `largest` run of the hold of `ctx`, on the figures `reading`, once: a run that cannot be typed into is said in the log, and the card still names it. */
function tell(ctx: PoolContext, reading: Figures, largest: Largest | null): void {
  const state = ctx.memoryHold;
  if (state.told || largest === null) return;
  state.told = true;
  if (largest.key === null) return log(`host memory: the largest run, ${largest.name}, is no ticket's, so no worker is told`);
  const text = `The host's memory is ${percentWords(reading)} used and your run is the largest (${gbWords(largest.bytes)}). Stop or shrink the heavy command you are running now, and run heavy parallel commands under systemd-run as your brief says.`;
  state.telling = tellFromBoard(ctx, largest.key, text).then(
    () => {},
    (err: unknown) => log(`host memory: ${largest.key}'s worker was not told (${messageOf(err).split("\n")[0]})`),
  );
}
