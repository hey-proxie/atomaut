// @ts-check
/**
 * Rewriting the old addresses of a moved repository in the board's data (HEY-152): the pure half, which reads no pool. `apply.ts` runs it on the queue, the reviewer memory file and the pool's own copies.
 *
 * ONLY A WHOLE ADDRESS IS REWRITTEN, never a sentence that quotes one: free text is history, GitHub redirects the old address anyway, and a rewrite inside prose could corrupt it for no benefit. Every function here that changes something
 * returns the same object when nothing needed changing, so a clean pass writes nothing.
 */
import { parsePull } from "../board-view/pull-url.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { readReviewerMemory, writeReviewerMemory } from "../reviewer-port/reviewer-port.ts";
import type { ReviewerMemory } from "../reviewer-port/reviewer-memory-file.types.ts";
import { isMoved, movedAddress } from "./moves.ts";
import type { RepositoryMoves } from "./moves.types.ts";

/** A pull request's address, led by nothing or by `unheld ` (the base-merge memory's key for a pull request no run holds) and followed by nothing or by `@` and the rest of a `url@head` key. */
const KEYED_BY_PULL = /^(unheld )?(https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+)(@[\s\S]*)?$/;

/**
 * The queue with each pull request address of a moved repository, in its entries, its run log and its publish run, rewritten to the repository's current name. Reasons, bodies and any other text that quotes an address stay as written.
 * The same `queue` when nothing moved, or when `moves` (the record of moves) is undefined or empty. PURE.
 */
export function moveQueuePulls(queue: Queue, moves: RepositoryMoves | undefined): Queue {
  if (moves === undefined || Object.keys(moves).length === 0) return queue;
  const entries = movedDeep(moves, queue.entries) as Queue["entries"];
  const runLog = queue.runLog === undefined ? undefined : movedDeep(moves, queue.runLog) as NonNullable<Queue["runLog"]>;
  const publish = queue.publish === undefined ? undefined : movedDeep(moves, queue.publish) as NonNullable<Queue["publish"]>;
  if (entries === queue.entries && runLog === queue.runLog && publish === queue.publish) return queue;
  return { ...queue, entries, ...(runLog === undefined ? {} : { runLog }), ...(publish === undefined ? {} : { publish }) };
}

/**
 * `value` with every string that is a whole address of a moved repository, and every key that is one or starts a `url@head`, rewritten, at any depth. The same object when none is: a branch that did not change is kept as it was. An object that holds
 * a pull request under both names keeps the value of the one under the current name: it was written after the move. PURE.
 *
 * @param moves the record of moves
 * @param value any JSON value
 */
function movedDeep(moves: RepositoryMoves, value: unknown): unknown {
  if (typeof value === "string") return movedValue(moves, value);
  if (Array.isArray(value)) return keptIfSame(value, value.map((item) => movedDeep(moves, item)));
  if (value === null || typeof value !== "object") return value;
  const moved = Object.entries(value).map(([was, item]) => ({ was, key: movedKey(moves, was), item: movedDeep(moves, item) }));
  if (moved.every(({ was, key, item }) => key === was && item === (value as Record<string, unknown>)[was])) return value;
  return Object.fromEntries([...moved.filter(({ was, key }) => key !== was), ...moved.filter(({ was, key }) => key === was)].map(({ key, item }) => [key, item]));
}

/** `rewritten` unless every item of it is the item of `list` at its place, in which case `list` itself. PURE. */
const keptIfSame = (list: readonly unknown[], rewritten: readonly unknown[]): readonly unknown[] => (rewritten.every((item, at) => item === list[at]) ? list : rewritten);

/**
 * `text` with the address it is whole moved to the repository's current name, or `text` itself when it is no address of a moved repository. PURE.
 *
 * @param moves the record of moves
 * @param text a string value
 */
export const movedValue = (moves: RepositoryMoves, text: string): string => (parsePull(text) !== null && isMoved(moves, text) ? movedAddress(moves, text) : text);

