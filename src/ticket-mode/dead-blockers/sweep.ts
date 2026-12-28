// @ts-check
/**
 * The blockers nobody is working on, as `long-wait` signals of `needs_attention` (HEY-263). On 2026-12-22 A11-631 and A11-653 waited on a Backlog ticket with no run, and A11-700 on a run that had finished as `checked` four days
 * earlier, and nothing listed either. The `unblocked` pass (`unblocked/sweep.ts`) runs this and writes its signals beside its own.
 *
 * `detect.ts` decides; this reads the tracker for the off-board tickets the walk reaches, and lists each root once it has been dead for more than {@link DEAD_AFTER_MS}. The list is worked out afresh each pass, so an item goes
 * when its blocker moves.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { firstLine } from "../dependency-updates/context.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { claimantOf } from "../settings/instance-identity.ts";
import { takenState } from "../ticket-picking/pick-taken.ts";
import { READ_EVERY_MS } from "../unblocked/detect.ts";
import { DEAD_BLOCKER_TARGET, walkWaits } from "./detect.ts";
import type { Root, Walk } from "./detect.types.ts";
import { load, save } from "./store.ts";
import type { FirstSeen } from "./store.types.ts";
import type { Memory, ReadStep } from "./sweep.types.ts";

/** How long a blocker may be dead before it is listed: the ticket's 30 minutes. */
export const DEAD_AFTER_MS = 30 * 60_000;

/** The most tickets one pass reads from the tracker. A ticket past it keeps its last answer, or is not judged until a later pass. */
export const READS_PER_PASS = 50;

const memories = new WeakMap<PoolContext, Memory>();

/**
 * The signals of the dead blockers of `context`'s board, or null when the tracker could not be read, so that the last ones stand. A read that failed is tried again as seldom as one that succeeded: the board refreshes each minute, and a rate
 * limit is not fed by asking for every ticket again.
 * @param context the pool
 */
export async function syncDeadBlockers(context: PoolContext): Promise<BoardSignal[] | null> {
  const memory = memoryOf(context);
  if (memory.failedAt !== undefined && context.now() - memory.failedAt < READ_EVERY_MS) return null;
  const walk = await walkReading(context, memory);
  return walk === null ? null : signalsOf(context, walk);
}

/**
 * What the pass of `context` remembers.
 * @param context the pool
 */
function memoryOf(context: PoolContext): Memory {
  const memory = memories.get(context) ?? { answers: new Map(), said: new Set() };
  memories.set(context, memory);
  return memory;
}

/**
 * Walk the waits, reading each off-board ticket the walk reaches that has no answer from the last five minutes until it wants no more, at most `left` of them. Null when the tracker cannot be asked, which is said once.
 * @param context the pool
 * @param memory what the pass remembers
 * @param left how many tickets this pass may still read
 */
async function walkReading(context: PoolContext, memory: Memory, left = READS_PER_PASS): Promise<Walk | null> {
  const step = await readStep(context, memory, left);
  return "stop" in step ? step.stop : walkReading(context, memory, left - step.read);
}

/**
 * Reads the due tickets that the `left` reads allow, or says why the walk ends here.
 * @param context the pool
 * @param memory what the pass remembers
 * @param left how many tickets this pass may still read
 */
async function readStep(context: PoolContext, memory: Memory, left: number): Promise<ReadStep> {
  const walk = walkOf(context, memory);
  const wanted = due(walk, memory, context.now()).slice(0, left);
  if (wanted.length === 0) return { stop: forgetUnreached(memory, walk) };
  const read = await attemptAsync(() => readInto(context, memory, wanted));
  if (!read.ok) return { stop: failed(context, memory, read.error) };
  readAnswered(context, "dead-blockers");
  return { read: wanted.length };
}

/**
 * Remember that a read failed now, and tell the rule of repeated reads.
 * @param context the pool
 * @param memory what the pass remembers
 * @param error what the read threw
 */
function failed(context: PoolContext, memory: Memory, error: unknown): null {
  Object.assign(memory, { failedAt: context.now() });
  readMissed(context, { key: "dead-blockers", service: "linear", words: `dead blockers: the tracker could not be read (${firstLine(error)}); the last list stands`, undone: "the lists of blocked tickets stand as they were", everyMs: READ_EVERY_MS });
  return null;
}

