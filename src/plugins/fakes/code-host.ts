// @ts-check
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { attempt } from "../../lib/attempt.ts";
import { branchCiOf, type FakeBranchCi, type FakeWorkflowRuns, type FakeWorkflowStandings, workflowRunsOf, workflowStandingsOf } from "./code-host-ci.ts";
import { type FakeStackSettles, stackSettlesOf } from "./code-host-stack-settles.ts";
import { createFakeRows, emptyRowsWorld } from "./code-host-rows.ts";
import { pullRecordsOf } from "./code-host-pull-record.ts";
import { type FakeRepoPaths, repoPathsOf } from "./code-host-repo-path.ts";
import type { PullRecord } from "../contracts/code-host-pull-record.ts";
import type { EqualPatchApproval } from "../contracts/equal-patch.ts";
import { type PullListener, DEPENDENCY_PULL_AUTHOR, type ChangeRef, type CiRun, type ClosedCommit, type CodeHost, type CodeHostEvent, type CodeHostEventKind, type CodeHostRepositories, type CodeHostWrapper, type DefaultBranchRed, type HostRepository, type MergeFlow, type MergedFindings, type RepositoryOwner, type PullFeedback, type PullQueue, type QueueFailure, type Reply, type RetargetRequest, type ReviewClaimEntry, type ReviewState, type RunArtifact, type StackMergeFacts, type StackMergeRequest, type UpdateBranchResult, type VerdictDoor, type WrapperInputs } from "../contracts/code-host.ts";

/** A pull request as the fake holds it. */
export type FakePull = {
  repository: string; number: number; state: "open" | "merged" | "closed"; base: string; head: string; files: string[];
  /** When and how the pull request ended (contract 4.12): what `readPullMerge` answers beside its state. A pull request given none merged or closed at no time the fake knows, and has no merge commit. */
  ended?: { mergedAt?: string; mergeCommit?: string; closedAt?: string };
  /** What the pull request found, once it has merged (A11-167). */
  findings?: MergedFindings;
  /** What the pull request still holds that is not on its base (contract 1.20): its branch's name, its commits and the files they change. One that is given none holds nothing: everything it held is on its base. */
  closedWork?: { branch?: string; commits: readonly ClosedCommit[]; files: readonly string[]; filesComplete?: boolean } | null;
  /** More of the pull request as `readPullRecord` answers it (contract 4.4), laid over the record the fake builds from the rest; null for a pull request the fake cannot read in full. `closedWork: null` is one whose work `readOpenWork` cannot read. */
  record?: Partial<PullRecord> | null;
  /** A pull request a bot opened (contract 1.19): its title, its branch and who authored it. `openDependencyPulls` returns only those the dependency bot authored. */
  dependency?: { title: string; headRefName: string; author: string };
  /** What the merge queue did to the pull request (contract 1.21). A pull request given none is one the fake does not say anything of: `PullFeedback.queue` is then absent, which is not "no removals". */
  queue?: PullQueue;
  /**
   * The patch id of each commit's diff from the base, by commit (contract 4.3): two commits with one id are an equal patch. A pull request given none is one whose patches the fake cannot read, and `readEqualPatchApproval` answers null for it,
   * as it does for a commit the map does not name.
   */
  patchIds?: Readonly<Record<string, string>>;
  feedback: Partial<PullFeedback>; replies: readonly Reply[]; body?: string; /** More of the pull request as the gate reads it (`ReviewState.view`), such as its `reviews` with their bodies (A11-290). */ view?: Readonly<Record<string, any>>; reviews: ReviewState["reviews"]; settled: boolean; unrequiredRed?: ReviewState["unrequiredRed"]; trust: ReviewState["trust"]; merge: { armed: boolean; mergeable: boolean | null };
};

const HOST = "fake";

/** The fake's verdict door and its installer: files that post nothing, beside this one. */
const FAKE_DOOR: VerdictDoor = {
  source: fileURLToPath(new URL("./verdict-door/pr-review-verdict.sh", import.meta.url)),
  installer: fileURLToPath(new URL("./verdict-door/install-reviewer-bin.sh", import.meta.url)),
};

/**
 * The address of a pull request the fake holds.
 * @param repository the repository the pull request is in, as `owner/name`
 * @param number the pull request's number
 */
export const fakePullUrl = (repository: string, number: number): string => `https://github.com/${repository}/pull/${number}`;

type Pulls = Map<string, FakePull>;
type Subscriber = { filter: Readonly<{ kinds?: readonly CodeHostEventKind[]; ref?: ChangeRef }>; handler: (event: CodeHostEvent) => void };

/**
 * The pull request's state as the reviewer sees it, or null for a pull request the fake was never given.
 * @param pull the pull request the fake holds, if it holds it
 */
const reviewStateOf = (pull: FakePull | undefined): ReviewState | null => (pull === undefined ? null : { head: pull.head, trust: pull.trust, reviews: pull.reviews, settled: pull.settled,
  ...(pull.unrequiredRed === undefined ? {} : { unrequiredRed: pull.unrequiredRed }), view: { number: pull.number, ...(pull.body === undefined ? {} : { body: pull.body }), ...pull.view } });

/**
 * The seeded feedback without its review comment (contract 4.2): what a caller that names no review comments is answered, since a host says nothing of one it was not told how to find.
 * @param feedback the seeded feedback
 * @param feedback.commentReviewAtHead the review comment, which is left out
 * @param feedback.rest the feedback without the review comment
 */
