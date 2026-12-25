// @ts-check
/**
 * The pull requests a person handed the board to see through review (`follow_pr`), kept in `followed-pulls.json` in the board's state directory, so that a restart loses none. Each holds what the last look read of it, which is
 * what `follow_pr` lists and what `needs_attention`'s items are made from.
 *
 * Each change reads the file, changes one entry and writes it back in one synchronous step, beside the old file and renamed over it, so a look that ends after a person's stop never puts the entry back ({@link keepLook}).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isSamePull } from "../board-view/pull-url.ts";
import type { QueueWatch } from "./queue-removal.ts";

/** The file's name in the board's state directory. */
export const FOLLOWED_FILE = "followed-pulls.json";

/** What an item says of a followed pull request: its words, since when (ms) they have stood at this head, what to do when that is not what every other cause asks, and `isWaiting` when nothing waits on a person, so it is only watched (HEY-369). */
export type FollowedProblem = Readonly<{ words: string; since: number; act?: string; isWaiting?: true }>;

/**
 * What the last look found: the pull request's `head` and `state` in one line, the `problem` that waits on a person (null when none), the head a review was `asked` at (null before the first), and, for a start the reviewer refused, the
 * time (ms) before which it is not asked again (`retryAt`), with the `refusal`.
 * `askedBody` is the digest of the body a re-review of a blocked head was last asked for (HEY-363); a refused re-review keeps the digest it was asked for as `refused.body`.
 * `queue` is what the board keeps of the merge queue's removals (HEY-361); a record kept before it has none.
 */
export type FollowedLook = Readonly<{ head: string; state: string; problem: FollowedProblem | null; asked: string | null; askedBody?: string; refused: Readonly<{ head: string; words: string; retryAt: number; body?: string }> | null; queue?: QueueWatch }>;

/** One followed pull request: its address, since when (ms), and its last look, null before the first. */
export type FollowedPull = Readonly<{ url: string; since: number; look: FollowedLook | null }>;

/**
 * Whether the pull request at `url` is followed in `stateDir`.
 * @param stateDir the board's state directory
 * @param url the pull request's address
 */
export const isFollowedPull = (stateDir: string, url: string): boolean => loadFollowed(stateDir).some((pull) => isSamePull(pull.url, url));

/**
 * The followed pull requests in `stateDir`, oldest first; none when there is no file. A file that cannot be read THROWS: read as empty, the next write would drop what a person handed over.
 * @param stateDir the board's state directory
 */
export function loadFollowed(stateDir: string): readonly FollowedPull[] {
  const path = join(stateDir, FOLLOWED_FILE);
  if (!existsSync(path)) return [];
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(parsed) || !parsed.every(isFollowed)) throw new Error(`${path} is not a record of the followed pull requests`);
  return parsed;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isLook = (value: unknown): boolean => value === null || (isObject(value) && typeof value.head === "string" && typeof value.state === "string");
const isFollowed = (value: unknown): value is FollowedPull => isObject(value) && typeof value.url === "string" && typeof value.since === "number" && isLook(value.look);

/**
 * Follow the pull request `pull`, and say whether it was not followed before: one that is keeps what is recorded of it.
 * @param stateDir the board's state directory
 * @param pull its address, and the time (ms)
 */
export function addFollowed(stateDir: string, pull: Pick<FollowedPull, "url" | "since">): boolean {
  if (isFollowedPull(stateDir, pull.url)) return false;
  save(stateDir, [...loadFollowed(stateDir), { ...pull, look: null }]);
  return true;
}

/**
 * Follow the pull request at `url` no more, and say whether it was followed.
 * @param stateDir the board's state directory
 * @param url the pull request's address
 */
export function dropFollowed(stateDir: string, url: string): boolean {
  const pulls = loadFollowed(stateDir);
  const kept = pulls.filter((pull) => !isSamePull(pull.url, url));
  if (kept.length === pulls.length) return false;
  save(stateDir, kept);
  return true;
}

/**
 * Keep `look` as the last look at the pull request at `url`, unless a person ended the following while it was made.
 * @param stateDir the board's state directory
 * @param url the pull request's address
 * @param look what the look found
 */
export function keepLook(stateDir: string, url: string, look: FollowedLook): void {
  save(stateDir, loadFollowed(stateDir).map((pull) => (isSamePull(pull.url, url) ? { ...pull, look } : pull)));
}

/**
 * Keep `queue` in the look at the pull request at `url` before the look ends, so that an ask of the arm bot is on record when it is made.
 * @param stateDir the board's state directory
 * @param url the pull request's address
 * @param queue the merge queue's record
 */
export function keepQueue(stateDir: string, url: string, queue: QueueWatch): void {
  const none: FollowedLook = { head: queue.head, state: "", problem: null, asked: null, refused: null };
  save(stateDir, loadFollowed(stateDir).map((pull) => (isSamePull(pull.url, url) ? { ...pull, look: { ...(pull.look ?? none), queue } } : pull)));
}

/**
 * Write `pulls` as the file in `stateDir`.
 * @param stateDir the board's state directory
 * @param pulls the followed pull requests
 */
function save(stateDir: string, pulls: readonly FollowedPull[]): void {
  const path = join(stateDir, FOLLOWED_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.next`, `${JSON.stringify(pulls, null, 2)}\n`);
  renameSync(`${path}.next`, path);
}
