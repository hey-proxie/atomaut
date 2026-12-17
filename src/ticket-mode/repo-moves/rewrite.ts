// @ts-check
/**
 * Rewriting the old addresses of a moved repository in the board's data (HEY-152): the pure half, which reads no pool. `apply.ts` runs it on the queue, the reviewer memory file and the pool's own copies.
 *
 * ONLY A WHOLE ADDRESS IS REWRITTEN, never a sentence that quotes one: free text is history, GitHub redirects the old address anyway, and a rewrite inside prose could corrupt it for no benefit. Every function here that changes something
 * returns the same object when nothing needed changing, so a clean pass writes nothing.
 */
import { parsePull } from "../board-view/pull-url.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { ReviewerMemory } from "../reviewer-port.ts";
import { isMoved, movedAddress, type RepoMoves } from "./moves.ts";

/** A pull request's address, followed by nothing or by `@` and the rest of a `url@head` key. */
const KEYED_BY_PULL = /^(https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+)(@[\s\S]*)?$/;

/**
 * The queue with each pull request address of a moved repository, in its entries, its run log and its publish run, rewritten to the repository's current name. Reasons, bodies and any other text that quotes an address stay as written.
 * The same `queue` when nothing moved, or when `moves` (the record of moves) is undefined or empty. PURE.
 */
export function moveQueuePulls(queue: Queue, moves: RepoMoves | undefined): Queue {
  if (moves === undefined || Object.keys(moves).length === 0) return queue;
  const entries = movedDeep(moves, queue.entries) as Queue["entries"];
  const runLog = queue.runLog === undefined ? undefined : movedDeep(moves, queue.runLog) as NonNullable<Queue["runLog"]>;
  const publish = queue.publish === undefined ? undefined : movedDeep(moves, queue.publish) as NonNullable<Queue["publish"]>;
  if (entries === queue.entries && runLog === queue.runLog && publish === queue.publish) return queue;
  return { ...queue, entries, ...(runLog === undefined ? {} : { runLog }), ...(publish === undefined ? {} : { publish }) };
}

/**
 * `value` with every string that is a whole address of a moved repository, and every key that is one or starts a `url@head`, rewritten, at any depth. The same object when none is: a branch that did not change is kept as it was. PURE.
 *
 * @param moves the record of moves
 * @param value any JSON value
 */
function movedDeep(moves: RepoMoves, value: unknown): unknown {
  if (typeof value === "string") return movedValue(moves, value);
  if (Array.isArray(value)) return keptIfSame(value, value.map((item) => movedDeep(moves, item)));
  if (value === null || typeof value !== "object") return value;
  const entries = Object.entries(value);
  const moved = entries.map(([key, item]) => [movedKey(moves, key), movedDeep(moves, item)] as const);
  return moved.every(([key, item], at) => key === entries[at][0] && item === entries[at][1]) ? value : Object.fromEntries(moved);
}

/** `rewritten` unless every item of it is the item of `list` at its place, in which case `list` itself. PURE. */
const keptIfSame = (list: readonly unknown[], rewritten: readonly unknown[]): readonly unknown[] => (rewritten.every((item, at) => item === list[at]) ? list : rewritten);

/**
 * `text` with the address it is whole moved to the repository's current name, or `text` itself when it is no address of a moved repository. PURE.
 *
 * @param moves the record of moves
 * @param text a string value
 */
export const movedValue = (moves: RepoMoves, text: string): string => (parsePull(text) !== null && isMoved(moves, text) ? movedAddress(moves, text) : text);

/**
 * `key` with the address it starts with moved to the repository's current name, when the address is followed by nothing or by `@` and the head (a `url@head` key), and `key` itself otherwise. PURE.
 *
 * @param moves the record of moves
 * @param key the key of a map or of an object
 */
export function movedKey(moves: RepoMoves, key: string): string {
  const match = KEYED_BY_PULL.exec(key);
  return match !== null && isMoved(moves, match[1]) ? `${movedAddress(moves, match[1])}${match[2] ?? ""}` : key;
}

/**
 * The reviewer memory with the `url@head` keys of a moved repository's pull requests rewritten to its current name: `started`, `resumed`, `rereviewed`, `reposts`, `unclaimed`, `looks`, `refusals` and `carried`, each with its values as they were.
 * The same memory when nothing moved; otherwise a copy, which shares `heads`, `seen` and `starts` with `memory` and leaves it as it was. PURE.
 *
 * @param memory the memory read from disk
 * @param moves the record of moves, or undefined for none
 */
export function moveReviewerMemory(memory: ReviewerMemory, moves: RepoMoves | undefined): ReviewerMemory {
  if (moves === undefined || Object.keys(moves).length === 0) return memory;
  const copy: ReviewerMemory = { ...memory, started: new Set(memory.started), resumed: new Set(memory.resumed), rereviewed: new Set(memory.rereviewed), reposts: new Map(memory.reposts),
    unclaimed: new Map(memory.unclaimed), looks: new Map(memory.looks), refusals: new Map(memory.refusals), carried: new Map(memory.carried) };
  return moveMemoryInPlace(moves, copy) ? copy : memory;
}

/**
 * Rewrites the `url@head` keys of every keyed field of `memory` in place, and answers whether any changed. `heads` is left: its labels are a reviewer's seat, a repository's key and a pull request's number, which name no address.
 *
 * @param moves the record of moves
 * @param memory the memory to rewrite
 */
export function moveMemoryInPlace(moves: RepoMoves, memory: ReviewerMemory): boolean {
  const sets = [memory.started, memory.resumed, memory.rereviewed].map((set) => moveSet(moves, set));
  const maps = [memory.reposts, memory.unclaimed, memory.looks, memory.refusals, memory.carried].map((map) => moveMap(moves, map as Map<string, unknown>));
  return [...sets, ...maps].some(Boolean);
}

/**
 * Rewrites the keys of `set` in place, each to {@link movedKey}'s answer, and answers whether any changed.
 *
 * @param moves the record of moves
 * @param set the set to rewrite
 */
export function moveSet(moves: RepoMoves, set: Set<string>): boolean {
  const old = [...set].filter((key) => movedKey(moves, key) !== key);
  for (const key of old) set.delete(key);
  for (const key of old) set.add(movedKey(moves, key));
  return old.length > 0;
}

/**
 * Rewrites the keys of `map` in place, and answers whether any changed. A key the map holds under the new name already keeps its value: it was written after the move.
 *
 * @param moves the record of moves
 * @param map the map to rewrite
 */
export function moveMap<V>(moves: RepoMoves, map: Map<string, V>): boolean {
  const entries = [...map];
  const stays = entries.filter(([key]) => movedKey(moves, key) === key);
  const goes = entries.filter(([key]) => movedKey(moves, key) !== key).map(([key, value]) => [movedKey(moves, key), value] as const);
  if (goes.length === 0) return false;
  map.clear();
  for (const [key, value] of [...goes, ...stays]) map.set(key, value);
  return true;
}
