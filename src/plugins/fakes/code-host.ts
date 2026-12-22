// @ts-check
// module: the in-memory code host (A11-158) -- the reference that passes `runCodeHostConformance`, and what core's tests use in place of GitHub
//
// IT HOLDS PULL REQUESTS, AND ROW MODE'S ROWS (`code-host-rows.ts`), and answers `null` for one it was never given, as a host does that cannot read it. A test seeds a pull request (`seedPull`),
// moves its head or its checks, and reads what the board asked of it (`calls`) and did to it (`armed`, `reviewRequests`, `retargets`). Every read is synchronous, as the contract's are.
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { branchCiOf, type FakeBranchCi, type FakeWorkflowRuns, workflowRunsOf } from "./code-host-ci.ts";
import { type FakeStackSettles, stackSettlesOf } from "./code-host-stack-settles.ts";
import { createFakeRows, emptyRowsWorld } from "./code-host-rows.ts";
import { pullRecordsOf } from "./code-host-pull-record.ts";
import { type FakeRepoPaths, repoPathsOf } from "./code-host-repo-path.ts";
import type { EqualPatchApproval } from "../contracts/equal-patch.ts";
import {
  DEPENDENCY_PULL_AUTHOR, type ChangeRef, type CiRun, type CodeHost, type CodeHostEvent,
  type CodeHostEventKind, type CodeHostRepositories, type CodeHostWrapper, type DefaultBranchRed,
  type HostRepository, type MergeFlow, type RepositoryOwner, type PullFeedback,
  type RetargetRequest, type ReviewState, type RunArtifact, type WrapperInputs,
} from "../contracts/code-host.ts";
import { FAKE_DOOR, carriedBy, checksAndClaimsOf, defaultBranchKept, holdsSomething, makeCheckout, mergeFlowsOf, noteRetarget, repositoryNamesOf, verdictAtHead } from "./code-host-fake-rows.ts";
import type { FakeBranchUpdates, FakeChecksAndClaims, FakeCloses, FakeComments, FakePull, FakeQueues, FakeRepositories, FakeStackMerges } from "./code-host-fake-rows.ts";
export type { FakeBranchUpdates, FakeChecksAndClaims, FakeCloses, FakeComments, FakePull, FakeQueues, FakeRepositories, FakeStackMerges } from "./code-host-fake-rows.ts";

const HOST = "fake";

/** The address of a pull request the fake holds. */
export const fakePullUrl = (repository: string, number: number): string => `https://github.com/${repository}/pull/${number}`;

type Pulls = Map<string, FakePull>;
type Subscriber = { filter: Readonly<{ kinds?: readonly CodeHostEventKind[]; ref?: ChangeRef }>; handler: (event: CodeHostEvent) => void };

/** The pull request's state as the reviewer sees it, or null for a pull request the fake was never given. */
const reviewStateOf = (pull: FakePull | undefined): ReviewState | null => (pull === undefined ? null : { head: pull.head, trust: pull.trust, reviews: pull.reviews, settled: pull.settled,
  ...(pull.unrequiredRed === undefined ? {} : { unrequiredRed: pull.unrequiredRed }), view: { number: pull.number, ...(pull.body === undefined ? {} : { body: pull.body }), ...pull.view } });

/** The seeded feedback without its review comment (contract 4.2): what a caller that names no review comments is answered, since a host says nothing of one it was not told how to find. */
const withoutCommentReview = ({ commentReviewAtHead: _named, ...rest }: Partial<PullFeedback>): Partial<PullFeedback> => rest;

/**
 * What the fake holds of workflow runs (contract 1.17), and what a test sets: each run by `owner/name#runId`, and its artifacts of any name under the same key (contract 4.14). A run the fake was given none for cannot be asked about, and is null. `asked` lists each run it was asked about, in order.
 */
export type FakeCiRuns = { runs: Map<string, CiRun>; artifacts: Map<string, readonly (RunArtifact & { name: string })[]>; asked: string[] };

/** The key a removal's failing run is seeded under. */
export const queueFailureKey = (url: string, groupCommit: string): string => `${url}@${groupCommit}`;

/** Whether a merged pull request of the repository was the head of `base`: the base the run stacked on has landed. */
const baseMerged = (pulls: Pulls, pull: FakePull): boolean => [...pulls.values()].some((other) => other.repository === pull.repository && other.head === pull.base && other.state === "merged");

/** What the fake's wrapper says of a role: the text carries the roles that are Apps, so a role that moves changes the text, and a test sets what the wrapper refuses and what cannot mint. */
export type FakeWrapperState = { refusal: string | null; mintFailures: Record<string, string> };

