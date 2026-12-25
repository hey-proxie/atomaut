// @ts-check
/**
 * module: a ticket's state and text are read again only when the tracker says it changed (HEY-288). Each refresh asks `changedSince` for the tickets updated since the last good one and answers the others from what was read before;
 * every {@link DEFAULT_RECONCILE_MINUTES} minutes, and at the board's start, everything asked for is read again. A tracker without `changedSince` is read as before.
 */
import { DEFAULT_RECONCILE_MINUTES } from "../../lib/reconcile-minutes.ts";
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { TicketText } from "../../plugins/contracts/tracker.ts";
import type { ChangedTicket, TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { log } from "../pool/pool-state.ts";
import type { TextsRead } from "../start-order/follow-priority.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

/** How far before the last good refresh's start the changes are asked from: it covers a host clock that differs from the tracker's, and one missed refresh. */
const CHANGE_OVERLAP_MS = 5 * 60_000;
const FULL_READ_MS = DEFAULT_RECONCILE_MINUTES * 60_000;

/** What was read of the tickets, by key. A full read starts a new one, so a slower read of before it cannot write into it. */
type Held = Readonly<{ states: Map<string, string>; texts: Map<string, TicketText> }>;

/** The reads of one refresh, each undefined where the tracker has none of its kind. */
export type TrackerPass = Readonly<{
  states: TicketSource["stateTypes"];
  /** Reads the unfinished runs' tickets whether or not they changed, since a change of priority is not shown to move `updatedAt`. */
  texts: TextsRead | undefined;
  /** Moves the time the next query asks from on to this refresh's start, unless the query or a read it caused failed. */
  finish: () => void;
}>;

/** What one board keeps between refreshes. */
class TicketMemory {
  private held: Held = { states: new Map(), texts: new Map() };
  /** The latest `updatedAt` the tracker has reported of each ticket. */
  private readonly updatedAt = new Map<string, string>();
  /** The start of the last refresh whose query and reads all succeeded. */
  private since: number | null = null;
  private fullAt = 0;
  private isFailing = false;

  /** Readies what is held for a refresh that starts at `startedAt`: starts a full read when one is due, else drops what `changedSince` reports changed. False when it could not say. */
  async refresh(startedAt: number, changedSince: NonNullable<TicketSource["changedSince"]>): Promise<boolean> {
    if (this.since === null || startedAt - this.fullAt >= FULL_READ_MS) return this.startFullRead(startedAt);
    const since = this.since - CHANGE_OVERLAP_MS;
    const asked = await attemptAsync(() => changedSince(since));
    if (!asked.ok) return this.sayFailed(asked.error);
    this.isFailing = false;
    this.forget(asked.value);
    return true;
  }

  /** What is held now, and the latest `updatedAt` of each ticket. */
  reads(): Readonly<{ held: Held; updatedAt: ReadonlyMap<string, string> }> {
    return { held: this.held, updatedAt: this.updatedAt };
  }

  succeededFrom(startedAt: number): void {
    this.since = startedAt;
  }

  private startFullRead(startedAt: number): true {
    this.held = { states: new Map(), texts: new Map() };
    this.fullAt = startedAt;
    return true;
  }

  /** Logs `error`, once until the query answers again. */
  private sayFailed(error: unknown): false {
    if (!this.isFailing) log(`the tracker could not say which tickets changed, so until it can only tickets not read before are read, and all of them every ${DEFAULT_RECONCILE_MINUTES} minutes: ${messageOf(error)}`);
    this.isFailing = true;
    return false;
  }

  /** Drops what is held of each ticket of `changed` whose `updatedAt` was not seen before. */
  private forget(changed: readonly ChangedTicket[]): void {
    for (const { key, updatedAt } of changed.filter((each) => this.updatedAt.get(each.key) !== each.updatedAt)) {
      this.updatedAt.set(key, updatedAt);
      this.drop(key);
    }
  }

  private drop(key: string): void {
    this.held.states.delete(key);
    this.held.texts.delete(key);
  }
}

const MEMORIES = new WeakMap<PoolContext, TicketMemory>();

/** Starts a refresh of `ctx`'s board: notes the time, then asks the tracker what changed, or starts a full read when one is due. Never throws. */
export async function beginTrackerPass(ctx: PoolContext): Promise<TrackerPass> {
  const { source, now } = ctx;
  if (source.changedSince === undefined) return passThrough(source);
  const startedAt = now();
  const memory = memoryOf(ctx);
  const isQueried = await memory.refresh(startedAt, source.changedSince.bind(source));
  return passOver(source, memory, { startedAt, isQueried });
}

function passThrough(source: TicketSource): TrackerPass {
  const { texts, stateTypes } = boundReads(source);
  return { states: stateTypes, texts: texts && ((keys) => texts(keys)), finish: () => {} };
}

/** The reads of `source`, each still called on it. */
const boundReads = (source: TicketSource): Pick<TicketSource, "stateTypes" | "texts"> => ({ stateTypes: source.stateTypes?.bind(source), texts: source.texts?.bind(source) });

function memoryOf(ctx: PoolContext): TicketMemory {
  const memory = MEMORIES.get(ctx) ?? new TicketMemory();
  MEMORIES.set(ctx, memory);
  return memory;
}

/** The reads of the refresh that started at `startedAt`, answered from `memory` where it can, else by the reads of `source`. `isQueried` is false when the tracker could not say what changed. */
function passOver(source: TicketSource, memory: TicketMemory, { startedAt, isQueried }: Readonly<{ startedAt: number; isQueried: boolean }>): TrackerPass {
  const { texts, stateTypes } = boundReads(source);
  let succeeded = isQueried;
  const { held, updatedAt } = memory.reads();
  const failed = (): void => { succeeded = false; };
  return {
    states: stateTypes && ((keys) => readChanged(keys, { held: held.states, updatedAt, read: stateTypes, failed })),
    texts: texts && ((keys, unfinished) => readChanged(keys, { held: held.texts, updatedAt, read: texts, failed, always: unfinished })),
    finish: () => { if (succeeded) memory.succeededFrom(startedAt); },
  };
}

type Reading<T> = Readonly<{
  held: Map<string, T>;
  updatedAt: ReadonlyMap<string, string>;
  read: (keys: readonly string[]) => Promise<ReadonlyMap<string, T>>;
  failed: () => void;
  always?: ReadonlySet<string>;
}>;

/** What the read of `reading` would give for `keys`, asking it only for those not held and those it says to read always. THROWS what the read throws. */
async function readChanged<T>(keys: readonly string[], reading: Reading<T>): Promise<ReadonlyMap<string, T>> {
  const { held, always } = reading;
  const asked = keys.filter((key) => always?.has(key) === true || !held.has(key));
  const answers = new Map(keys.filter((key) => !asked.includes(key)).map((key) => [key, held.get(key)!]));
  if (asked.length === 0) return answers;
  return new Map([...answers, ...(await readAndHold(asked, reading))]);
}

/** Reads `asked` with `read` and holds each answer in `held`, telling `failed` when it throws. A ticket whose `updatedAt` moved while it was being read is not held, so it is read again. */
async function readAndHold<T>(asked: readonly string[], { held, updatedAt, read, failed }: Reading<T>): Promise<ReadonlyMap<string, T>> {
  const before = new Map(asked.map((key) => [key, updatedAt.get(key)]));
  const answer = await attemptAsync(() => read(asked));
  if (!answer.ok) {
    failed();
    throw answer.error;
  }
  for (const key of asked) keep({ held, key, value: answer.value.get(key), isCurrent: updatedAt.get(key) === before.get(key) });
  return answer.value;
}

/** Holds `value` in `held` as what was read of `key`, or nothing when the tracker gave none or, by `isCurrent`, has reported a newer change since. */
function keep<T>({ held, key, value, isCurrent }: Readonly<{ held: Map<string, T>; key: string; value: T | undefined; isCurrent: boolean }>): void {
  if (value === undefined || !isCurrent) held.delete(key);
  else held.set(key, value);
}
