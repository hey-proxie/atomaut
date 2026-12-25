import { SWEEP_MS } from "../calls/call-counter.ts";
import type { AsyncGh } from "../gh.ts";
import { MERGE_BOT_FILE, MERGE_BOT_GATE, readHeadHoldsMergeBotAsync } from "../merge-flow/merge-flow.ts";
import { laterPageArgs, laterPageQuery, readRestOfRollup } from "./rollup-pages.ts";

/** How long a repository's snapshot is kept, in ms: one sweep. */
export const SNAPSHOT_TTL_MS = SWEEP_MS;

/**
 * How long a repository that could not be read is not asked again, in ms. An outage must not multiply the calls, so such a repository is never read pull request by pull request instead.
 */
export const FAILURE_TTL_MS = 10_000;

/** How long a repository's snapshot that has run out is still served while the repository cannot be read, in ms: a hiccup of GitHub must not stop every reader of the board, and a repository that stays unreadable is null after this. */
export const STALE_TTL_MS = 3 * SNAPSHOT_TTL_MS;

/**
 * How long a pull request that is no longer open is remembered as read, in ms. A blocker that merged costs one read, not one a sweep.
 */
export const TERMINAL_TTL_MS = 10 * 60_000;

/**
 * How many pull requests one page of the open list holds, and the most pages read. THE PAGE IS SMALL ON PURPOSE: GitHub charges a GraphQL query by the most nodes it could return, and the threads of a pull request's review (`reviewThreads`, each with its comments) are most of it, so a page of 50
 * cost 29 of the hour's 5,000 points measured on 2026-10-28 (a repository with 8 open pull requests) and a page of 10 costs 6. A repository with more open pull requests than the pages hold is read in part, and says so (`complete`).
 */
const PAGE = 10;
export const MAX_PAGES = 20;

/** The most pull requests remembered as no longer open, and head readings of the merge bot kept. */
const REMEMBERED = 500;

/** How much of each list one read takes, newest last: only the newest of each counts, so a long history is not read. */
const LAST = 50;

/** How many of the pull request's newest removals from the merge queue, commits and force-pushes one read takes: the removals since the head last moved are the trailing run of them. */
const QUEUE_WINDOW = 20;

/** The most pages of changed files one read takes: a pull request beyond this many files is read in part, and says so. */
export const MAX_FILE_PAGES = 10;

const AUTHOR = "author { login __typename }";

/** How many of the pull request's newest events a person's hold is read from. The work gate's read takes the same (`rows/pulls/armed-state.ts`). */
export const HOLD_WINDOW = 100;

/** HEY-305: what a person's hold is read from, in a connection of its own: `queueOf` reads every node of the other one. */
const HOLD_EVENTS = `holdEvents: timelineItems(last: ${HOLD_WINDOW}, itemTypes: [CONVERT_TO_DRAFT_EVENT, READY_FOR_REVIEW_EVENT, ADDED_TO_MERGE_QUEUE_EVENT, REMOVED_FROM_MERGE_QUEUE_EVENT, PULL_REQUEST_COMMIT, HEAD_REF_FORCE_PUSHED_EVENT, PULL_REQUEST_REVIEW]) { nodes {
    __typename
    ... on ConvertToDraftEvent { createdAt actor { login } }
    ... on ReadyForReviewEvent { createdAt actor { login } }
    ... on AddedToMergeQueueEvent { createdAt actor { login } }
    ... on RemovedFromMergeQueueEvent { createdAt reason actor { login } beforeCommit { oid } }
    ... on HeadRefForcePushedEvent { createdAt }
    ... on PullRequestReview { state commit { oid } }
  } }`;

/** What is asked of each check of a head's rollup, on its first page and on every later one. */
const CHECK_FIELDS = `
    __typename
    ... on CheckRun { name status conclusion startedAt completedAt detailsUrl }
    ... on StatusContext { context state createdAt targetUrl }
  `;

