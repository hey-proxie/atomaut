// @ts-check
/**
 * Which repository a name stands for after a transfer (HEY-152): the board's record of moves, `queue.repoMoves`, and the pure functions that read and change it.
 *
 * A TRANSFERRED REPOSITORY KEEPS ITS OLD NAME AS A REDIRECT, and a run that recorded a pull request before the transfer still holds it under the old address (`https://github.com/a11ign/agent-org/pull/7`) while the code host lists it under the new one
 * (`https://github.com/hey-proxie/atomaut/pull/7`). `isSamePull` keeps its contract that those are two addresses: it is pure and knows nothing of the board. What the board has learned is here. A move maps an old `owner/name`, lower-cased, to the
 * name GitHub gives it now. It outlives the transfer hold (`repo-holds/`): the hold clears once the clone's origin is repointed, and the old addresses still need translating after that.
 */
import { canonicalPull, isSamePull } from "../board-view/pull-url.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { withoutKeys } from "../../lib/without-keys.ts";

/** The moves of a queue: an old `owner/name`, lower-cased, to the `owner/name` GitHub gives it now. */
export type RepoMoves = NonNullable<Queue["repoMoves"]>;

/** A GitHub pull request's canonical address, split into the repository's `owner/name` and the pull request's number. */
const CANONICAL_PULL = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)$/;

/** One standing move: the old `owner/name` and the `owner/name` it moved to, both lower-cased. */
type Link = readonly [source: string, target: string];

/**
 * Whether `a` and `b` address the same pull request, or the same one under a name the repository has since moved from or to, as `moves` (undefined for none) records. PURE.
 *
 * @param moves the record of moves
 * @param a a pull request's address
 * @param b another
 */
export const samePullMoved = (moves: RepoMoves | undefined, a: string, b: string): boolean => isSamePull(a, b) || movedPull(moves, a) === movedPull(moves, b);

/** Whether `moves` (undefined for none) changes the address `url`: its repository has a recorded move. PURE. */
export const isMoved = (moves: RepoMoves | undefined, url: string): boolean => movedPull(moves, url) !== canonicalPull(url);

/**
 * The pull request at `url` in its canonical form ({@link canonicalPull}), with its repository followed through `moves` (undefined for none) to the name it has now. An address that is no GitHub pull request is returned as it is. PURE.
 *
 * @param moves the record of moves
 * @param url the pull request's address
 */
export function movedPull(moves: RepoMoves | undefined, url: string): string {
  const canonical = canonicalPull(url);
  const match = CANONICAL_PULL.exec(canonical);
  return match === null ? canonical : `https://github.com/${currentSlug(moves, match[1])}/pull/${match[2]}`;
}

/**
 * The address a pull request at `url` is given once its repository has moved: the repository's name as GitHub spells it now (the one {@link recordMove} was given), the number kept. The address `url` as it is when its repository has no move, or when it
 * is no GitHub pull request. What a rewrite writes, so that it spells the address as the code host does and an exact-keyed lookup finds it. PURE.
 *
 * @param moves the record of moves
 * @param url the pull request's address
 */
export function movedAddress(moves: RepoMoves | undefined, url: string): string {
  const match = CANONICAL_PULL.exec(canonicalPull(url));
  const last = match === null ? undefined : linksFrom(moves, match[1]).at(-1);
  return match === null || last === undefined ? url : `https://github.com/${moves?.[last[0]]}/pull/${match[2]}`;
}

/**
 * The `owner/name` that `slug` stands for now, lower-cased: the name it moved to, and the name that one moved to, for as long as the record goes. A name met twice ends the walk, so a record that came to hold a cycle still answers. PURE.
 *
 * @param moves the record of moves, or undefined for none
 * @param slug the `owner/name` to follow, in any case
 */
export function currentSlug(moves: RepoMoves | undefined, slug: string): string {
  const start = slug.toLowerCase();
  return linksFrom(moves, start).at(-1)?.[1] ?? start;
}

/**
 * The queue with the repository `from` recorded as moved to `to`. The old name is kept lower-cased. A name that equals its target, ignoring case, records nothing, and neither does a move already on record. A move that would make a cycle takes
 * the link that closes it out of the record: the repository moved back, so the older answer is the one that is wrong. The same queue when nothing changes. PURE.
 *
 * @param queue the queue holding the record
 * @param from the repository's old `owner/name`
 * @param to the `owner/name` GitHub gives it now
 */
export function recordMove(queue: Queue, from: string, to: string): Queue {
  const old = from.toLowerCase();
  if (old === to.toLowerCase() || queue.repoMoves?.[old] === to) return queue;
  const closing = linksFrom(queue.repoMoves, to.toLowerCase()).find(([, target]) => target === old)?.[0];
  const kept = Object.entries(queue.repoMoves ?? {}).filter(([source]) => source !== closing);
  return { ...queue, repoMoves: { ...Object.fromEntries(kept), [old]: to } };
}

/**
 * The queue without the move recorded for `from`: a repository exists at that name again (a new one made after the transfer), so the old name no longer stands for the moved one. The last move forgotten leaves no `repoMoves`. The same queue when none was recorded. PURE.
 *
 * @param queue the queue holding the record
 * @param from the `owner/name`, in any case
 */
export function forgetMove(queue: Queue, from: string): Queue {
  const old = from.toLowerCase();
  if (queue.repoMoves === undefined || !Object.hasOwn(queue.repoMoves, old)) return queue;
  const rest = withoutKeys(queue.repoMoves, old);
  return Object.keys(rest).length === 0 ? withoutKeys(queue, "repoMoves") : { ...queue, repoMoves: rest };
}

/**
 * The moves followed from `at`, in order: each link's target is the next link's source. The walk ends where the record does, or at a name it has met. PURE.
 *
 * @param moves the record of moves, or undefined for none
 * @param at the lower-cased `owner/name` to start from
 * @param seen the names the walk has met
 */
function linksFrom(moves: RepoMoves | undefined, at: string, seen: ReadonlySet<string> = new Set()): readonly Link[] {
  if (moves === undefined || !Object.hasOwn(moves, at) || seen.has(at)) return [];
  const target = moves[at].toLowerCase();
  return [[at, target], ...linksFrom(moves, target, new Set([...seen, at]))];
}