const withoutCommentReview = ({ commentReviewAtHead: _named, ...rest }: Partial<PullFeedback>): Partial<PullFeedback> => rest;

/**
 * What the fake holds of checks and claims (contract 1.5), and what a test sets: the log behind a check's address (`logs`; an address with none is one the host cannot read), the runs `rerunFailedChecks`
 * was asked to rerun, why it refuses (`rerunRefusal`), the claim entries by `repository@head` (`claims`), the clock a claim is written at, why a claim cannot be read or written, and the claims written.
 */
export type FakeChecksAndClaims = {
  logs: Map<string, string>;
  reruns: string[][];
  /** The whole runs `rerunRuns` was asked to rerun (contract 1.28), as the addresses it was given. */
  runReruns: string[][];
  rerunRefusal: string | null;
  /** What `runsInProgress` answers (contract 4.1): whether a run of the cancelled runs' workflow has not completed at the head, or null for a read that failed. Quiet (false) until a test says otherwise. */
  runsInProgress: boolean | null;
  /** The questions `runsInProgress` was asked, as the addresses and the head it was given. */
  inProgressAsked: { detailsUrls: string[]; head: string }[];
  /** The runs `cancelRuns` was asked to cancel (contract 4.17), as the addresses it was given, and why it refuses (null: it takes them). A test says what the cancel then did to the checks. */
  cancels: string[][];
  cancelRefusal: string | null;
  /** The past durations `readUsualDurations` answers (contract 4.17), by the check's address; an address with none is one the host cannot ask about. */
  usualDurations: Map<string, readonly number[]>;
  claims: Map<string, ReviewClaimEntry[]>;
  now: () => number;
  claimReadRefusal: string | null;
  claimWriteRefusal: string | null;
  claimWrites: { repository: string; head: string; description: string; environment: Readonly<Record<string, string>> }[];
};

/**
 * What the fake does when asked to update a pull request's branch (contract 1.15), and what a test sets: the answer for each pull request (`answers`, by address; one it holds and was given none for is `updated`), and each update asked
 * for, in order (`asked`). A pull request the fake does not hold is refused, as a host refuses an address that is no pull request of its own.
 */
export type FakeBranchUpdates = { answers: Map<string, UpdateBranchResult>; asked: { url: string; expectedHead: string }[] };

/**
 * What the fake does when asked to close a pull request (contract 1.23), and what a test sets: why it refuses a pull request (`refusals`, by address), and each close, in order (`closed`). A close sets the pull request's state to closed, so it reads `CLOSED`; a pull request
 * that is closed already is not an error, and its comment is not posted again. A pull request the fake does not hold rejects, as a host does for an address that is no pull request of its own.
 */
export type FakeCloses = { refusals: Map<string, string>; closed: { url: string; comment: string }[] };

/**
 * What the fake does when asked to comment on a pull request (contract 1.26), and what a test sets: why it refuses a pull request (`refusals`, by address), and each comment posted, in order (`posted`). A pull request the fake does not hold throws, as a host
 * does for an address that is no pull request of its own.
 */
export type FakeComments = { refusals: Map<string, string>; posted: { url: string; comment: string }[] };

/**
 * What the fake holds of the stack merge (contract 1.16), and what a test sets: what a pull request is said to be in a stack (`facts`, by address; a pull request the fake holds and was given none for is not in a stack, based where it is, at its head, and `merged` once it has merged),
 * why the arm bot cannot be asked (`requestRefusal`), and each pull request the arm bot was asked for, in order (`requests`).
 */
export type FakeStackMerges = { facts: Map<string, Partial<StackMergeFacts>>; requestRefusal: string | null; requests: StackMergeRequest[] };

/**
 * What the fake holds of workflow runs (contract 1.17), and what a test sets: each run by `owner/name#runId`, and its artifacts of any name under the same key (contract 4.14). A run the fake was given none for cannot be asked about, and is null. `asked` lists each run it was asked about, in order.
 */
export type FakeCiRuns = { runs: Map<string, CiRun>; artifacts: Map<string, readonly (RunArtifact & { name: string })[]>; asked: string[] };

/**
 * What the fake holds of the merge queue's reads and the hold (contract 1.21), and what a test sets: the failing run behind a removal (`failures`, by `<url>@<groupCommit>`; one it was given none for cannot be found, and is null), why a hold is refused (`holdRefusal`),
 * which pull requests carry the hold label now (`held`), and each hold or lift asked for, in order (`holds`). A pull request the fake does not hold cannot be held: the call throws, as the contract says.
 */
export type FakeQueues = { failures: Map<string, QueueFailure>; holdRefusal: string | null; held: Set<string>; holds: { url: string; on: boolean }[] };

/**
 * The key a removal's failing run is seeded under.
 * @param url the pull request's address
 * @param groupCommit the commit of the merge group the removal named
 */
export const queueFailureKey = (url: string, groupCommit: string): string => `${url}@${groupCommit}`;

/**
 * Whether a merged pull request of the repository was the head of `base`: the base the run stacked on has landed.
 * @param pulls every pull request the fake holds, by address
 * @param pull the pull request whose base is asked about
 */
const baseMerged = (pulls: Pulls, pull: FakePull): boolean => [...pulls.values()].some((other) => other.repository === pull.repository && other.head === pull.base && other.state === "merged");

/** What the fake's wrapper says of a role: the text carries the roles that are Apps, so a role that moves changes the text, and a test sets what the wrapper refuses and what cannot mint. */
export type FakeWrapperState = { refusal: string | null; mintFailures: Record<string, string> };