/** The page of a head's checks after a cursor, asked by commit (`pulls/rollup-pages.ts`). */
const CHECKS_QUERY = laterPageQuery(CHECK_FIELDS);

/** What is asked of each pull request. THE SHAPE `pulls/pull-feedback.ts` has always read, with the pull request's own fields (`number`, `url`, `title`, `headRefName`, `isDraft`, `isCrossRepository`, `author`) and the replies' text beside it. */
const PULL_SELECTION = `
  number url state title body isDraft isCrossRepository headRefName headRefOid baseRefName updatedAt lastEditedAt
  ${AUTHOR}
  reviewDecision mergeable mergeStateStatus
  mergeQueueEntry { state position }
  autoMergeRequest { enabledAt }
  labels(first: 50) { pageInfo { hasNextPage } nodes { name } }
  timelineItems(last: ${QUEUE_WINDOW}, itemTypes: [REMOVED_FROM_MERGE_QUEUE_EVENT, PULL_REQUEST_COMMIT, HEAD_REF_FORCE_PUSHED_EVENT]) { nodes {
    __typename
    ... on RemovedFromMergeQueueEvent { createdAt reason actor { login } beforeCommit { oid } }
    ... on HeadRefForcePushedEvent { createdAt afterCommit { oid } }
  } }
  ${HOLD_EVENTS}
  files(first: 100) { pageInfo { hasNextPage endCursor } nodes { path } }
  reviews(last: ${LAST}) { nodes { state submittedAt body url ${AUTHOR} commit { oid } } }
  comments(last: ${LAST}) { nodes { createdAt lastEditedAt body url ${AUTHOR} } }
  reviewThreads(last: ${LAST}) { nodes { isResolved comments(last: 20) { nodes { createdAt body url path line ${AUTHOR} } } } }
  baseRef { rules(first: 50) { nodes { type parameters { ... on RequiredStatusChecksParameters { requiredStatusChecks { context } } } } } branchProtectionRule { requiredStatusChecks { context } } }
  commits(last: 1) { nodes { commit { oid committedDate statusCheckRollup { contexts(first: 100) { pageInfo { hasNextPage endCursor } nodes {${CHECK_FIELDS}} } } } } }`;

/** What is asked of the repository itself: whether it is private, and whether its default branch holds the merge bot (`merge-flow/merge-flow.ts`). */
const REPOSITORY_SELECTION = `isPrivate ${MERGE_BOT_FILE}`;

const LIST_QUERY = `query($owner: String!, $repo: String!, $after: String) { repository(owner: $owner, name: $repo) { ${REPOSITORY_SELECTION}
  pullRequests(states: OPEN, first: ${PAGE}, after: $after, orderBy: {field: CREATED_AT, direction: ASC}) { pageInfo { hasNextPage endCursor } nodes {${PULL_SELECTION}
  } }
} }`;

const ONE_QUERY = `query($owner: String!, $repo: String!, $number: Int!) { repository(owner: $owner, name: $repo) { ${REPOSITORY_SELECTION}
  pullRequest(number: $number) {${PULL_SELECTION}
  }
} }`;

/** The page of changed files after `cursor`, read the same way as the first page of a pull request. */
const FILES_QUERY = `query($owner: String!, $repo: String!, $number: Int!, $cursor: String!) { repository(owner: $owner, name: $repo) { pullRequest(number: $number) {
  files(first: 100, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { path } }
} } }`;

/** One pull request as GitHub's query answers it (`PULL_SELECTION`), with every page of its check list in its rollup, `isRequired` set on each check from the names its base requires, and `rollupCut` saying why when the list could not be read whole. */
export type PullNode = Record<string, any>;

/** Whether a repository is private and holds the merge bot on its default branch: what decides if its flow is the merge bot (`runsMergeBot`). */
export type RepoFlow = Readonly<{ private: boolean; mergeBot: boolean }>;

/** A pull request and the flow of its repository. */
export type PullRead = Readonly<{ node: PullNode; flow: RepoFlow }>;