/**
 * One walk of the board's waits over the answers kept.
 * @param context the pool
 * @param memory what the pass remembers
 */
function walkOf(context: PoolContext, memory: Memory): Walk {
  const label = context.settings.providers.blocks.tracker.settings.ticketLabel?.value;
  const facts = new Map([...memory.answers].map(([key, answer]) => [key, answer.facts]));
  return walkWaits({ queue: context.store.get(), facts, label: typeof label === "string" && label.trim() !== "" ? label.trim() : null });
}

/**
 * The tickets of `walk` to read now: those never read first, then those whose answer is oldest.
 * @param walk whose off-board tickets are asked of
 * @param memory what the pass remembers
 * @param now the time (ms)
 */
function due(walk: Walk, memory: Memory, now: number): string[] {
  const answeredAt = (key: string): number => memory.answers.get(key)?.at ?? 0;
  return [...walk.offBoard].filter((key) => !memory.answers.has(key) || now - answeredAt(key) >= READ_EVERY_MS).toSorted((a, b) => answeredAt(a) - answeredAt(b));
}

/**
 * Drop the answers for tickets `walk` no longer reaches, and give the walk back.
 * @param memory what the pass remembers
 */
function forgetUnreached(memory: Memory, walk: Walk): Walk {
  for (const key of memory.answers.keys()) if (!walk.offBoard.has(key)) memory.answers.delete(key);
  return walk;
}

/**
 * Read what the tracker says of each of `keys` and keep it. THROWS when the tracker cannot be asked, and keeps nothing.
 * @param context the pool
 * @param memory what the pass remembers
 * @param keys the tickets to read
 */
async function readInto(context: PoolContext, memory: Memory, keys: readonly string[]): Promise<void> {
  const tickets = await Promise.all(keys.map((key) => context.source.read(key)));
  const found = keys.filter((_, index) => tickets[index] !== null);
  const [blockers, pulls, claims] = await Promise.all([context.source.blockers?.(found), context.source.pullStates?.(found), context.source.claims?.(found)]);
  for (const [index, key] of keys.entries()) {
    const ticket = tickets[index];
    memory.answers.set(key, { at: context.now(), facts: { ticket, blockers: blockers?.get(key) ?? [], pulls: pulls?.get(key) ?? {}, heldBy: heldByOf(context, ticket, claims?.get(key)) } });
  }
}

/**
 * The claimant that holds `ticket` when the tracker takes it, or null when nothing holds it.
 * @param context the pool
 * @param ticket what the tracker read, or null when it has none
 * @param claimant who claims the ticket, when someone does
 */
function heldByOf(context: PoolContext, ticket: Ticket | null, claimant: string | undefined): string | null {
  const self = claimantOf(context.settings);
  const isHeld = ticket !== null && takenState(ticket, { takenStates: context.settings.takenStates, claimant, self }) !== null;
  return isHeld ? (claimant ?? null) : null;
}

/**
 * Keep when each root of `walk` was first seen dead, and give the signals of those dead for long enough. A ticket the walk could not judge keeps its time.
 * @param context the pool
 */
function signalsOf(context: PoolContext, walk: Walk): BoardSignal[] {
  const { stateDir } = context.settings;
  const before = load(stateDir);
  const now = context.now();
  const kept = Object.entries(before).filter(([key]) => walk.unknown.has(key));
  const seen: FirstSeen = Object.fromEntries([...kept, ...walk.roots.map(({ key }) => [key, before[key] ?? now] as const)]);
  if (JSON.stringify(seen) !== JSON.stringify(before)) save(stateDir, seen);
  return walk.roots.filter(({ key }) => now - seen[key] > DEAD_AFTER_MS).map((root) => signalOf(root, seen[root.key]));
}

/**
 * The signal of one root: the ticket's `key`, the `reason` it is dead and the `act` that ends the wait.
 * @param since when it was first seen dead (ms)
 */
const signalOf = ({ key, reason, act }: Root, since: number): BoardSignal => ({ kind: "long-wait", key, reason, since, act, target: `${DEAD_BLOCKER_TARGET}${key}` });