/**
 * The fake's wrapper text for inputs: one line, naming the Apps the inputs declare.
 * @param inputs the wrapper's inputs
 */
const fakeWrapperText = (inputs: WrapperInputs): string => `#!/bin/sh\n# the fake code host's wrapper\nAPP_ROLES=${appRolesOf(inputs).join(" ")}\n`;

const appRolesOf = (inputs: WrapperInputs): string[] => Object.entries(inputs.identity).filter(([, identity]) => identity.mode === "github-apps").map(([role]) => role);

/**
 * What the fake holds of the repositories a person can pick (contract 1.14), and what a test sets: the owners (null: the host cannot be asked), the repositories of each owner by login (an owner with none seeded cannot be
 * asked about), why a clone of `fullName` fails, and the clones made, in order.
 */
export type FakeRepositories = {
  owners: readonly RepositoryOwner[] | null;
  byOwner: Map<string, readonly HostRepository[]>;
  cloneFailures: Map<string, string>;
  cloned: { fullName: string; path: string }[];
};

const GITHUB_REMOTE = /^(?:(?:git\+)?(?:https?|ssh|git):\/\/(?:[^@/]+@)?github\.com(?::\d+)?\/|(?:[^@/\s]+@)?github\.com:)([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/i;

/**
 * Whether an event is one the subscriber's filter names.
 * @param subscriber the subscriber whose filter is asked about
 * @param subscriber.filter the event kinds and the change the subscriber names
 * @param event the event asked about
 */
const wants = ({ filter }: Subscriber, event: CodeHostEvent): boolean => (filter.kinds?.includes(event.kind) ?? true) && (filter.ref === undefined || filter.ref.id === event.ref.id);

export function createFakeCodeHost(login: string | null = "fake-worker") {
  const rowsWorld = emptyRowsWorld();
  const pulls: Pulls = new Map();
  const repositories = new Set<string>();
  const defaultBranches = new Map<string, DefaultBranchRed>();
  const mergeFlows = new Map<string, MergeFlow>();
  const subscribers: Subscriber[] = [];
  const calls: string[] = [];
  const armed: string[] = [];
  const reviewRequests: { ref: ChangeRef; reviewer: string }[] = [];
  const retargets: { url: string; base: string }[] = [];
  const wrapperState: FakeWrapperState = { refusal: null, mintFailures: {} };
  const repositoriesWorld: FakeRepositories = { owners: login === null ? null : [{ login, kind: "account" }], byOwner: new Map(), cloneFailures: new Map(), cloned: [] };
  const checksAndClaims: FakeChecksAndClaims = { logs: new Map(), reruns: [], runReruns: [], rerunRefusal: null, runsInProgress: false, inProgressAsked: [], cancels: [], cancelRefusal: null, usualDurations: new Map(), claims: new Map(), now: Date.now, claimReadRefusal: null, claimWriteRefusal: null, claimWrites: [] };
  const branchUpdates: FakeBranchUpdates = { answers: new Map(), asked: [] };
  const closes: FakeCloses = { refusals: new Map(), closed: [] };
  const comments: FakeComments = { refusals: new Map(), posted: [] };
  const stackMerges: FakeStackMerges = { facts: new Map(), requestRefusal: null, requests: [] };
  const ciRuns: FakeCiRuns = { runs: new Map(), artifacts: new Map(), asked: [] };
  const branchCi: FakeBranchCi = { runs: new Map(), asked: [] };
  const workflowRuns: FakeWorkflowRuns = { runs: new Map(), asked: [] };
  const workflowStandings: FakeWorkflowStandings = { standings: new Map() };
  const stackSettles: FakeStackSettles = { settles: new Map(), asked: [], refusal: null };
  const queues: FakeQueues = { failures: new Map(), holdRefusal: null, held: new Set(), holds: [] };
  const repoPaths: FakeRepoPaths = { answers: new Map(), asked: [] };
  const names = new Map<string, string | null>();
  const listeners = new Map<string, PullListener>();
  const host: CodeHost = {
    listenToPull: (url, listener) => {
      listeners.set(url, listener);
      return () => void listeners.delete(url);
    },
    ...readsOf(pulls, repositories, defaultBranches, login, calls), ...repositoryNamesOf(names, calls), ...actionsOf(pulls, subscribers, { armed, reviewRequests }), ...checksAndClaimsOf(checksAndClaims, calls), ...branchUpdatesOf(branchUpdates, pulls, calls), ...closesOf(closes, pulls, calls), ...commentsOf(comments, pulls, calls, login), ...stackMergesOf(stackMerges, pulls, calls), ...equalPatchesOf(pulls, calls), ...ciRunsOf(ciRuns, calls), ...runArtifactsOf(ciRuns, calls), ...branchCiOf(branchCi, calls), ...workflowRunsOf(workflowRuns, calls), ...workflowStandingsOf(workflowStandings, (repository) => repositories.has(repository) || [...pulls.values()].some((pull) => pull.repository === repository), calls), ...stackSettlesOf(stackSettles, calls), ...closedWorkOf(pulls, calls), ...pullRecordsOf(pulls, calls), ...repoPathsOf(repoPaths, calls), ...queuesOf(queues, pulls, calls), ...mergeFlowsOf(mergeFlows, calls),
    sweepRetargets: sweepOf(pulls, retargets), wrapper: wrapperOf(wrapperState), verdictDoor: FAKE_DOOR, rows: createFakeRows(rowsWorld), repositories: repositoriesOf(repositoriesWorld, calls),
    repoViewArgs: (repo) => ["fake-repo-view", repo], repoCloneArgs: (remote, path) => ["fake-repo-clone", remote, path],
  };
  return Object.assign(host, {
    listeners,
    rowsWorld,
    checksAndClaims,
    branchUpdates,
    closes,
    comments,
    stackMerges,
    ciRuns,
    branchCi,
    workflowRuns,
    workflowStandings,
    stackSettles,
    queues,
    repoPaths,
    repositoriesWorld,
    refuseReruns(reason: string | null) {
      checksAndClaims.rerunRefusal = reason;
    },
    seedOwners(owners: readonly RepositoryOwner[] | null) {
      repositoriesWorld.owners = owners;
    },
    seedRepositories(login: string, fullNames: readonly string[]) {
      repositoriesWorld.byOwner.set(login, fullNames.map((fullName): HostRepository => ({ name: fullName.slice(fullName.indexOf("/") + 1), fullName })));
    },
    wrapperState,
    seedPull(repository: string, number: number, over: Partial<FakePull> = {}) {
      const url = fakePullUrl(repository, number);
      pulls.set(url, { repository, number, state: "open", base: "main", head: `head-${number}`, files: [], feedback: {}, replies: [], reviews: [], settled: true, trust: "inside", merge: { armed: false, mergeable: true }, ...over });
      return { url, ref: { host: HOST, id: url } };
    },
    pullAt: (url: string): FakePull | undefined => pulls.get(url),
    seedRepository(repository: string) {
      repositories.add(repository);
    },
    seedDefaultBranch(repository: string, failing: readonly string[], over: Partial<DefaultBranchRed> = {}) {
      defaultBranches.set(repository, { branch: "main", head: "main-head", failing, ...over });
    },
    seedRepositoryName(repository: string, current: string | null) {
      names.set(repository, current);
    },
    seedMergeFlow(repository: string, flow: MergeFlow) {
      mergeFlows.set(repository, flow);
    },
    emit(event: CodeHostEvent) {
      for (const subscriber of [...subscribers].filter((entry) => wants(entry, event))) subscriber.handler(event);
    },
    calls,
    armed,
    reviewRequests,
    retargets,
  });
}

/**
 * The group over what a test seeded. A clone makes the destination, so the folder it clones into holds a checkout the scan finds; it fails as the test says, and where the destination holds something already.
 * @param state what the test seeded for the repositories
 * @param calls where each read is recorded
 */
function repositoriesOf(state: FakeRepositories, calls: string[]): CodeHostRepositories {
  return {
    readOwners() {
      calls.push("readOwners");
      return state.owners;
    },
    readRepositories(owner) {
      calls.push(`readRepositories ${owner.login}`);
      return state.byOwner.get(owner.login) ?? null;
    },
    repositoryOfRemote(url) {
      const match = GITHUB_REMOTE.exec(url.trim());
      return match === null ? null : { name: match[2], fullName: `${match[1]}/${match[2]}` };
    },
    cloneCommand: (fullName, path) => `gh repo clone ${fullName} ${path}`,
    cloneRepository(fullName, path) {
      calls.push(`cloneRepository ${fullName} ${path}`);
      const failure = state.cloneFailures.get(fullName);
      if (failure !== undefined) return failure;
      if (holdsSomething(path)) return `destination path '${path}' already exists and is not an empty directory.`;
      mkdirSync(dirname(path), { recursive: true });
      makeCheckout(fullName, path);
      state.cloned.push({ fullName, path });
      return null;
    },
  };
}

/** Whether `path` is a directory with something in it. One that cannot be listed holds nothing: the clone makes it. */
function holdsSomething(path: string): boolean {
  const listed = attempt(() => readdirSync(path));
  return listed.ok && listed.value.length > 0;
}

/**
 * The fake's checkout: a directory whose `.git/config` names `fullName`'s GitHub address, which is all the scan of a folder reads.
 * @param fullName the repository's `owner/name`
 * @param path the folder the checkout is made in
 */
function makeCheckout(fullName: string, path: string): void {
  mkdirSync(join(path, ".git"), { recursive: true });
  writeFileSync(join(path, ".git", "config"), `[remote "origin"]\n\turl = https://github.com/${fullName}.git\n`);
}

/**
 * The fake's routing wrapper (contract 1.3): the file is `<binDir>/gh` holding {@link fakeWrapperText}, it is stale when the installed text is not that text, and what it refuses and which App cannot
 * mint are the test's to say (`state`). Core's tests of installing, comparing and re-writing the wrapper run on it, so none renders GitHub's.
 */
function wrapperOf(state: FakeWrapperState): CodeHostWrapper {
  return {
    file: (inputs) => ({ target: join(inputs.place.binDir, "gh"), mode: 0o755, expected: fakeWrapperText(inputs) }),
    appRoles: appRolesOf,
    refusal: () => state.refusal,
    divergence: (inputs, { target, installed }) => installed === null ? `there is no gh wrapper at ${target}` : installed === fakeWrapperText(inputs) ? null : `${target} is not the fake's wrapper`,
    identityStale: (inputs, installed) => installed !== fakeWrapperText(inputs),
    mintFailure: (inputs, role) => (appRolesOf(inputs).includes(role) ? state.mintFailures[role] ?? null : null),
  };
}

/**
 * The port's writes and its subscription.
 * @param pulls every pull request the fake holds, by address
 * @param subscribers the subscribers to events
 * @param record where the armed merges and review requests are recorded
 * @param record.armed the refs whose merge was armed
 * @param record.reviewRequests the review requests made
 */
function actionsOf(pulls: Pulls, subscribers: Subscriber[], record: { armed: string[]; reviewRequests: { ref: ChangeRef; reviewer: string }[] }): Pick<CodeHost, "requestReview" | "armMerge" | "subscribe"> {
  const pullOf = (ref: ChangeRef): FakePull => {
    const pull = pulls.get(ref.id);
    if (pull === undefined) throw new RangeError(`fake code host: no change ${ref.id}`);
    return pull;
  };
  return {
    requestReview(ref, reviewer) {
      pullOf(ref);
      record.reviewRequests.push({ ref, reviewer });
    },
    armMerge(ref) {
      pullOf(ref).merge.armed = true;
      record.armed.push(ref.id);
      return true;
    },
    subscribe(filter, handler) {
      const entry = { filter, handler };
      subscribers.push(entry);
      return () => {
        const at = subscribers.indexOf(entry);
        if (at !== -1) subscribers.splice(at, 1);
      };
    },
  };
}

/**
 * The stack retarget sweep: a stacked pull request whose base merged is moved to the default branch, and a pull request it cannot read keeps its note.
 * @param pulls every pull request the fake holds, by address
 * @param retargets where each retarget is recorded
 */
function sweepOf(pulls: Pulls, retargets: { url: string; base: string }[]): CodeHost["sweepRetargets"] {
  return async ({ urls, previous, stacked, defaults, log }: RetargetRequest) => {
    const notes: Record<string, string> = {};
    urls.forEach((url) => {
      const pull = pulls.get(url);
      if (pull === undefined) {
        if (previous[url] !== undefined) notes[url] = previous[url];
      } else if (pull.state === "open" && stacked.has(pull.base) && baseMerged(pulls, pull)) {
        pull.base = defaultBranchKept(defaults, pull.repository);
        noteRetarget({ url, base: pull.base }, { retargets, log });
      }
    });
    return notes;
  };
}

/** The default branch of `repository`, which `defaults` keeps from now on. */
function defaultBranchKept(defaults: RetargetRequest["defaults"], repository: string): string {
  const fallback = defaults.get(repository) ?? "main";
  defaults.set(repository, fallback);
  return fallback;
}

/** Notes the `retarget` in `retargets`, and tells `log` of it. */
function noteRetarget(retarget: { url: string; base: string }, { retargets, log }: Pick<RetargetRequest, "log"> & { retargets: { url: string; base: string }[] }): void {
  retargets.push(retarget);
  log(`retargeted ${retarget.url} to ${retarget.base}`);
}

/**
 * The merge queue's failure read and the hold over what a test seeded.
 * @param state what the test seeded for the queue
 * @param pulls every pull request the fake holds, by address
 * @param calls where each read is recorded
 */
function queuesOf(state: FakeQueues, pulls: Pulls, calls: string[]): Pick<CodeHost, "readQueueFailure" | "holdFromQueue"> {
  return {
    async readQueueFailure(url, groupCommit) {
      calls.push(`readQueueFailure ${url} ${groupCommit}`);
      return pulls.has(url) ? state.failures.get(queueFailureKey(url, groupCommit)) ?? null : null;
    },
    async holdFromQueue(url, on) {
      calls.push(`holdFromQueue ${url} ${on}`);
      if (!pulls.has(url)) throw new Error(`fake code host: no pull request ${url}`);
      if (state.holdRefusal !== null) throw new Error(state.holdRefusal);
      state.holds.push({ url, on });
      if (on) state.held.add(url);
      else state.held.delete(url);
      return state.held.has(url) === on;
    },
  };
}

/**
 * The read of a workflow run over what a test seeded.
 * @param state what the test seeded for the workflow runs
 * @param calls where each read is recorded
 */
function ciRunsOf(state: FakeCiRuns, calls: string[]): Pick<CodeHost, "readCiRun"> {
  return {
    async readCiRun(repository, runId) {
      const key = `${repository}#${runId}`;
      calls.push(`readCiRun ${key}`);
      state.asked.push(key);
      return state.runs.get(key) ?? null;
    },
  };
}

/**
 * The read of a run's artifacts over what a test seeded: null for a run that was not seeded.
 * @param state the runs and artifacts a test seeded
 * @param calls where each read is recorded
 * @returns the fake's artifact read
 */
function runArtifactsOf(state: FakeCiRuns, calls: string[]): Pick<CodeHost, "readRunArtifacts"> {
  return {
    async readRunArtifacts(repository, runId, name) {
      const key = `${repository}#${runId}`;
      calls.push(`readRunArtifacts ${key} ${name}`);
      const named = (state.artifacts.get(key) ?? []).filter((artifact) => artifact.name === name);
      return state.runs.has(key) ? named.map(({ createdAt, expired }) => ({ createdAt, expired })) : null;
    },
  };
}

/**
 * The read of an approval at an equal patch (contract 4.3) over what a test seeded.
 * @param pulls every pull request the fake holds, by address
 * @param calls where each read is recorded
 */
function equalPatchesOf(pulls: Pulls, calls: string[]): Pick<CodeHost, "readEqualPatchApproval"> {
  return {
    async readEqualPatchApproval(url, head, reviewer) {
      calls.push(`readEqualPatchApproval ${url} ${head}`);
      return equalPatchApprovalOf(url, pulls.get(url), head, reviewer);
    },
  };
}

/**
 * The `reviewer` account's approval at an equal patch (contract 4.3) over what a test seeded: its newest verdict at a commit other than the head whose `patchIds` entry equals the head's, when it is APPROVED. "none" when the
 * reviewer's newest review that is not COMMENTED was DISMISSED, that verdict is a block, or no verdict's patch equals the head's; null for a pull request the fake does not hold or whose patches it was not given, and for a commit the map does not name.
 * The newest verdict at an equal patch decides, so a block posted after the approval at the same patch carries nothing.
 * @param url the pull request's address
 * @param pull the pull request the fake holds, if it holds it
 * @param head the commit whose approval is asked about
 * @param reviewer the reviewer's login
 */
export function equalPatchApprovalOf(url: string, pull: FakePull | undefined, head: string, reviewer: string): EqualPatchApproval | "none" | null {
  if (pull?.patchIds === undefined) return null;
  const own = pull.reviews.filter((review) => review.author === reviewer && review.state !== "COMMENTED").sort((a, b) => b.at - a.at);
  if (own[0]?.state === "DISMISSED") return "none";
  const headId = pull.patchIds[head];
  if (headId === undefined) return null;
  const ids = pull.patchIds;
  const verdicts = own.filter(({ state, commit }) => (state === "APPROVED" || state === "CHANGES_REQUESTED") && commit !== head);
  const decisive = verdicts.find(({ commit }) => ids[commit] === undefined || ids[commit] === headId);
  return decisive === undefined ? "none" : carriedBy(url, decisive, ids[decisive.commit]);
}

/** What the deciding `review` of the pull request at `url` carries to the head; null when its patch `id` was not given. */
function carriedBy(url: string, review: FakePull["reviews"][number], id: string | undefined): EqualPatchApproval | "none" | null {
  if (id === undefined) return null;
  return review.state === "APPROVED" ? { commit: review.commit, review: `${url}#review-${review.at}`, at: review.at } : "none";
}

/**
 * The stack merge's reads and its request over what a test seeded. A pull request the fake does not hold cannot be read, and is null.
 * @param state what the test seeded for the stack merges
 * @param pulls every pull request the fake holds, by address
 * @param calls where each read is recorded
 */
function stackMergesOf(state: FakeStackMerges, pulls: Pulls, calls: string[]): Pick<CodeHost, "stackMergeFactsOf" | "requestStackMerge"> {
  return {
    async stackMergeFactsOf(url) {
      calls.push(`stackMergeFactsOf ${url}`);
      const pull = pulls.get(url);
      if (pull === undefined) return null;
      return { stacked: false, base: pull.base, defaultBranch: "main", head: pull.head, settled: pull.state === "merged" ? "merged" : null, refusal: null, ...state.facts.get(url) };
    },
    async requestStackMerge(request) {
      calls.push(`requestStackMerge ${request.repo}#${request.number}`);
      if (state.requestRefusal !== null) throw new Error(state.requestRefusal);
      state.requests.push(request);
    },
  };
}

/**
 * The comment on a pull request over what a test seeded. The comment is the account's own, and reads back as a reply of it, as a conversation comment does.
 * @param state what the test seeded for the comments
 * @param pulls every pull request the fake holds, by address
 * @param calls where each read is recorded
 * @param login the account the fake acts as, or null
 */
function commentsOf(state: FakeComments, pulls: Pulls, calls: string[], login: string | null): Pick<CodeHost, "commentOnPull"> {
  return {
    async commentOnPull(url, comment) {
      calls.push(`commentOnPull ${url}`);
      const pull = pulls.get(url);
      if (pull === undefined) throw new Error(`fake code host: no pull request ${url}`);
      if (state.refusals.has(url)) throw new Error(state.refusals.get(url));
      state.posted.push({ url, comment });
      if (login !== null) pull.replies = [...pull.replies, { author: login, at: Date.now(), url: `${url}#comment-${state.posted.length}`, text: comment }];
    },
  };
}

/**
 * The close of a pull request over what a test seeded.
 * @param state what the test seeded for the closes
 * @param pulls every pull request the fake holds, by address
 * @param calls where each read is recorded
 */
function closesOf(state: FakeCloses, pulls: Pulls, calls: string[]): Pick<CodeHost, "closePull"> {
  return {
    async closePull(url, comment) {
      calls.push(`closePull ${url}`);
      const pull = pulls.get(url);
      if (pull === undefined) throw new Error(`fake code host: no pull request ${url}`);
      const refusal = state.refusals.get(url);
      if (refusal !== undefined) throw new Error(refusal);
      if (pull.state === "closed") return;
      pull.state = "closed";
      state.closed.push({ url, comment });
    },
  };
}

/**
 * The update of a pull request's branch over what a test seeded.
 * @param state what the test seeded for the branch updates
 * @param pulls every pull request the fake holds, by address
 * @param calls where each read is recorded
 */
function branchUpdatesOf(state: FakeBranchUpdates, pulls: Pulls, calls: string[]): Pick<CodeHost, "updateBranch"> {
  return {
    async updateBranch(url, expectedHead) {
      calls.push(`updateBranch ${url} ${expectedHead}`);
      state.asked.push({ url, expectedHead });
      if (!pulls.has(url)) return { kind: "refused", reason: `fake code host: no pull request ${url}` };
      return state.answers.get(url) ?? { kind: "updated" };
    },
  };
}

/**
 * The reads and writes of checks and review claims over what a test seeded.
 * @param state what the test seeded for the checks and claims
 * @param calls where each read and write is recorded
 */
function checksAndClaimsOf(state: FakeChecksAndClaims, calls: string[]): Pick<CodeHost, "readCheckLog" | "rerunFailedChecks" | "rerunRuns" | "runsInProgress" | "cancelRuns" | "readUsualDurations" | "readReviewClaims" | "writeReviewClaim"> {
  const keyOf = (repository: string, head: string): string => `${repository}@${head}`;
  const rerunning = (name: string, record: string[][]) => async (detailsUrls: readonly string[]): Promise<string | null> => {
    calls.push(name);
    if (state.rerunRefusal !== null) return state.rerunRefusal;
    record.push([...detailsUrls]);
    return null;
  };
  return {
    async readCheckLog(detailsUrl) {
      calls.push(`readCheckLog ${detailsUrl}`);
      return state.logs.get(detailsUrl) ?? null;
    },
    rerunFailedChecks: rerunning("rerunFailedChecks", state.reruns),
    rerunRuns: rerunning("rerunRuns", state.runReruns),
    async runsInProgress(detailsUrls, head) {
      calls.push("runsInProgress");
      state.inProgressAsked.push({ detailsUrls: [...detailsUrls], head });
      return state.runsInProgress;
    },
    async cancelRuns(detailsUrls) {
      calls.push("cancelRuns");
      if (state.cancelRefusal !== null) return state.cancelRefusal;
      state.cancels.push([...detailsUrls]);
      return null;
    },
    async readUsualDurations(detailsUrl) {
      calls.push(`readUsualDurations ${detailsUrl}`);
      return state.usualDurations.get(detailsUrl) ?? null;
    },
    async readReviewClaims(repository, head) {
      calls.push(`readReviewClaims ${repository} ${head}`);
      return state.claimReadRefusal === null ? { entries: [...(state.claims.get(keyOf(repository, head)) ?? [])] } : { unreadable: state.claimReadRefusal };
    },
    async writeReviewClaim({ repository, head, description, environment }) {
      calls.push(`writeReviewClaim ${repository} ${head}`);
      if (state.claimWriteRefusal !== null) return state.claimWriteRefusal;
      state.claimWrites.push({ repository, head, description, environment });
      const entries = state.claims.get(keyOf(repository, head)) ?? [];
      entries.push({ id: entries.length + 1, description, created: state.now() });
      state.claims.set(keyOf(repository, head), entries);
      return null;
    },
  };
}

/**
 * The read of what a closed pull request still held (contract 1.20) over what a test seeded: null for a pull request that is open, merged or never given, as the contract says. An open or merged pull request is not read, since its work is not final, or it is on its base.
 * @param pulls every pull request the fake holds, by address
 * @param calls where each read is recorded
 */
function closedWorkOf(pulls: Pulls, calls: string[]): Pick<CodeHost, "readClosedWork"> {
  return {
    async readClosedWork(url) {
      calls.push(`readClosedWork ${url}`);
      const pull = pulls.get(url);
      if (pull?.state !== "closed") return null;
      const { branch = `branch-${pull.number}`, commits = [], files = [], filesComplete = true } = pull.closedWork ?? {};
      return { number: pull.number, url, base: pull.base, branch, head: pull.head, commits, files, filesComplete };
    },
  };
}

/**
 * The read of whether a repository has a merge flow (contract 1.25) over what a test seeded: null for a repository it was never given, as a host answers one it cannot read.
 * @param flows the merge flow of each repository a test seeded
 * @param calls where each read is recorded
 */
function mergeFlowsOf(flows: Map<string, MergeFlow>, calls: string[]): Pick<CodeHost, "readMergeFlow"> {
  return {
    async readMergeFlow(repository) {
      calls.push(`readMergeFlow ${repository}`);
      return flows.get(repository) ?? null;
    },
  };
}

/**
 * What the fake says a repository is called now (contract 4.10): the name a test seeded, and null, "could not ask", for a repository it was told no name for.
 *
 * @param names the names the test seeded, by the name asked about
 * @param calls the calls the fake records
 */
function repositoryNamesOf(names: ReadonlyMap<string, string | null>, calls: string[]): Pick<CodeHost, "currentRepositoryName"> {
  return {
    async currentRepositoryName(repository) {
      calls.push(`currentRepositoryName ${repository}`);
      return names.get(repository) ?? null;
    },
  };
}

/**
 * The reads of pull requests: `null` for one the fake was never given, as a host does that cannot read it. A repository the fake was given neither a pull request nor a `seedRepository` of is one it cannot ask about, so null, never "none are open". The trust boundary: only a pull request the dependency bot authored counts, whatever its title says. What `self` wrote, and what the accounts it is told to ignore wrote, is not feedback, as the contract says. A fake has no read to remember, so the peek records none, and the reviewer's start asks for the state it was just handed. Only the accounts the caller names count, and only what was posted after the time: the contract's own filter, so a test seeds every reply and the fake keeps the right ones.
 * @param pulls every pull request the fake holds, by address
 * @param repositories the repositories a test seeded
 * @param defaultBranches the default branch of each repository a test seeded
 * @param login the account the fake acts as, or null
 * @param calls where each read is recorded
 */
function readsOf(pulls: Pulls, repositories: Set<string>, defaultBranches: Map<string, DefaultBranchRed>, login: string | null, calls: string[]):
  Pick<CodeHost, "readOwnLogin" | "readPullFeedback" | "readDefaultBranchRed" | "readReplies" | "readReviewState" | "peekReviewState" | "readPullState" | "readPullMerge" | "readMergedFindings" | "openPullUrlsOf" | "pullsNaming" | "openDependencyPulls" | "readChange" | "refreshPull"> {
  return {
    refreshPull(url) {
      calls.push(`refreshPull ${url}`);
    },
    async readOwnLogin() {
      calls.push("readOwnLogin");
      return login;
    },
    async readPullFeedback(url, self, alsoIgnore = [], reviewComments = []) {
      calls.push(`readPullFeedback ${url}`);
      const pull = pulls.get(url);
      if (pull === undefined) return null;
      const ignored = (author: string): boolean => author === self || alsoIgnore.includes(author);
      const authors = (pull.feedback.authors ?? []).filter((author) => !ignored(author));
      const approvedAtHead = pull.reviews.some((review) => review.commit === pull.head && review.state === "APPROVED" && !ignored(review.author));
      return { state: pull.state, feedbackAt: null, failing: [], failures: [], failedAt: null, conflicting: false, mergeable: pull.merge.mergeable === true, head: pull.head, approvedAtHead,
        base: pull.base, files: pull.files, filesComplete: true, reviewDecision: null, verdictAtHead: verdictAtHead(pull, self), pendingRequired: [], body: pull.body ?? "", ...(pull.queue === undefined ? {} : { queue: pull.queue }), ...(reviewComments.length === 0 ? withoutCommentReview(pull.feedback) : pull.feedback), authors };
    },
    async readDefaultBranchRed(repository) {
      calls.push(`readDefaultBranchRed ${repository}`);
      return defaultBranches.get(repository) ?? null;
    },
    async readReplies(url, { since, authors }) {
      calls.push(`readReplies ${url}`);
      const pull = pulls.get(url);
      return pull === undefined ? null : pull.replies.filter((reply) => reply.at > since && authors.includes(reply.author)).sort((a, b) => a.at - b.at);
    },
    async readReviewState(url, options) {
      calls.push(options?.fresh === true ? `readReviewState ${url} fresh` : `readReviewState ${url}`);
      return reviewStateOf(pulls.get(url));
    },
    peekReviewState: (url) => reviewStateOf(pulls.get(url)),
    async readPullState(url) {
      calls.push(`readPullState ${url}`);
      return pulls.get(url)?.state.toUpperCase() ?? null;
    },
    async readPullMerge(url) {
      calls.push(`readPullMerge ${url}`);
      const pull = pulls.get(url);
      if (pull === undefined) return null;
      const { mergedAt = null, mergeCommit = null, closedAt = null } = pull.ended ?? {};
      return { state: pull.state, mergedAt: pull.state === "merged" ? mergedAt : null, mergeCommit: pull.state === "merged" ? mergeCommit : null, closedAt: pull.state === "open" ? null : closedAt };
    },
    async readMergedFindings(url) {
      calls.push(`readMergedFindings ${url}`);
      const pull = pulls.get(url);
      return pull?.state === "merged" ? pull.findings ?? { title: `Pull request ${pull.number}`, number: pull.number, body: "", sections: [] } : null;
    },
    async openPullUrlsOf(repository) {
      calls.push(`openPullUrlsOf ${repository}`);
      const inRepository = [...pulls.entries()].filter(([, pull]) => pull.repository === repository);
      return inRepository.length === 0 && !repositories.has(repository) ? null : inRepository.filter(([, pull]) => pull.state === "open").map(([url]) => url);
    },
    async openDependencyPulls(repository) {
      calls.push(`openDependencyPulls ${repository}`);
      const inRepository = [...pulls.entries()].filter(([, pull]) => pull.repository === repository);
      if (inRepository.length === 0 && !repositories.has(repository)) return null;
      return inRepository.flatMap(([url, pull]) => (pull.state === "open" && pull.dependency?.author === DEPENDENCY_PULL_AUTHOR
        ? [{ url, number: pull.number, title: pull.dependency.title, headRefName: pull.dependency.headRefName, headSha: pull.head, author: DEPENDENCY_PULL_AUTHOR, body: pull.body ?? "" }] : []));
    },
    async pullsNaming(key, repos) {
      calls.push(`pullsNaming ${key} ${repos.join(",")}`);
      if (repos.some((repo) => ![...pulls.values()].some((pull) => pull.repository === repo) && !repositories.has(repo))) return null;
      const names = new RegExp(`(?<![A-Za-z0-9])${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9])`, "i");
      return [...pulls.entries()].filter(([, pull]) => repos.includes(pull.repository) && names.test(pull.body ?? "")).map(([url, pull]) => ({ url, repo: pull.repository, state: pull.state, body: pull.body ?? "" }));
    },
    readChange(ref) {
      const pull = pulls.get(ref.id);
      if (ref.host !== HOST || pull === undefined) return null;
      return { ref, head: pull.head, checks: [], reviews: [], merge: { state: pull.state, armed: pull.merge.armed, mergeable: pull.merge.mergeable } };
    },
  };
}

/**
 * What the newest review on the pull request's head that approves or requests changes says, by anyone but `self`: the reviewer's too.
 * @param pull the pull request whose reviews are read
 * @param self the reviewer's own login, which is left out
 */
function verdictAtHead(pull: FakePull, self: string): "approved" | "changes-requested" | null {
  const rulings = pull.reviews.filter((review) => review.commit === pull.head && review.author !== self && (review.state === "APPROVED" || review.state === "CHANGES_REQUESTED"));
  const newest = rulings.reduce<ReviewState["reviews"][number] | null>((latest, review) => (latest === null || review.at >= latest.at ? review : latest), null);
  return newest === null ? null : newest.state === "APPROVED" ? "approved" : "changes-requested";
}