/** A repository's open pull requests as they were read at `at` (ms). `complete` is false when more were open than the pages read held: the list is then no list of them all. */
export type RepoSnapshot = Readonly<{ repository: string; at: number; complete: boolean; flow: RepoFlow; pulls: ReadonlyMap<number, PullNode> }>;

export type PullSnapshots = Readonly<{
  /** The open pull requests of `repository` (`owner/name`), or null for "could not ask". */
  snapshot(repository: string): Promise<RepoSnapshot | null>;
  /**
   * Pull request `number` of `repository` from the snapshot, else read by number once; null for "could not ask" and for a pull request that is none. A pull request not in the snapshot is read by number, once. The plugin reads a pull request by number only here, apart from the modules `no-per-pull-reads.test.ts` names with their reasons.
   */
  pull(repository: string, number: number): Promise<PullRead | null>;
  /** Drops the snapshot of `repository`: the next read of it is a fresh one. Call it after a write to the repository. */
  invalidate(repository: string): void;
  /**
   * Whether the head `head` of pull request `number` holds the merge bot (`merge-flow/merge-flow.ts`): read once per head.
   * @param repository the repository, as `owner/name`
   * @param number the pull request's number
   * @param head the head commit's SHA
   */
  headHoldsMergeBot(repository: string, number: number, head: string): Promise<boolean>;
  /**
   * The page of changed files of pull request `number` after `cursor`, as GitHub answers it. REJECTS when it cannot be read.
   * @param repository the repository, as `owner/name`
   * @param number the pull request's number
   * @param cursor the cursor of the page before this one
   */
  moreFiles(repository: string, number: number, cursor: string): Promise<unknown>;
}>;

/** `ttlMs` is how long a repository's snapshot is kept (`SNAPSHOT_TTL_MS` when absent; the live check of the stacked retarget keeps none, because it reads what it just changed). */
export type PullSnapshotDeps = Readonly<{ gh: AsyncGh; now?: () => number; ttlMs?: number }>;

const holds = (file: unknown): boolean => file !== null && typeof file === "object";

/** What {@link flowGateOf} is asked besides the repository's reader and name: the pull request and the repository's flow. */
type FlowGateAsk = { node: PullNode; flow: RepoFlow };

/**
 * The checks the pull request waits on where GitHub names none: `gate` in a repository whose flow is the merge bot, the default branch holding it or, for the pull request that adds it, the head (asked of `snapshots` once per head);
 * else none. The head is asked only where the answer can matter: a private repository without the bot on its default branch.
 * @param snapshots the reader of whether a head holds the merge bot
 * @param repository the repository, as `owner/name`
 * @param options the pull request and the repository's flow, each named below
 * @param options.node the pull request, as GitHub answered it
 * @param options.flow the repository's flow, as it was read
 */
export async function flowGateOf(snapshots: Pick<PullSnapshots, "headHoldsMergeBot">, repository: string, { node, flow }: FlowGateAsk): Promise<string[]> {
  if (!flow.private) return [];
  return flow.mergeBot || await snapshots.headHoldsMergeBot(repository, node.number, String(node.headRefOid ?? "")) ? [MERGE_BOT_GATE] : [];
}

const isPullNode = (node: unknown): node is PullNode => node !== null && typeof node === "object" && Number.isInteger((node as PullNode).number) && typeof (node as PullNode).state === "string";

/**
 * The snapshots of a plugin's repositories, read through `gh`. A read in flight is shared: callers that ask for a repository while it is being read wait for that one read, and a write that drops a repository while its read is in
 * flight keeps that read from being kept, so what is kept was always read after the last write. The answer is kept for one sweep, and every reader of the plugin reads it here, so none spawns a `gh` for a pull request of its own.
 * @param options the `gh` to read through, the clock, and how long a snapshot is kept
 * @param options.gh the asynchronous executor each `gh` call goes through
 * @param options.now the clock, in ms
 * @param options.ttlMs how long a repository's snapshot is kept, in ms
 */
