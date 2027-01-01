import type { ForgottenPull, LoadedList, PlacedRead, PullNode, PullRead, PullSnapshotDependencies, PullSnapshots, RepositorySnapshot, SingleRead, SnapshotEntry, SnapshotState, SnapshotStateOptions, UnlistedPullRequest } from "./pull-snapshot.types.ts";
import { setInBoundedMap } from "./pull-snapshot/bounded-map.ts";
import { headBotReader } from "./pull-snapshot/head-bot.ts";
import { EVENT_FED_TTL_MS, EVENT_HEARD_MS, FAILURE_TTL_MS, LOW_ALLOWANCE_TTL_MS, SNAPSHOT_TTL_MS, STALE_TTL_MS, TERMINAL_TTL_MS } from "./pull-snapshot/lifetimes.ts";
import { LIST_QUERY } from "./pull-snapshot/queries.ts";
import { readsOf } from "./pull-snapshot/reads.ts";
import { sharedRead } from "./pull-snapshot/shared-read.ts";
import { spendOf } from "./pull-snapshot/spend.ts";

/**
 * The snapshot of each repository's open pull requests, read and kept: every reader of the plugin asks here. The list is the safety net: an event names one pull request, which is read alone for 1 point where a page of the list costs 6 (HEY-692). `pull-snapshot/` holds the queries, the reads of GitHub, the required checks and the merge bot's readings.
 */

/**
 * The snapshots of a plugin's repositories, read through `gh`. A read in flight is shared: callers that ask for a repository while it is being read wait for that one read, and a write that drops a repository while its read is in
 * flight keeps that read from being kept, so what is kept was always read after the last write. The answer is kept, and every reader of the plugin reads it here, so none spawns a `gh` for a pull request of its own.
 * @param options the `gh` to read through, the clock, and how long a snapshot is kept
 * @param options.gh the asynchronous executor each `gh` call goes through
 * @param options.now the clock, in ms
 * @param options.ttlMs how long a repository's snapshot is kept, in ms
 */
