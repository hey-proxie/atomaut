// @ts-check
/**
 * The pull requests a person handed the board to see through review (`follow_pr`), kept in `followed-pulls.json` in the board's state directory, so that a restart loses none. Each holds what the last look read of it, which is
 * what `follow_pr` lists and what `needs_attention`'s items are made from.
 *
 * Each change reads the file, changes one entry and writes it back in one synchronous step, beside the old file and renamed over it, so a look that ends after a person's stop never puts the entry back ({@link keepLook}).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { isUnreadable } from "../../lib/unreadable.ts";
import { isSamePull } from "../board-view/pull-url.ts";
import type { QueueWatch } from "./queue-removal.types.ts";
import type { FollowedLook, FollowedPull } from "./store.types.ts";

/** The file's name in the board's state directory. */
export const FOLLOWED_FILE = "followed-pulls.json";

/** Why a removal names no failed job: they could not be read. */
export const JOBS_UNREAD = "the failed jobs of the removal's run could not be read";

/** The `value` of `key`, read: failed jobs that could not be read are `null` in the file, as the release before this one reads it, and a failed read by name in memory. */
const asRead = (key: string, value: unknown): unknown => (key === "failed" && value === null ? { unreadable: JOBS_UNREAD } : value);

const asWritten = (key: string, value: unknown): unknown => (key === "failed" && isUnreadable(value) ? null : value);

/**
 * Whether the pull request at `url` is followed in `stateDirectory`.
 * @param stateDirectory the board's state directory
 * @param url the pull request's address
 */
export const isFollowedPull = (stateDirectory: string, url: string): boolean => loadFollowed(stateDirectory).some((pull) => isSamePull(pull.url, url));

/**
 * The followed pull requests in `stateDirectory`, oldest first; none when there is no file. A file that cannot be read THROWS: read as empty, the next write would drop what a person handed over.
 * @param stateDirectory the board's state directory
 */
export function loadFollowed(stateDirectory: string): readonly FollowedPull[] {
  const path = join(stateDirectory, FOLLOWED_FILE);
  if (!existsSync(path)) return [];
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"), asRead);
  if (!Array.isArray(parsed) || !parsed.every(isFollowed)) throw new Error(`${path} is not a record of the followed pull requests`);
  return parsed;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isLook = (value: unknown): boolean => value === null || (isObject(value) && typeof value.head === "string" && typeof value.state === "string");
const isFollowed = (value: unknown): value is FollowedPull => isObject(value) && typeof value.url === "string" && typeof value.since === "number" && isLook(value.look);

/**
 * Follow the pull request `pull`, and say whether it was not followed before: one that is keeps what is recorded of it.
 * @param stateDirectory the board's state directory
 * @param pull its address, and the time (ms)
 */
export function addFollowed(stateDirectory: string, pull: Pick<FollowedPull, "url" | "since">): boolean {
  if (isFollowedPull(stateDirectory, pull.url)) return false;
  save(stateDirectory, [...loadFollowed(stateDirectory), { ...pull, look: null }]);
  return true;
}

/**
 * Follow the pull request at `url` no more, and say whether it was followed.
 * @param stateDirectory the board's state directory
 * @param url the pull request's address
 */
export function dropFollowed(stateDirectory: string, url: string): boolean {
  const pulls = loadFollowed(stateDirectory);
  const kept = pulls.filter((pull) => !isSamePull(pull.url, url));
  if (kept.length === pulls.length) return false;
  save(stateDirectory, kept);
  return true;
}

/**
 * Keep `look` as the last look at the pull request at `url`, unless a person ended the following while it was made.
 * @param stateDirectory the board's state directory
 * @param url the pull request's address
 * @param look what the look found
 */
export function keepLook(stateDirectory: string, url: string, look: FollowedLook): void {
  save(stateDirectory, loadFollowed(stateDirectory).map((pull) => (isSamePull(pull.url, url) ? { ...pull, look } : pull)));
}

/**
 * Keep `queue` in the look at the pull request at `url` before the look ends, so that an ask of the arm bot is on record when it is made.
 * @param stateDirectory the board's state directory
 * @param url the pull request's address
 * @param queue the merge queue's record
 */
export function keepQueue(stateDirectory: string, url: string, queue: QueueWatch): void {
  const none: FollowedLook = { head: queue.head, state: "", problem: null, asked: null, refused: null };
  save(stateDirectory, loadFollowed(stateDirectory).map((pull) => (isSamePull(pull.url, url) ? { ...pull, look: { ...(pull.look ?? none), queue } } : pull)));
}

/**
 * Write `pulls` as the file in `stateDirectory`.
 * @param stateDirectory the board's state directory
 * @param pulls the followed pull requests
 */
function save(stateDirectory: string, pulls: readonly FollowedPull[]): void {
  const path = join(stateDirectory, FOLLOWED_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.next`, `${JSON.stringify(pulls, asWritten, 2)}\n`);
  renameSync(`${path}.next`, path);
}