export function createPullSnapshots({ gh, now = Date.now, ttlMs = SNAPSHOT_TTL_MS }: PullSnapshotDeps): PullSnapshots {
  const state = snapshotStateOf({ gh, now, ttlMs });
  return {
    snapshot: async (repository) => (await entryOf(state, repository))?.snapshot ?? null,
    pull: (repository, number) => pullFromSnapshot(state, repository, number),
    invalidate: (repository) => invalidateSnapshot(state, repository),
    headHoldsMergeBot: headBotReader(gh, now),
    moreFiles: state.reads.files,
  };
}

type Entry = { snapshot: RepoSnapshot; opened: Map<number, PullNode>; expires: number };

type SnapshotState = {
  reads: Reads;
  now: () => number;
  ttlMs: number;
  entries: Map<string, Entry>;
  loading: Map<string, Promise<Entry | null>>;
  oneLoading: Map<string, Promise<PullRead | null>>;
  dropped: Map<string, number>;
  failedUntil: Map<string, number>;
  notOpen: Map<string, { read: PullRead; until: number }>;
};

function snapshotStateOf({ gh, now, ttlMs }: { gh: AsyncGh; now: () => number; ttlMs: number }): SnapshotState {
  return {
    reads: readsOf(gh, now), now, ttlMs,
    entries: new Map(), loading: new Map(), oneLoading: new Map(),
    dropped: new Map(), failedUntil: new Map(), notOpen: new Map(),
  };
}

async function entryOf(state: SnapshotState, repository: string): Promise<Entry | null> {
  const kept = state.entries.get(repository);
  if (kept !== undefined && state.now() < kept.expires) return kept;
  const until = state.failedUntil.get(repository);
  if (until !== undefined && state.now() < until) return staleOf(state, repository, kept);
  state.failedUntil.delete(repository);
  return once(state.loading, repository, () => load(state, repository, kept));
}

function staleOf(state: SnapshotState, repository: string, kept: Entry | undefined): Entry | null {
  if (kept !== undefined && state.now() < kept.snapshot.at + STALE_TTL_MS) return kept;
  state.entries.delete(repository);
  return null;
}

async function load(state: SnapshotState, repository: string, kept: Entry | undefined): Promise<Entry | null> {
  const generation = state.dropped.get(repository) ?? 0;
  const snapshot = await state.reads.repository(repository);
  const written = (state.dropped.get(repository) ?? 0) !== generation;
  if (snapshot === null) {
    if (!written) state.failedUntil.set(repository, state.now() + FAILURE_TTL_MS);
    return staleOf(state, repository, written ? undefined : kept);
  }
  const entry = { snapshot, opened: new Map<number, PullNode>(), expires: snapshot.at + state.ttlMs };
  if (!written) state.entries.set(repository, entry);
  return entry;
}

async function pullFromSnapshot(state: SnapshotState, repository: string, number: number): Promise<PullRead | null> {
  const entry = await entryOf(state, repository);
  if (entry === null) return null;
  const listed = entry.snapshot.pulls.get(number) ?? entry.opened.get(number);
  if (listed !== undefined) return { node: listed, flow: entry.snapshot.flow };
  return await readUnlisted(state, { repository, number, entry });
}

async function readUnlisted(state: SnapshotState, { repository, number, entry }: { repository: string; number: number; entry: Entry }): Promise<PullRead | null> {
  const key = `${repository}#${number}`;
  const remembered = state.notOpen.get(key);
  if (remembered !== undefined && state.now() < remembered.until) return remembered.read;
  const read = await oneOf(state, repository, number);
  if (read === null) return null;
  if (read.node.state === "OPEN") entry.opened.set(number, read.node);
  else remember(state.notOpen, key, { read, until: state.now() + TERMINAL_TTL_MS });
  return read;
}

function oneOf(state: SnapshotState, repository: string, number: number): Promise<PullRead | null> {
  return once(state.oneLoading, `${repository}#${number}`, () => state.reads.one(repository, number));
}