/** The fake's wrapper text for inputs: one line, naming the Apps the inputs declare. */
const fakeWrapperText = (inputs: WrapperInputs): string => `#!/bin/sh\n# the fake code host's wrapper\nAPP_ROLES=${appRolesOf(inputs).join(" ")}\n`;

const appRolesOf = (inputs: WrapperInputs): string[] => Object.entries(inputs.identity).filter(([, identity]) => identity.mode === "github-apps").map(([role]) => role);

const GITHUB_REMOTE = /^(?:(?:git\+)?(?:https?|ssh|git):\/\/(?:[^@/]+@)?github\.com(?::\d+)?\/|(?:[^@/\s]+@)?github\.com:)([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/i;

/** Whether an event is one the subscriber's filter names. */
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
  const checksAndClaims: FakeChecksAndClaims = { logs: new Map(), reruns: [], runReruns: [], rerunRefusal: null, runsInProgress: false, inProgressAsked: [], claims: new Map(), now: Date.now, claimReadRefusal: null, claimWriteRefusal: null, claimWrites: [] };
  const branchUpdates: FakeBranchUpdates = { answers: new Map(), asked: [] };
  const closes: FakeCloses = { refusals: new Map(), closed: [] };
  const comments: FakeComments = { refusals: new Map(), posted: [] };
  const stackMerges: FakeStackMerges = { facts: new Map(), requestRefusal: null, requests: [] };
  const ciRuns: FakeCiRuns = { runs: new Map(), artifacts: new Map(), asked: [] };
  const branchCi: FakeBranchCi = { runs: new Map(), asked: [] };
  const workflowRuns: FakeWorkflowRuns = { runs: new Map(), asked: [] };
  const stackSettles: FakeStackSettles = { settles: new Map(), asked: [], refusal: null };
  const queues: FakeQueues = { failures: new Map(), holdRefusal: null, held: new Set(), holds: [] };
  const repoPaths: FakeRepoPaths = { answers: new Map(), asked: [] };
  const names = new Map<string, string | null>();
  const host: CodeHost = {
    ...readsOf(pulls, repositories, defaultBranches, login, calls), ...repositoryNamesOf(names, calls), ...actionsOf(pulls, subscribers, { armed, reviewRequests }), ...checksAndClaimsOf(checksAndClaims, calls), ...branchUpdatesOf(branchUpdates, pulls, calls), ...closesOf(closes, pulls, calls), ...commentsOf(comments, pulls, calls, login), ...stackMergesOf(stackMerges, pulls, calls), ...equalPatchesOf(pulls, calls), ...ciRunsOf(ciRuns, calls), ...runArtifactsOf(ciRuns, calls), ...branchCiOf(branchCi, calls), ...workflowRunsOf(workflowRuns, calls), ...stackSettlesOf(stackSettles, calls), ...closedWorkOf(pulls, calls), ...pullRecordsOf(pulls, calls), ...repoPathsOf(repoPaths, calls), ...queuesOf(queues, pulls, calls), ...mergeFlowsOf(mergeFlows, calls),
    sweepRetargets: sweepOf(pulls, retargets), wrapper: wrapperOf(wrapperState), verdictDoor: FAKE_DOOR, rows: createFakeRows(rowsWorld), repositories: repositoriesOf(repositoriesWorld, calls),
    repoViewArgs: (repo) => ["fake-repo-view", repo], repoCloneArgs: (remote, path) => ["fake-repo-clone", remote, path],
  };
  return Object.assign(host, {
    /** The rows, pull requests and merge queue the fake's `rows` act on, for a test to seed and read (see {@link FakeRowsWorld}). */
    rowsWorld,
    /** The checks' logs and reruns and the review claims the fake holds, for a test to seed and read (see {@link FakeChecksAndClaims}). */
    checksAndClaims,
    /** The updates of branches the fake was asked for, and the answer it gives each pull request, for a test to seed and read (see {@link FakeBranchUpdates}). */
    branchUpdates,
    /** The pull requests the fake was asked to close, with the comment each was closed with, and why it refuses one, for a test to seed and read (see {@link FakeCloses}). */
    closes,
    /** The comments the fake was asked to post on pull requests, and why it refuses one, for a test to seed and read (see {@link FakeComments}). */
    comments,
    /** What the fake says of each pull request's stack, and the requests it was given to hand to the arm bot, for a test to seed and read (see {@link FakeStackMerges}). */
    stackMerges,
    /** The workflow runs the fake says it holds, by `owner/name#runId`, and the runs it was asked about, for a test to seed and read (see {@link FakeCiRuns}). */
    ciRuns,
    /** The workflow runs on a branch the fake says it holds, by `<owner/name>@<branch>`, and the reads it was asked for, for a test to seed and read (see {@link FakeBranchCi}). */
    branchCi,
    /** The newest workflow runs the fake says each repository holds, by `owner/name`, and the reads it was asked for, for a test to seed and read (see {@link FakeWorkflowRuns}). */
    workflowRuns,
    stackSettles,
    /** The failing runs behind removals from the merge queue the fake can find, and the holds it was asked for, for a test to seed and read (see {@link FakeQueues}). */
    queues,
    repoPaths,
    /** The owners, repositories and clones the fake's `repositories` group holds, for a test to seed and read (see {@link FakeRepositories}). */
    repositoriesWorld,
    refuseReruns(reason: string | null) {
      checksAndClaims.rerunRefusal = reason;
    },
    /** Say which owners the fake lists (the account first, as the contract says), or null for a host that cannot be asked. */
    seedOwners(owners: readonly RepositoryOwner[] | null) {
      repositoriesWorld.owners = owners;
    },
    /** Say which repositories an owner holds, by name (`owner/name`): until it does, the fake cannot be asked about that owner and answers null. */
    seedRepositories(login: string, fullNames: readonly string[]) {
      repositoriesWorld.byOwner.set(login, fullNames.map((fullName): HostRepository => ({ name: fullName.slice(fullName.indexOf("/") + 1), fullName })));
    },
    /** What the fake's wrapper refuses to write (null: nothing) and the reason a role's App cannot mint, by role. */
    wrapperState,
    /** Hold a pull request, open at head `head-<number>` on `main` unless a test says otherwise. Returns its address and its change ref. */
    seedPull(repository: string, number: number, over: Partial<FakePull> = {}) {
      const url = fakePullUrl(repository, number);
      pulls.set(url, { repository, number, state: "open", base: "main", head: `head-${number}`, files: [], feedback: {}, replies: [], reviews: [], settled: true, trust: "inside", merge: { armed: false, mergeable: true }, ...over });
      return { url, ref: { host: HOST, id: url } };
    },
    pullAt: (url: string): FakePull | undefined => pulls.get(url),
    /** Say a repository can be asked about though it holds no pull request: its list of open ones is then empty, and not "could not ask". */
    seedRepository(repository: string) {
      repositories.add(repository);
    },
    /** Say what fails on the head of `repository`'s default branch (`main` at head `main-head`, unless a test says otherwise; `over` may add `passing`, contract 1.15, which the fake leaves out otherwise, as a host of 1.14 does): until it does, the fake cannot be asked and answers null. */
    seedDefaultBranch(repository: string, failing: readonly string[], over: Partial<DefaultBranchRed> = {}) {
      defaultBranches.set(repository, { branch: "main", head: "main-head", failing, ...over });
    },
    seedRepositoryName(repository: string, current: string | null) {
      names.set(repository, current);
    },
    /** Say whether `repository` allows auto-merge and holds the arm workflow (contract 1.25): until it does, the fake cannot be asked and answers null. */
    seedMergeFlow(repository: string, flow: MergeFlow) {
      mergeFlows.set(repository, flow);
    },
    /** Deliver an event to every subscriber whose filter it matches. */
    emit(event: CodeHostEvent) {
      for (const subscriber of [...subscribers].filter((entry) => wants(entry, event))) subscriber.handler(event);
    },
    calls,
    armed,
    reviewRequests,
    retargets,
  });
}

/** The group over what a test seeded. A clone makes the destination, so the folder it clones into holds a checkout the scan finds; it fails as the test says, and where the destination holds something already. */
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

/** The port's writes and its subscription. */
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

/** The stack retarget sweep: a stacked pull request whose base merged is moved to the default branch, and a pull request it cannot read keeps its note. */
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

/** The merge queue's failure read and the hold over what a test seeded. */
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

/** The read of a workflow run over what a test seeded. */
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

/** The read of an approval at an equal patch (contract 4.3) over what a test seeded. */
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
 */
export function equalPatchApprovalOf(url: string, pull: FakePull | undefined, head: string, reviewer: string): EqualPatchApproval | "none" | null {
  if (pull?.patchIds === undefined) return null;
  const own = pull.reviews.filter((review) => review.author === reviewer && review.state !== "COMMENTED").sort((a, b) => b.at - a.at);
  if (own[0]?.state === "DISMISSED") return "none";
  const headId = pull.patchIds[head];
  if (headId === undefined) return null;
  const ids = pull.patchIds;
  const verdicts = own.filter(({ state, commit }) => (state === "APPROVED" || state === "CHANGES_REQUESTED") && commit !== head);
  // The newest verdict at an equal patch decides: a block posted after the approval at the same patch carries nothing.
  const decisive = verdicts.find(({ commit }) => ids[commit] === undefined || ids[commit] === headId);
  return decisive === undefined ? "none" : carriedBy(url, decisive, ids[decisive.commit]);
}

/** The stack merge's reads and its request over what a test seeded. A pull request the fake does not hold cannot be read, and is null. */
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

/** The comment on a pull request over what a test seeded. */
function commentsOf(state: FakeComments, pulls: Pulls, calls: string[], login: string | null): Pick<CodeHost, "commentOnPull"> {
  return {
    async commentOnPull(url, comment) {
      calls.push(`commentOnPull ${url}`);
      const pull = pulls.get(url);
      if (pull === undefined) throw new Error(`fake code host: no pull request ${url}`);
      if (state.refusals.has(url)) throw new Error(state.refusals.get(url));
      state.posted.push({ url, comment });
      // The comment is the account's own, and reads back as a reply of it, as a conversation comment does.
      if (login !== null) pull.replies = [...pull.replies, { author: login, at: Date.now(), url: `${url}#comment-${state.posted.length}`, text: comment }];
    },
  };
}

/** The close of a pull request over what a test seeded. */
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

/** The update of a pull request's branch over what a test seeded. */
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

/** The read of what a closed pull request still held (contract 1.20) over what a test seeded: null for a pull request that is open, merged or never given, as the contract says. */
function closedWorkOf(pulls: Pulls, calls: string[]): Pick<CodeHost, "readClosedWork"> {
  return {
    async readClosedWork(url) {
      calls.push(`readClosedWork ${url}`);
      const pull = pulls.get(url);
      // An open or a merged pull request is not read: its work is not final, or it is on its base.
      if (pull?.state !== "closed") return null;
      const { branch = `branch-${pull.number}`, commits = [], files = [], filesComplete = true } = pull.closedWork ?? {};
      return { number: pull.number, url, base: pull.base, branch, head: pull.head, commits, files, filesComplete };
    },
  };
}

/** The reads of pull requests: `null` for one the fake was never given, as a host does that cannot read it. */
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
      // What `self` wrote, and what the accounts it is told to ignore wrote, is not feedback: it is left out, as the contract says.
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
      // Only the accounts the caller names, and only what was posted after the time: the contract's own filter, so a test seeds every reply and the fake keeps the right ones.
      return pull === undefined ? null : pull.replies.filter((reply) => reply.at > since && authors.includes(reply.author)).sort((a, b) => a.at - b.at);
    },
    async readReviewState(url, options) {
      calls.push(options?.fresh === true ? `readReviewState ${url} fresh` : `readReviewState ${url}`);
      return reviewStateOf(pulls.get(url));
    },
    // What the host holds now, with no read recorded: a fake has no read to remember, and the reviewer's start asks for the state it was just handed.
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
      // A repository the fake was given neither a pull request nor a `seedRepository` of is one it cannot ask about: null, never "none are open".
      return inRepository.length === 0 && !repositories.has(repository) ? null : inRepository.filter(([, pull]) => pull.state === "open").map(([url]) => url);
    },
    async openDependencyPulls(repository) {
      calls.push(`openDependencyPulls ${repository}`);
      const inRepository = [...pulls.entries()].filter(([, pull]) => pull.repository === repository);
      if (inRepository.length === 0 && !repositories.has(repository)) return null;
      // The trust boundary: only a pull request the dependency bot authored, whatever its title says.
      return inRepository.flatMap(([url, pull]) => (pull.state === "open" && pull.dependency?.author === DEPENDENCY_PULL_AUTHOR
        ? [{ url, number: pull.number, title: pull.dependency.title, headRefName: pull.dependency.headRefName, headSha: pull.head, author: DEPENDENCY_PULL_AUTHOR, body: pull.body ?? "" }] : []));
    },
    async pullsNaming(key, repos) {
      calls.push(`pullsNaming ${key} ${repos.join(",")}`);
      // A repository the fake was given neither a pull request nor a `seedRepository` of is one it cannot ask about, as in `openPullUrlsOf`.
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