export function createPullSnapshots({ gh, now = Date.now, ttlMs }: PullSnapshotDependencies): PullSnapshots {
  const state = snapshotStateOf({ gh, now, ttlMs });
  return {
    snapshot: (repository) => snapshotOfEntry(state, repository),
    pull: (repository, number) => pullFromSnapshot(state, repository, number),
    invalidate: (repository) => invalidateSnapshot(state, repository),
    forget: (repository, number, options) => forgetPull(state, { repository, number, isFromEvent: options?.fromEvent === true }),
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
  if (entry === null) return null;
  const marked = marksOf(state, repository).map(([key]) => Number(key.slice(repository.length + 1)));
  await Promise.all(marked.map((number) => readMarked(state, { repository, number, entry })));
  return (state.entries.get(repository) ?? entry).snapshot;
}

function snapshotStateOf({ gh, now, ttlMs }: SnapshotStateOptions): SnapshotState {
  const spend = spendOf(now);
  return {
    reads: readsOf(metered(gh, spend), now), now, ttlMs, spend,
    entries: new Map(), loading: new Map(), oneLoading: new Map(),
    dropped: new Map(), failedUntil: new Map(), notOpen: new Map(), forgotten: new Map(), stale: new Map(), heard: new Map(),
  };
}

/** `gh`, with what each answer says it cost noted in `spend`. */
function metered(gh: SnapshotStateOptions["gh"], spend: SnapshotState["spend"]): SnapshotStateOptions["gh"] {
  return async (arguments_) => {
    const answer = await gh(arguments_);
    spend.note(answer, arguments_.includes(`query=${LIST_QUERY}`));
    return answer;
  };
}

/** The name pull request `number` of `repository` is held by. PURE. */
const pullKey = (repository: string, number: number): string => `${repository}#${number}`;

/** The pull requests of `repository` that are marked to be read alone, each with its mark in `state`. */
function marksOf(state: SnapshotState, repository: string): [string, number][] {
  return state.stale.entries().filter(([key]) => key.startsWith(`${repository}#`)).toArray();
}

async function entryOf(state: SnapshotState, repository: string): Promise<SnapshotEntry | null> {
  const kept = state.entries.get(repository);
  if (kept !== undefined && state.now() < kept.snapshot.at + listLifeOf(state, repository)) return kept;
  const until = state.failedUntil.get(repository);
  if (until !== undefined && state.now() < until) return staleOf(state, repository, kept);
  state.failedUntil.delete(repository);
  return sharedRead(state.loading, repository, () => load(state, repository, kept));
}

/** How long the list of `repository` is kept, in ms: as the caller asked in `state`, else by what is left to spend and whether its events arrive. */
function listLifeOf(state: SnapshotState, repository: string): number {
  if (state.ttlMs !== undefined) return state.ttlMs;
  if (state.spend.isTight()) return LOW_ALLOWANCE_TTL_MS;
  const heard = state.heard.get(repository);
  return heard !== undefined && state.now() < heard + EVENT_HEARD_MS ? EVENT_FED_TTL_MS : SNAPSHOT_TTL_MS;
}

function staleOf(state: SnapshotState, repository: string, kept: SnapshotEntry | undefined): SnapshotEntry | null {
  if (kept !== undefined && state.now() < kept.snapshot.at + listLifeOf(state, repository) + STALE_TTL_MS - SNAPSHOT_TTL_MS) return kept;
  state.entries.delete(repository);
  return null;
}

async function load(state: SnapshotState, repository: string, kept: SnapshotEntry | undefined): Promise<SnapshotEntry | null> {
  const generation = state.dropped.get(repository) ?? 0;
  const covered = marksOf(state, repository);
  const snapshot = await state.reads.repository(repository);
  const isWritten = (state.dropped.get(repository) ?? 0) !== generation;
  if (snapshot === null) {
    if (!isWritten) state.failedUntil.set(repository, state.now() + FAILURE_TTL_MS);
    return staleOf(state, repository, isWritten ? undefined : kept);
  }
  return keep(state, { snapshot, covered, isWritten });
}

/** Holds `snapshot` in `state`, unless `isWritten` says a write overtook its read, and drops the marks it `covered`. */
function keep(state: SnapshotState, { snapshot, covered, isWritten }: LoadedList): SnapshotEntry {
  const entry = { snapshot, opened: new Map<number, PullNode>() };
  if (!isWritten) state.entries.set(snapshot.repository, entry);
  for (const [key, mark] of covered) unmark(state, key, mark);
  return entry;
}

/** Drops the mark of `key` in `state`, unless it was marked again since `mark`. */
function unmark(state: SnapshotState, key: string, mark: number | undefined): void {
  if (state.stale.get(key) === mark) state.stale.delete(key);
}

async function pullFromSnapshot(state: SnapshotState, repository: string, number: number): Promise<PullRead | null> {
  const entry = await entryOf(state, repository);
  if (entry === null) return null;
  if (state.stale.has(pullKey(repository, number))) return await readMarked(state, { repository, number, entry });
  const listed = entry.snapshot.pulls.get(number) ?? entry.opened.get(number);
  if (listed !== undefined) return { node: listed, flow: entry.snapshot.flow };
  return await readUnlisted(state, { repository, number, entry });
}

async function readUnlisted(state: SnapshotState, { repository, number, entry }: UnlistedPullRequest): Promise<PullRead | null> {
  const key = pullKey(repository, number);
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

/**
 * Reads alone the pull request `number` of `repository` that an event or a caller marked as changed in `state`, and puts what it read in the place of what the list held (`entry`, or a newer list). A read that fails keeps the mark and is not made
 * again for a while. One overtaken by a newer mark is not kept, and while a list is being read the mark stays, since that list may be older than this read.
 */
async function readMarked(state: SnapshotState, { repository, number, entry }: UnlistedPullRequest): Promise<PullRead | null> {
  const key = pullKey(repository, number);
  if (state.now() < (state.failedUntil.get(key) ?? 0)) return null;
  const mark = state.stale.get(key);
  const read = await oneOf(state, repository, number);
  if (read === null) state.failedUntil.set(key, state.now() + FAILURE_TTL_MS);
  else if (state.stale.get(key) === mark) keepOne(state, { repository, number, read, entry, mark });
  return read;
}

function keepOne(state: SnapshotState, { repository, number, read, entry, mark }: SingleRead): void {
  const key = pullKey(repository, number);
  if (!state.loading.has(repository)) unmark(state, key, mark);
  place(state, state.entries.get(repository) ?? entry, { key, number, read });
}

function place(state: SnapshotState, entry: SnapshotEntry, { key, number, read }: PlacedRead): void {
  const pulls = new Map(entry.snapshot.pulls);
  entry.opened.delete(number);
  if (read.node.state === "OPEN") pulls.set(number, read.node);
  else {
    pulls.delete(number);
    setInBoundedMap(state.notOpen, key, { read, until: state.now() + TERMINAL_TTL_MS });
  }
  Object.assign(entry, { snapshot: { ...entry.snapshot, pulls } });
}

function oneOf(state: SnapshotState, repository: string, number: number): Promise<PullRead | null> {
  return sharedRead(state.oneLoading, pullKey(repository, number), () => state.reads.one(repository, number));
}

function invalidateSnapshot(state: SnapshotState, repository: string): void {
  state.entries.delete(repository);
  state.failedUntil.delete(repository);
  state.loading.delete(repository);
  state.dropped.set(repository, (state.dropped.get(repository) ?? 0) + 1);
}

/**
 * Forgets what `state` holds of pull request `number` of `repository`, so its next read asks GitHub for it alone (`isFromEvent`: an event named it): a body edited after the merge is read anew, and the repository's other pull requests stay as they are. One an event named is left
 * to the list while the spend is tight.
 */
function forgetPull(state: SnapshotState, { repository, number, isFromEvent }: ForgottenPull): void {
  if (isFromEvent && isLeftToList(state, repository)) return;
  const key = pullKey(repository, number);
  state.notOpen.delete(key);
  state.oneLoading.delete(key);
  state.failedUntil.delete(key);
  const count = (state.forgotten.get(key) ?? 0) + 1;
  setInBoundedMap(state.forgotten, key, count);
  setInBoundedMap(state.stale, key, count);
}

/** Notes in `state` that an event of `repository` arrived, and says whether the spend is so tight that what it names is left to the list. */
function isLeftToList(state: SnapshotState, repository: string): boolean {
  state.heard.set(repository, state.now());
  return state.spend.isTight();
}