/**
 * `key` with the address it holds moved to the repository's current name, when the address is followed by nothing or by `@` and the head (a `url@head` key), and `key` itself otherwise. PURE.
 *
 * @param moves the record of moves
 * @param key the key of a map or of an object
 */
export function movedKey(moves: RepositoryMoves, key: string): string {
  const match = KEYED_BY_PULL.exec(key);
  return match !== null && isMoved(moves, match[2]) ? `${match[1] ?? ""}${movedAddress(moves, match[2])}${match[3] ?? ""}` : key;
}

/**
 * Rewrites the reviewer memory file `file` as {@link moveReviewerMemory} does, and writes it only when something moved. A file that is missing or cannot be read is left alone. Throws when the write fails. Needed beside the pool's own copies: `rememberReviewers`
 * takes the file in before it writes, and a file left with the old spelling would put the old keys back into the pool's sets. `moves` is the record of moves.
 *
 * @param file the memory file's path
 * @param moves the record of moves
 */
export function moveReviewerFile(file: string, moves: RepositoryMoves): void {
  const read = readReviewerMemory(file);
  const moved = moveReviewerMemory(read.memory, moves);
  if (!read.unreadable && moved !== read.memory) writeReviewerMemory(file, moved);
}

/**
 * The reviewer memory with the `url@head` keys of a moved repository's pull requests rewritten to its current name: `started`, `resumed`, `rereviewed`, `reposts`, `unclaimed`, `looks`, `refusals` and `carried`, each with its values as they were.
 * The same memory when nothing moved; otherwise a copy, which shares `heads`, `seen` and `starts` with `memory` and leaves it as it was. PURE.
 *
 * @param memory the memory read from disk
 * @param moves the record of moves, or undefined for none
 */
export function moveReviewerMemory(memory: ReviewerMemory, moves: RepositoryMoves | undefined): ReviewerMemory {
  if (moves === undefined || Object.keys(moves).length === 0) return memory;
  const copy: ReviewerMemory = { ...memory, started: new Set(memory.started), resumed: new Set(memory.resumed), rereviewed: new Set(memory.rereviewed), reposts: new Map(memory.reposts),
    unclaimed: new Map(memory.unclaimed), looks: new Map(memory.looks), refusals: new Map(memory.refusals), carried: new Map(memory.carried) };
  return didMoveMemoryInPlace(moves, copy) ? copy : memory;
}

/**
 * Rewrites the `url@head` keys of every keyed field of `memory` in place, and answers whether any changed. `heads` is left: its labels are a reviewer's seat, a repository's key and a pull request's number, which name no address.
 *
 * @param moves the record of moves
 * @param memory the memory to rewrite
 */
export function didMoveMemoryInPlace(moves: RepositoryMoves, memory: ReviewerMemory): boolean {
  const sets = [memory.started, memory.resumed, memory.rereviewed].map((set) => didMoveSet(moves, set));
  const maps = [memory.reposts, memory.unclaimed, memory.looks, memory.refusals, memory.carried].map((map) => didMoveMap(moves, map as Map<string, unknown>));
  return [...sets, ...maps].some(Boolean);
}

/**
 * Rewrites the keys of `set` in place, each to {@link movedKey}'s answer, and answers whether any changed.
 *
 * @param moves the record of moves
 * @param set the set to rewrite
 */
export function didMoveSet(moves: RepositoryMoves, set: Set<string>): boolean {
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
export function didMoveMap<V>(moves: RepositoryMoves, map: Map<string, V>): boolean {
  const entries = [...map];
  const stays = entries.filter(([key]) => movedKey(moves, key) === key);
  const goes = entries.filter(([key]) => movedKey(moves, key) !== key).map(([key, value]) => [movedKey(moves, key), value] as const);
  if (goes.length === 0) return false;
  map.clear();
  for (const [key, value] of [...goes, ...stays]) map.set(key, value);
  return true;
}