function invalidateSnapshot(state: SnapshotState, repository: string): void {
  state.entries.delete(repository);
  state.failedUntil.delete(repository);
  state.loading.delete(repository);
  state.dropped.set(repository, (state.dropped.get(repository) ?? 0) + 1);
}

/**
 * A map that forgets its oldest entry for a new one past `REMEMBERED`.
 * @param map the map to add to
 * @param key the key of the new entry
 * @param value the value of the new entry
 */
function remember<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > REMEMBERED) map.delete(map.keys().next().value as string);
}

/**
 * Whether a head holds the merge bot, read once for a head that does (it always does) and again after a sweep for one that does not (that may be a reading that failed).
 * @param gh the asynchronous executor each `gh` call goes through
 * @param now the clock, in ms
 */
function headBotReader(gh: AsyncGh, now: () => number): PullSnapshots["headHoldsMergeBot"] {
  const heads = new Map<string, { holds: boolean; until: number }>();
  return async (repository, number, head) => {
    const key = `${repository}#${number}@${head}`;
    const kept = heads.get(key);
    if (kept !== undefined && now() < kept.until) return kept.holds;
    const holdsBot = await readHeadHoldsMergeBotAsync(repository, number, gh);
    remember(heads, key, { holds: holdsBot, until: holdsBot ? Number.POSITIVE_INFINITY : now() + SNAPSHOT_TTL_MS });
    return holdsBot;
  };
}

/**
 * `load`, started once for `key` however many callers ask while it runs: they all get its answer. The entry is let go when it settles, unless a newer one took its place.
 * @param running the reads in flight, by key
 * @param key the key the read is shared under
 * @param load starts the read
 */
function once<T>(running: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  const held = running.get(key);
  if (held !== undefined) return held;
  const reading: Promise<T> = load().finally(() => { if (running.get(key) === reading) running.delete(key); });
  running.set(key, reading);
  return reading;
}

type Reads = Readonly<{ repository(repository: string): Promise<RepoSnapshot | null>; one(repository: string, number: number): Promise<PullRead | null>; files(repository: string, number: number, cursor: string): Promise<unknown> }>;

/**
 * What is read of GitHub, through `gh`: a repository's open pull requests, one pull request by its number, and a page of a pull request's changed files. Each answers null (the last rejects) for what GitHub does not say.
 * @param gh the asynchronous executor each `gh` call goes through
 * @param now the clock, in ms, that says when a snapshot was taken
 */
function readsOf(gh: AsyncGh, now: () => number): Reads {
  return {
    repository: (repository) => snapshotOfRepository({ gh, repository, now }),
    one: (repository, number) => readOnePull({ gh, repository, number }),
    files: (repository, number, cursor) => readMoreFiles({ gh, repository, number, cursor }),
  };
}

async function snapshotOfRepository({ gh, repository, now }: { gh: AsyncGh; repository: string; now: () => number }): Promise<RepoSnapshot | null> {
  const parsed = repositoryOf(repository);
  if (parsed === null) return null;
  return snapshotOrNull(repository, (after) => readOpenPage(gh, parsed, after), now);
}

async function readOpenPage(gh: AsyncGh, parsed: { owner: string; name: string }, after: string | null): Promise<OpenPage> {
  const answer = JSON.parse(await gh(["api", "graphql", "-f", `query=${LIST_QUERY}`, "-f", `owner=${parsed.owner}`, "-f", `repo=${parsed.name}`, ...(after === null ? [] : ["-f", `after=${after}`])]));
  const repository = answer?.data?.repository;
  const list = repository?.pullRequests;
  if (typeof repository?.isPrivate !== "boolean" || !Array.isArray(list?.nodes)) throw new Error("the open pull requests were not in the answer");
  if (!list.nodes.every(isPullNode)) throw new Error("a pull request of the open list could not be read");
  const next = nextCursorOf(list.pageInfo);
  return { flow: { private: repository.isPrivate, mergeBot: holds(repository.bot) }, nodes: await Promise.all(list.nodes.map((node: PullNode) => wholeNode(gh, parsed, node))), next };
}

