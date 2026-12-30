import type { PullNode, PullRead, PullSnapshotDependencies, PullSnapshots, RepositorySnapshot, SnapshotEntry, SnapshotState, SnapshotStateOptions, UnlistedPullRequest } from "./pull-snapshot.types.ts";
import { setInBoundedMap } from "./pull-snapshot/bounded-map.ts";
import { headBotReader } from "./pull-snapshot/head-bot.ts";
import { FAILURE_TTL_MS, SNAPSHOT_TTL_MS, STALE_TTL_MS, TERMINAL_TTL_MS } from "./pull-snapshot/lifetimes.ts";
import { readsOf } from "./pull-snapshot/reads.ts";
import { sharedRead } from "./pull-snapshot/shared-read.ts";

/**
 * The snapshot of each repository's open pull requests, read once a sweep and kept: every reader of the plugin asks here. `pull-snapshot/` holds the queries, the reads of GitHub, the required checks and the merge bot's readings.
 */

/**
 * The snapshots of a plugin's repositories, read through `gh`. A read in flight is shared: callers that ask for a repository while it is being read wait for that one read, and a write that drops a repository while its read is in
 * flight keeps that read from being kept, so what is kept was always read after the last write. The answer is kept for one sweep, and every reader of the plugin reads it here, so none spawns a `gh` for a pull request of its own.
 * @param options the `gh` to read through, the clock, and how long a snapshot is kept
 * @param options.gh the asynchronous executor each `gh` call goes through
 * @param options.now the clock, in ms
 * @param options.ttlMs how long a repository's snapshot is kept, in ms
 */
export function createPullSnapshots({ gh, now = Date.now, ttlMs = SNAPSHOT_TTL_MS }: PullSnapshotDependencies): PullSnapshots {
  const state = snapshotStateOf({ gh, now, ttlMs });
  return {
    snapshot: (repository) => snapshotOfEntry(state, repository),
    pull: (repository, number) => pullFromSnapshot(state, repository, number),
    invalidate: (repository) => invalidateSnapshot(state, repository),
    forget: (repository, number) => forgetPull(state, repository, number),
    headHoldsMergeBot: headBotReader(gh, now),
    moreFiles: state.reads.files,
  };
}

/**
 * The open pull requests of `repository` as the cache holds them, or null when it cannot be read.
 * @param state the cache of the snapshots
 * @param repository the repository, as `owner/name`
 */
async function snapshotOfEntry(state: SnapshotState, repository: string): Promise<RepositorySnapshot | null> {
  const entry = await entryOf(state, repository);
  return entry?.snapshot ?? null;
}

function snapshotStateOf({ gh, now, ttlMs }: SnapshotStateOptions): SnapshotState {
  return {
    reads: readsOf(gh, now), now, ttlMs,
    entries: new Map(), loading: new Map(), oneLoading: new Map(),
    dropped: new Map(), failedUntil: new Map(), notOpen: new Map(), forgotten: new Map(),
  };
}

async function entryOf(state: SnapshotState, repository: string): Promise<SnapshotEntry | null> {
  const kept = state.entries.get(repository);
  if (kept !== undefined && state.now() < kept.expires) return kept;
  const until = state.failedUntil.get(repository);
  if (until !== undefined && state.now() < until) return staleOf(state, repository, kept);
  state.failedUntil.delete(repository);
  return sharedRead(state.loading, repository, () => load(state, repository, kept));
}

function staleOf(state: SnapshotState, repository: string, kept: SnapshotEntry | undefined): SnapshotEntry | null {
  if (kept !== undefined && state.now() < kept.snapshot.at + STALE_TTL_MS) return kept;
  state.entries.delete(repository);
  return null;
}

async function load(state: SnapshotState, repository: string, kept: SnapshotEntry | undefined): Promise<SnapshotEntry | null> {
  const generation = state.dropped.get(repository) ?? 0;
  const snapshot = await state.reads.repository(repository);
  const isWritten = (state.dropped.get(repository) ?? 0) !== generation;
  if (snapshot === null) {
    if (!isWritten) state.failedUntil.set(repository, state.now() + FAILURE_TTL_MS);
    return staleOf(state, repository, isWritten ? undefined : kept);
  }
  const entry = { snapshot, opened: new Map<number, PullNode>(), expires: snapshot.at + state.ttlMs };
  if (!isWritten) state.entries.set(repository, entry);
  return entry;
}

async function pullFromSnapshot(state: SnapshotState, repository: string, number: number): Promise<PullRead | null> {
  const entry = await entryOf(state, repository);
  if (entry === null) return null;
  const listed = entry.snapshot.pulls.get(number) ?? entry.opened.get(number);
  if (listed !== undefined) return { node: listed, flow: entry.snapshot.flow };
  return await readUnlisted(state, { repository, number, entry });
}

async function readUnlisted(state: SnapshotState, { repository, number, entry }: UnlistedPullRequest): Promise<PullRead | null> {
  const key = `${repository}#${number}`;
  const remembered = state.notOpen.get(key);
  if (remembered !== undefined && state.now() < remembered.until) return remembered.read;
  const forgottenBefore = state.forgotten.get(key);
  const read = await oneOf(state, repository, number);
  const isOvertaken = state.forgotten.get(key) !== forgottenBefore;
  if (read === null || isOvertaken) return read;
  if (read.node.state === "OPEN") entry.opened.set(number, read.node);
  else setInBoundedMap(state.notOpen, key, { read, until: state.now() + TERMINAL_TTL_MS });
  return read;
}

function oneOf(state: SnapshotState, repository: string, number: number): Promise<PullRead | null> {
  return sharedRead(state.oneLoading, `${repository}#${number}`, () => state.reads.one(repository, number));
}

function invalidateSnapshot(state: SnapshotState, repository: string): void {
  state.entries.delete(repository);
  state.failedUntil.delete(repository);
  state.loading.delete(repository);
  state.dropped.set(repository, (state.dropped.get(repository) ?? 0) + 1);
}

/** Forgets what `state` holds of pull request `number` of `repository` once it is no longer open, which {@link invalidateSnapshot} keeps: a body edited after the merge is read anew, and the repository's other merged pull requests stay remembered. */
function forgetPull(state: SnapshotState, repository: string, number: number): void {
  const key = `${repository}#${number}`;
  state.notOpen.delete(key);
  state.oneLoading.delete(key);
  setInBoundedMap(state.forgotten, key, (state.forgotten.get(key) ?? 0) + 1);
}
