// @ts-check
/**
 * The blockers nobody is working on, as `long-wait` signals of `needs_attention` (HEY-263). On 2026-12-22 A11-631 and A11-653 waited on a Backlog ticket with no run, and A11-700 on a run that had finished as `checked` four days
 * earlier, and nothing listed either. The `unblocked` pass (`unblocked/sweep.ts`) runs this and writes its signals beside its own.
 *
 * `detect.ts` decides; this reads the tracker for the off-board tickets the walk reaches, and lists each root once it has been dead for more than {@link DEAD_AFTER_MS}. The list is worked out afresh each pass, so an item goes
 * when its blocker moves.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import type { BoardSignal } from "../board-signals/store.ts";
import { firstLine } from "../dependency-updates/context.ts";
import { takenState } from "../pick-taken.ts";
import type { PoolContext } from "../pool-context.ts";
import { log } from "../pool-state.ts";
import { claimantOf } from "../settings.ts";
import { READ_EVERY_MS } from "../unblocked/detect.ts";
import { DEAD_BLOCKER_TARGET, walkWaits, type Root, type TicketFacts, type Walk } from "./detect.ts";
import { load, save, type FirstSeen } from "./store.ts";

/** How long a blocker may be dead before it is listed: the ticket's 30 minutes. */
export const DEAD_AFTER_MS = 30 * 60_000;

/** The most tickets one pass reads from the tracker. A ticket past it keeps its last answer, or is not judged until a later pass. */
export const READS_PER_PASS = 50;

type Answer = Readonly<{ at: number; facts: TicketFacts }>;

/** What the pass remembers between passes, in memory: the tracker's answers, when a read last failed, and what it has said. */
type Memory = { answers: Map<string, Answer>; failedAt?: number; said: Set<string> };

const memories = new WeakMap<PoolContext, Memory>();

/**
 * The signals of the dead blockers of `ctx`'s board, or null when the tracker could not be read, so that the last ones stand.
 * @param ctx the pool
 */
export async function syncDeadBlockers(ctx: PoolContext): Promise<BoardSignal[] | null> {
  const memory = memoryOf(ctx);
  // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- why a failed read is not tried at the next refresh is not in the code
  // A read that failed is tried again as seldom as one that succeeded: the board refreshes each minute, and a rate limit is not fed by asking for every ticket again.
  if (memory.failedAt !== undefined && ctx.now() - memory.failedAt < READ_EVERY_MS) return null;
  const walk = await walkReading(ctx, memory);
  return walk === null ? null : signalsOf(ctx, walk);
}

/**
 * What the pass of `ctx` remembers.
 * @param ctx the pool
 */
function memoryOf(ctx: PoolContext): Memory {
  const memory = memories.get(ctx) ?? { answers: new Map(), said: new Set() };
  memories.set(ctx, memory);
  return memory;
}

/**
 * Walk the waits, reading each off-board ticket the walk reaches that has no answer from the last five minutes until it wants no more, at most `left` of them. Null when the tracker cannot be asked, which is said once.
 * @param ctx the pool
 * @param memory what the pass remembers
 * @param left how many tickets this pass may still read
 */
async function walkReading(ctx: PoolContext, memory: Memory, left = READS_PER_PASS): Promise<Walk | null> {
  const walk = walkOf(ctx, memory);
  const wanted = due(walk, memory, ctx.now()).slice(0, left);
  if (wanted.length === 0) return forget(memory, walk);
  const read = await attemptAsync(() => readInto(ctx, memory, wanted));
  if (!read.ok) return failed(ctx, memory, read.error);
  return walkReading(ctx, memory, left - wanted.length);
}

/**
 * Remember that a read failed now, and say so once.
 * @param ctx the pool
 * @param memory what the pass remembers
 * @param error what the read threw
 */
function failed(ctx: PoolContext, memory: Memory, error: unknown): null {
  Object.assign(memory, { failedAt: ctx.now() });
  sayOnce(memory, `dead blockers: the tracker could not be read (${firstLine(error)}); the last list stands`);
  return null;
}

/**
 * One walk of the board's waits over the answers kept.
 * @param ctx the pool
 * @param memory what the pass remembers
 */
function walkOf(ctx: PoolContext, memory: Memory): Walk {
  const label = ctx.settings.providers.blocks.tracker.settings.ticketLabel?.value;
  const facts = new Map([...memory.answers].map(([key, answer]) => [key, answer.facts]));
  return walkWaits({ queue: ctx.store.get(), facts, label: typeof label === "string" && label.trim() !== "" ? label.trim() : null });
}

/**
 * The tickets of `walk` to read now: those never read first, then those whose answer is oldest.
 * @param walk whose off-board tickets are asked of
 * @param memory what the pass remembers
 * @param now the time (ms)
 */
function due(walk: Walk, memory: Memory, now: number): string[] {
  const answeredAt = (key: string): number => memory.answers.get(key)?.at ?? 0;
  return [...walk.offBoard].filter((key) => !memory.answers.has(key) || now - answeredAt(key) >= READ_EVERY_MS).sort((a, b) => answeredAt(a) - answeredAt(b));
}

/**
 * Drop the answers for tickets `walk` no longer reaches, and give the walk back.
 * @param memory what the pass remembers
 */
function forget(memory: Memory, walk: Walk): Walk {
  for (const key of memory.answers.keys()) if (!walk.offBoard.has(key)) memory.answers.delete(key);
  return walk;
}

/**
 * Read what the tracker says of each of `keys` and keep it. THROWS when the tracker cannot be asked, and keeps nothing.
 * @param ctx the pool
 * @param memory what the pass remembers
 * @param keys the tickets to read
 */
async function readInto(ctx: PoolContext, memory: Memory, keys: readonly string[]): Promise<void> {
  const tickets = await Promise.all(keys.map((key) => ctx.source.read(key)));
  const found = keys.filter((_, index) => tickets[index] !== null);
  const [blockers, pulls, claims] = await Promise.all([ctx.source.blockers?.(found), ctx.source.pullStates?.(found), ctx.source.claims?.(found)]);
  const self = claimantOf(ctx.settings);
  keys.forEach((key, index) => {
    const ticket = tickets[index];
    const claimant = claims?.get(key);
    const held = ticket !== null && takenState(ticket, ctx.settings.takenStates, claimant, self) !== null;
    memory.answers.set(key, { at: ctx.now(), facts: { ticket, blockers: blockers?.get(key) ?? [], pulls: pulls?.get(key) ?? {}, heldBy: held ? (claimant ?? null) : null } });
  });
}

/**
 * Keep when each root of `walk` was first seen dead, and give the signals of those dead for long enough. A ticket the walk could not judge keeps its time.
 * @param ctx the pool
 */
function signalsOf(ctx: PoolContext, walk: Walk): BoardSignal[] {
  const { stateDir } = ctx.settings;
  const before = load(stateDir);
  const now = ctx.now();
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

/**
 * Say `line` once for as long as the board runs.
 * @param memory what the pass remembers
 * @param line what to say
 */
function sayOnce(memory: Memory, line: string): void {
  if (memory.said.has(line)) return;
  memory.said.add(line);
  log(line);
}
