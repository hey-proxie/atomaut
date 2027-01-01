// @ts-check
/**
 * What a pool's reads of moved paths keep of each clone between them (HEY-677): what git said of its default branch, and the order of the reads, one of which at a time asks its git.
 */
import { TimeLimitError, withinTime } from "../../install/time-limit.ts";
import { defaultRef } from "../generated-files/read.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Clone } from "./find.types.ts";
import { emptyHistory } from "./history.ts";
import type { CloneMemory, CloneRead } from "./read.types.ts";

/** What each pool's reads keep of each clone, by repository. */
const clones = new WeakMap<object, Map<string, CloneMemory>>();

/**
 * The clone of `repository` as a read asks it, at the commit its default branch is at as last fetched.
 * @param context the pool's context
 * @param repository the clone's name
 */
export async function cloneOf(context: PoolContext, repository: string): Promise<Clone> {
  const { git, settings } = context;
  const folder = settings.clones[repository];
  const head = await git(folder, ["rev-parse", await defaultRef(git, folder)]);
  const { history, diffs } = memoryFor(context, repository);
  return { git, folder, head: head.trim(), history, diffs, asked: new Set() };
}

/**
 * What the reads of the pool `context` keep of the clone of `repository`.
 * @param context the pool's context
 * @param repository the clone's name
 */
export function memoryFor(context: PoolContext, repository: string): CloneMemory {
  const ofPool = clones.get(context) ?? new Map<string, CloneMemory>();
  clones.set(context, ofPool);
  const found = ofPool.get(repository) ?? { history: emptyHistory(), diffs: new Map(), turn: Promise.resolve(), isReading: false };
  ofPool.set(repository, found);
  return found;
}

/**
 * Run the pass's `read` of a clone in its turn, and mark the clone as under way until that turn ends, so no second one is begun beside it.
 * @param memory what is kept of the clone
 * @param read the read to run
 * @param abandonMs how long a read may run before the next stops waiting for it
 */
export function asPassRead<T>(memory: CloneMemory, read: CloneRead<T>, abandonMs: number): Promise<T> {
  const done = inTurn(memory, read, abandonMs);
  Object.assign(memory, { isReading: true });
  void unmarkAfter(memory, memory.turn);
  return done;
}

/** Mark the clone of `memory` as no longer under way once `turn` ends. */
async function unmarkAfter(memory: CloneMemory, turn: Promise<unknown>): Promise<void> {
  await turn;
  Object.assign(memory, { isReading: false });
}

/**
 * Run `read` once the reads of the clone of `memory` begun before it have ended, or were given up on.
 * @param memory what is kept of the clone
 * @param read the read to run
 * @param abandonMs how long a read may run before the next stops waiting for it
 */
export function inTurn<T>(memory: CloneMemory, read: CloneRead<T>, abandonMs: number): Promise<T> {
  const done = after(memory.turn, read);
  Object.assign(memory, { turn: ended(memory, done, abandonMs) });
  return done;
}

/** `read`, begun once `turn` has ended. */
async function after<T>(turn: Promise<unknown>, read: CloneRead<T>): Promise<T> {
  await turn;
  return read();
}

/**
 * The end of the turn of `read`, which began after the turn `memory` holds now: however the read ends, its failure being its own caller's, or `abandonMs` after it began, since a git that never exits would otherwise stop the clone being read.
 * A read given up on may still resume, so the reads after it keep a history of their own, which it cannot write answers of an older commit into.
 */
async function ended(memory: CloneMemory, read: Promise<unknown>, abandonMs: number): Promise<void> {
  await memory.turn;
  const [outcome] = await Promise.allSettled([withinTime(abandonMs, "a read of moved files that was given up on", read)]);
  if (outcome.status === "rejected" && outcome.reason instanceof TimeLimitError) Object.assign(memory, { history: emptyHistory() });
}

/** Drop what is kept of the paths the read of a clone did not ask about, from its `history`: none in `asked`, so no run claims them now. */
export function forgetUnasked({ history, asked }: Clone): void {
  dropUnasked(history.there, asked);
  dropUnasked(history.removals, asked);
}

/** Drop from `kept` the paths not in `asked`. */
function dropUnasked(kept: Map<string, unknown>, asked: ReadonlySet<string>): void {
  for (const path of kept.keys()) if (!asked.has(path)) kept.delete(path);
}