async function readOnePull({ gh, repository, number }: { gh: AsyncGh; repository: string; number: number }): Promise<PullRead | null> {
  const parsed = repositoryOf(repository);
  if (parsed === null) return null;
  return pullReadOrNull(gh, parsed, number);
}

async function readMoreFiles({ gh, repository, number, cursor }: { gh: AsyncGh; repository: string; number: number; cursor: string }): Promise<unknown> {
  const parsed = repositoryOf(repository);
  if (parsed === null) throw new Error(`${repository} is not owner/name`);
  const answer = JSON.parse(await gh(["api", "graphql", "-f", `query=${FILES_QUERY}`, "-f", `owner=${parsed.owner}`, "-f", `repo=${parsed.name}`, "-F", `number=${number}`, "-f", `cursor=${cursor}`]));
  return answer?.data?.repository?.pullRequest?.files;
}

/**
 * One page of a repository's open list: the flow the repository has, its pull requests, and the cursor of the page after it (null for the last). A page that cannot be read whole is no page: a node dropped or a missing cursor would make the list look complete while pull requests are missing from it.
 */
type OpenPage = { flow: RepoFlow; nodes: PullNode[]; next: string | null };

/** The snapshot of `repository` that `readPage` reads page by page, or null when GitHub will not answer, and the next sweep asks again. `now` says when the snapshot was taken. */
async function snapshotOrNull(repository: string, readPage: (after: string | null) => Promise<OpenPage>, now: () => number): Promise<RepoSnapshot | null> {
  try {
    return await snapshotOf(repository, readPage, now);
  } catch (error) {
    void error;
    return null;
  }
}

/** The snapshot of `repository` that `readPage` reads, up to {@link MAX_PAGES} pages, taken at `now`. THROWS when a page cannot be read. */
async function snapshotOf(repository: string, readPage: (after: string | null) => Promise<OpenPage>, now: () => number): Promise<RepoSnapshot | null> {
  const pulls = new Map<number, PullNode>();
  let last: OpenPage | null = null;
  for (let page = 0; page < MAX_PAGES && last?.next !== null; page++) {
    last = await readPage(last === null ? null : last.next);
    for (const node of last.nodes) pulls.set(node.number, node);
  }
  return last === null ? null : { repository, at: now(), complete: last.next === null, flow: last.flow, pulls };
}

/** The read of pull request `number` of the repository `parsed` through `gh`, or null when GitHub gives no reading. */
async function pullReadOrNull(gh: AsyncGh, parsed: { owner: string; name: string }, number: number): Promise<PullRead | null> {
  try {
    return await readPullNode(gh, parsed, number);
  } catch (error) {
    void error;
    return null;
  }
}

/** The pull request `number` of the repository `parsed` as `gh` reads it, or null for an answer that is not a whole pull request. THROWS for an answer that does not parse. */
async function readPullNode(gh: AsyncGh, parsed: { owner: string; name: string }, number: number): Promise<PullRead | null> {
  const answer = JSON.parse(await gh(["api", "graphql", "-f", `query=${ONE_QUERY}`, "-f", `owner=${parsed.owner}`, "-f", `repo=${parsed.name}`, "-F", `number=${number}`]));
  const repo = answer?.data?.repository;
  const node: unknown = repo?.pullRequest;
  if (!isPullNode(node) || typeof repo.isPrivate !== "boolean") return null;
  return { node: await wholeNode(gh, parsed, node), flow: { private: repo.isPrivate, mergeBot: holds(repo.bot) } };
}

/** `node`, read through `gh` from the repository `parsed`, with its whole check list and `isRequired` marked on it, so a required check of a later page is marked too. */
async function wholeNode(gh: AsyncGh, parsed: { owner: string; name: string }, node: PullNode): Promise<PullNode> {
  return markRequired(await withEveryCheck(gh, parsed, node));
}

/** `node` with the later pages of its head's check list read into it through `gh` from `parsed`. A list that cannot be completed keeps what was read, stays cut and says why in `rollupCut`; it never rejects, so one pull request never blanks its repository. */
async function withEveryCheck(gh: AsyncGh, parsed: { owner: string; name: string }, node: PullNode): Promise<PullNode> {
  const commit = node.commits?.nodes?.[0]?.commit;
  const rollup = commit?.statusCheckRollup;
  if (rollup?.contexts?.pageInfo?.hasNextPage !== true) return node;
  const { contexts, cut } = await readRestOfRollup(rollup.contexts, (cursor) => gh(laterPageArgs(CHECKS_QUERY, parsed, { oid: String(commit.oid), cursor })));
  return { ...node, rollupCut: cut, commits: { nodes: [{ commit: { ...commit, statusCheckRollup: { ...rollup, contexts } } }] } };
}

/** The cursor of the page after this one, or null when `pageInfo` says none follows. THROWS for a `pageInfo` that does not say, or says another page follows and names no cursor to read it by. */
function nextCursorOf(pageInfo: unknown): string | null {
  const { hasNextPage, endCursor } = (pageInfo ?? {}) as { hasNextPage?: unknown; endCursor?: unknown };
  if (typeof hasNextPage !== "boolean") throw new Error("the open list does not say whether another page follows");
  if (!hasNextPage) return null;
  if (typeof endCursor !== "string") throw new Error("the open list has another page and names no cursor for it");
  return endCursor;
}

/**
 * The owner and name of a repository written `owner/name`, or null for any other text.
 * @param repository the text to read, as `owner/name`
 */
function repositoryOf(repository: string): { owner: string; name: string } | null {
  const match = /^([^/\s"\\]+)\/([^/\s"\\]+)$/.exec(repository);
  return match === null ? null : { owner: match[1], name: match[2] };
}

/** Sets `isRequired` on each check of `node`'s rollup, true when the base requires the check's name, and answers `node`. It is the only change made to what GitHub answered. */
function markRequired(node: PullNode): PullNode {
  const required = requiredNamesOf(node.baseRef);
  for (const check of rollupOf(node).checks) if (check !== null && typeof check === "object") check.isRequired = required.has(String(check.name ?? check.context ?? ""));
  return node;
}

/**
 * The checks of the head commit's rollup as far as they were read (every page, unless one could not be), and whether more follow (the rollup is then not all seen). Absent contexts are an empty list.
 * @param node the pull request, as GitHub answered it
 */
export function rollupOf(node: PullNode): Readonly<{ checks: readonly Record<string, any>[]; cut: boolean }> {
  const contexts = node.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts;
  return { checks: Array.isArray(contexts?.nodes) ? contexts.nodes : [], cut: contexts?.pageInfo?.hasNextPage === true };
}

/**
 * The names of the checks the base branch requires: those of its rulesets (`REQUIRED_STATUS_CHECKS`) and of its branch protection. Each pull request's own base is read, so a stacked pull request is judged by its own.
 * @param baseRef the base branch as GitHub answered it, with its rules and branch protection
 */
export function requiredNamesOf(baseRef: any): Set<string> {
  const names = new Set<string>();
  for (const rule of baseRef?.rules?.nodes ?? []) {
    if (rule?.type !== "REQUIRED_STATUS_CHECKS") continue;
    for (const check of rule.parameters?.requiredStatusChecks ?? []) requireContext(names, check);
  }
  for (const check of baseRef?.branchProtectionRule?.requiredStatusChecks ?? []) requireContext(names, check);
  return names;
}

/**
 * Adds the check's context to the required names when the check carries one.
 *
 * @param names the required names gathered so far
 * @param check the check the query answered, or a rule's required-status-check entry
 */
function requireContext(names: Set<string>, check: any): void {
  if (typeof check?.context === "string") names.add(check.context);
}
