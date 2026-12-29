// @ts-check
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { CodeHostEvent, CodeHostWrapper, WrapperInputs } from "../contracts/code-host.ts";
import type { CodeHost, DefaultBranchRed, HostRepository, MergeFlow, PullListener, RepositoryOwner, RetargetRequest, VerdictDoor } from "../contracts/code-host.types.ts";
import { branchCiOf, workflowRunsOf, workflowStandingsOf } from "./checks/code-host-ci.ts";
import type { FakeBranchCi, FakeWorkflowRuns, FakeWorkflowStandings } from "./checks/code-host-ci.types.ts";
import { checksAndClaimsOf } from "./checks/code-host-fake-checks.ts";
import type { FakeHost, NoteRetargetScope, PushAccessSeat, Retarget, ReviewRequest, SweepPullArguments } from "./code-host.types.ts";
import { createFakeRows, emptyRowsWorld } from "./code-host-rows.ts";
import { equalPatchesOf } from "./pulls/code-host-fake-equal-patch.ts";
import { actionsOf, branchUpdatesOf, closesOf, commentsOf, queuesOf, stackMergesOf } from "./pulls/code-host-fake-pull-actions.ts";
import { readsOf } from "./pulls/code-host-fake-pull-reads.ts";
import { mergedPullsOf } from "./pulls/code-host-merged-pulls.ts";
import type { FakeMergedPulls } from "./pulls/code-host-merged-pulls.types.ts";
import { pullRecordsOf } from "./pulls/code-host-pull-record.ts";
import { stackSettlesOf } from "./pulls/code-host-stack-settles.ts";
import type { FakeStackSettles } from "./pulls/code-host-stack-settles.types.ts";
import { queuedHeadsOf, unqueuedOf } from "./pulls/code-host-unqueued.ts";
import type { FakeQueuedHeads, FakeUnqueued } from "./pulls/code-host-unqueued.types.ts";
import { repositoriesOf } from "./repository/code-host-fake-repositories.ts";
import { HOST } from "./repository/code-host-fake-state.ts";
import type { FakeBranchUpdates, FakeChecksAndClaims, FakeCiRuns, FakeCloses, FakeComments, FakePull, FakeQueues, FakeRepositories, FakeStackMerges, FakeWrapperState, Pulls, Subscriber } from "./repository/code-host-fake-state.types.ts";
import { releasesOf } from "./repository/code-host-releases.ts";
import type { FakeReleases } from "./repository/code-host-releases.types.ts";
import { repositoryPathsOf } from "./repository/code-host-repository-path.ts";
import type { FakeRepositoryPaths } from "./repository/code-host-repository-path.types.ts";
export { equalPatchApprovalOf } from "./pulls/code-host-fake-equal-patch.ts";
export { queueFailureKey } from "./pulls/code-host-fake-pull-actions.ts";
export type { FakeBranchUpdates, FakeChecksAndClaims, FakeCiRuns, FakeCloses, FakeComments, FakePull, FakeQueues, FakeRepositories, FakeStackMerges, FakeWrapperState } from "./repository/code-host-fake-state.types.ts";

/** The fake world of one host: what the fake code host keeps. */
export type FakeWorld = ReturnType<typeof fakeWorldOf>;

/** The fake's verdict door and its installer: files that post nothing, beside this one. */
const FAKE_DOOR: VerdictDoor = {
  source: fileURLToPath(new URL("verdict-door/pr-review-verdict.sh", import.meta.url)),
  installer: fileURLToPath(new URL("verdict-door/install-reviewer-bin.sh", import.meta.url)),
};

/**
 * The address of a pull request the fake holds.
 * @param repository the repository the pull request is in, as `owner/name`
 * @param number the pull request's number
 */
export const fakePullUrl = (repository: string, number: number): string => `https://github.com/${repository}/pull/${number}`;

/**
 * Whether a merged pull request of the repository was the head of `base`: the base the run stacked on has landed.
 * @param pulls every pull request the fake holds, by address
 * @param pull the pull request whose base is asked about
 */
const isBaseMerged = (pulls: Pulls, pull: FakePull): boolean => pulls.values().some((other) => other.repository === pull.repository && other.head === pull.base && other.state === "merged");

/**
 * The fake's wrapper text for inputs: one line, naming the Apps the inputs declare.
 * @param inputs the wrapper's inputs
 */
const fakeWrapperText = (inputs: WrapperInputs): string => `#!/bin/sh\n# the fake code host's wrapper\nAPP_ROLES=${appRolesOf(inputs).join(" ")}\n`;

const appRolesOf = (inputs: WrapperInputs): string[] => Object.entries(inputs.identity).filter(([, identity]) => identity.mode === "github-apps").map(([role]) => role);

/**
 * Whether an event is one the subscriber's filter names.
 * @param subscriber the subscriber whose filter is asked about
 * @param subscriber.filter the event kinds and the change the subscriber names
 * @param event the event asked about
 */
const isSubscribedTo = ({ filter }: Subscriber, event: CodeHostEvent): boolean => (filter.kinds?.includes(event.kind) ?? true) && (filter.ref === undefined || filter.ref.id === event.ref.id);

export function createFakeCodeHost(login: string | null = "fake-worker") {
  const world = fakeWorldOf(login);
  const exposed = { ...exposedStateOf(world), ...exposedCiOf(world), ...exposedCallsOf(world),
    ...ownerSeedsOf(world), ...repositorySeedOf(world), ...pushSeedOf(world), ...defaultBranchSeedOf(world), ...pullSeedOf(world), ...emitAndRerunsOf(world) };
  return Object.assign(hostOf(world), exposed);
}

/**
 * Whether the fake says the board can push to a repository (contract 5.4). The host has no `canPushTo` until a test seeds one, as a host of an older contract has none.
 *
 * @param world what the test seeded, and the calls the fake records
 */
function pushSeedOf(world: FakeWorld) {
  const answers = new Map<string, boolean | null>();
  return {
    seedPushAccess(this: PushAccessSeat, repository: string, answer: boolean | null) {
      answers.set(repository, answer);
      this.canPushTo = async (asked) => {
        world.calls.push(`canPushTo ${asked}`);
        return answers.get(asked) ?? null;
      };
    },
  };
}

function fakeWorldOf(login: string | null) {
  return { ...pullsWorldOf(login), ...activityWorldOf(), ...checksWorldOf(), ...ciWorldOf(), ...unqueuedWorldOf() };
}

function pullsWorldOf(login: string | null) {
  return {
    login,
    pulls: new Map<string, FakePull>(),
    repositories: new Set<string>(),
    defaultBranches: new Map<string, DefaultBranchRed>(),
    mergeFlows: new Map<string, MergeFlow>(),
    names: new Map<string, string | null>(),
    listeners: new Map<string, PullListener>(),
    repositoriesWorld: repositoriesWorldOf(login),
  };
}

const unqueuedWorldOf = () => ({ mergedPulls: new Map() as FakeMergedPulls, unqueued: new Map() as FakeUnqueued, queuedHeads: new Map() as FakeQueuedHeads });

function repositoriesWorldOf(login: string | null): FakeRepositories {
  return {
    owners: login === null ? null : [{ login, kind: "account" }],
    byOwner: new Map(),
    cloneFailures: new Map(),
    cloned: [],
  };
}

function activityWorldOf() {
  const subscribers: Subscriber[] = [];
  const calls: string[] = [];
  const armed: string[] = [];
  const reviewRequests: ReviewRequest[] = [];
  const retargets: Retarget[] = [];
  const wrapperState: FakeWrapperState = { refusal: null, mintFailures: {} };
  return { subscribers, calls, armed, reviewRequests, retargets, wrapperState };
}

function checksWorldOf() {
  const checksAndClaims: FakeChecksAndClaims = { logs: new Map(), reruns: [], runReruns: [], rerunRefusal: null, runsInProgress: false, inProgressAsked: [], cancels: [], cancelRefusal: null, usualDurations: new Map(), checkProgress: new Map(), claims: new Map(), now: Date.now, claimReadRefusal: null, claimWriteRefusal: null, claimWrites: [] };
  const branchUpdates: FakeBranchUpdates = { answers: new Map(), asked: [] };
  const closes: FakeCloses = { refusals: new Map(), closed: [] };
  const comments: FakeComments = { refusals: new Map(), posted: [] };
  const stackMerges: FakeStackMerges = { facts: new Map(), requestRefusal: null, requests: [] };
  return { checksAndClaims, branchUpdates, closes, comments, stackMerges };
}

function ciWorldOf() {
  const ciRuns: FakeCiRuns = { runs: new Map(), artifacts: new Map(), asked: [] };
  const branchCi: FakeBranchCi = { runs: new Map(), asked: [] };
  const workflowRuns: FakeWorkflowRuns = { runs: new Map(), asked: [] };
  const workflowStandings: FakeWorkflowStandings = { standings: new Map() };
  const stackSettles: FakeStackSettles = { settles: new Map(), asked: [], refusal: null };
  const releases: FakeReleases = { releases: new Map() };
  const queues: FakeQueues = { failures: new Map(), holdRefusal: null, held: new Set(), holds: [] };
  const repositoryPaths: FakeRepositoryPaths = { answers: new Map(), asked: [] };
  return { ciRuns, branchCi, workflowRuns, workflowStandings, stackSettles, releases, queues, repoPaths: repositoryPaths, rowsWorld: emptyRowsWorld() };
}

function hostOf(world: FakeWorld): FakeHost {
  return { ...listenerHostOf(world.listeners), ...pullHostOf(world), ...writeHostOf(world), ...ciHostOf(world), ...repositoryHostOf(world) };
}

function listenerHostOf(listeners: Map<string, PullListener>): Required<Pick<CodeHost, "listenToPull">> {
  return {
    listenToPull: (url, listener) => {
      listeners.set(url, listener);
      return () => void listeners.delete(url);
    },
  };
}

function pullHostOf(world: FakeWorld) {
  return {
    ...readsOf({ pulls: world.pulls, repositories: world.repositories, defaultBranches: world.defaultBranches, login: world.login, calls: world.calls }),
    ...repositoryNamesOf(world.names, world.calls), ...closedWorkOf(world.pulls, world.calls), ...pullRecordsOf(world.pulls, world.calls),
    ...mergedPullsOf(world.mergedPulls, world), ...unqueuedOf(world.unqueued, world), ...queuedHeadsOf(world.queuedHeads, world.calls),
    ...equalPatchesOf(world.pulls, world.calls), ...mergeFlowsOf(world.mergeFlows, world.calls),
  };
}

function writeHostOf(world: FakeWorld) {
  return {
    ...actionsOf(world.pulls, world.subscribers, { armed: world.armed, reviewRequests: world.reviewRequests }), ...checksAndClaimsOf(world.checksAndClaims, world.calls),
    ...branchUpdatesOf(world.branchUpdates, world.pulls, world.calls), ...closesOf(world.closes, world.pulls, world.calls),
    ...commentsOf({ state: world.comments, pulls: world.pulls, calls: world.calls, login: world.login }), ...stackMergesOf(world.stackMerges, world.pulls, world.calls),
    ...queuesOf(world.queues, world.pulls, world.calls),
  };
}

function ciHostOf(world: FakeWorld) {
  const hasRepository = (repository: string): boolean => world.repositories.has(repository) || world.pulls.values().some((pull) => pull.repository === repository);
  return {
    ...ciRunsOf(world.ciRuns, world.calls), ...runArtifactsOf(world.ciRuns, world.calls), ...branchCiOf(world.branchCi, world.calls),
    ...workflowRunsOf(world.workflowRuns, world.calls),
    ...workflowStandingsOf(world.workflowStandings, hasRepository, world.calls), ...releasesOf(world.releases, hasRepository, world.calls),
    ...stackSettlesOf(world.stackSettles, world.calls), ...repositoryPathsOf(world.repoPaths, world.calls),
  };
}

function repositoryHostOf(world: FakeWorld): Required<Pick<CodeHost, "sweepRetargets" | "wrapper" | "verdictDoor" | "rows" | "repositories" | "repoViewArgs" | "repoCloneArgs">> {
  return {
    sweepRetargets: sweepOf(world.pulls, world.retargets), wrapper: wrapperOf(world.wrapperState), verdictDoor: FAKE_DOOR, rows: createFakeRows(world.rowsWorld),
    repositories: repositoriesOf(world.repositoriesWorld, world.calls), repoViewArgs: (repository) => ["fake-repo-view", repository], repoCloneArgs: (remote, path) => ["fake-repo-clone", remote, path],
  };
}

function exposedStateOf(world: FakeWorld) {
  return {
    listeners: world.listeners, rowsWorld: world.rowsWorld, checksAndClaims: world.checksAndClaims, branchUpdates: world.branchUpdates,
    closes: world.closes, comments: world.comments, mergedPulls: world.mergedPulls, unqueued: world.unqueued, queuedHeads: world.queuedHeads, stackMerges: world.stackMerges, ciRuns: world.ciRuns,
  };
}

function exposedCiOf(world: FakeWorld) {
  return {
    branchCi: world.branchCi, workflowRuns: world.workflowRuns, workflowStandings: world.workflowStandings, stackSettles: world.stackSettles, releases: world.releases,
    queues: world.queues, repoPaths: world.repoPaths, repositoriesWorld: world.repositoriesWorld, wrapperState: world.wrapperState,
  };
}

function exposedCallsOf(world: FakeWorld) {
  return { calls: world.calls, armed: world.armed, reviewRequests: world.reviewRequests, retargets: world.retargets };
}

function ownerSeedsOf(world: FakeWorld) {
  const { repositoriesWorld } = world;
  return {
    seedOwners(owners: readonly RepositoryOwner[] | null) {
      repositoriesWorld.owners = owners;
    },
    seedRepositories(login: string, fullNames: readonly string[]) {
      repositoriesWorld.byOwner.set(login, fullNames.map((fullName): HostRepository => ({ name: fullName.slice(fullName.indexOf("/") + 1), fullName })));
    },
  };
}

function repositorySeedOf(world: FakeWorld) {
  return {
    seedRepository(repository: string) {
      world.repositories.add(repository);
    },
    seedRepositoryName(repository: string, current: string | null) {
      world.names.set(repository, current);
    },
  };
}

function defaultBranchSeedOf(world: FakeWorld) {
  return {
    seedDefaultBranch(repository: string, failing: readonly string[], over: Partial<DefaultBranchRed> = {}) {
      world.defaultBranches.set(repository, { branch: "main", head: "main-head", failing, ...over });
    },
    seedMergeFlow(repository: string, flow: MergeFlow) {
      world.mergeFlows.set(repository, flow);
    },
  };
}

function pullSeedOf(world: FakeWorld) {
  return {
    seedPull(repository: string, number: number, over: Partial<FakePull> = {}) {
      const url = fakePullUrl(repository, number);
      world.pulls.set(url, { repository, number, state: "open", base: "main", head: `head-${number}`, files: [], feedback: {}, replies: [], reviews: [], settled: true, trust: "inside", merge: { armed: false, mergeable: true }, closedWork: { commits: [], files: [] }, record: {}, ...over });
      return { url, ref: { host: HOST, id: url } };
    },
    pullAt: (url: string): FakePull | undefined => world.pulls.get(url),
  };
}

function emitAndRerunsOf(world: FakeWorld) {
  const { checksAndClaims, subscribers } = world;
  return {
    refuseReruns(reason: string | null) {
      checksAndClaims.rerunRefusal = reason;
    },
    emit(event: CodeHostEvent) {
      const wanted = subscribers.values().filter((entry) => isSubscribedTo(entry, event)).toArray();
      for (const subscriber of wanted) subscriber.handler(event);
    },
  };
}

function sweepOf(pulls: Pulls, retargets: Retarget[]): CodeHost["sweepRetargets"] {
  return async (request: RetargetRequest) => {
    const notes: Record<string, string> = {};
    for (const url of request.urls) {
      const note = sweepPull(url, { pulls, retargets, request });
      if (note !== undefined) notes[url] = note;
    }
    return notes;
  };
}

/**
 * The stack retarget sweep of one pull request: a stacked pull request whose base merged is moved to the default branch, and a pull request it cannot read keeps its note.
 * @param url the pull request's address
 * @param scope what the sweep reads and writes
 * @param scope.pulls every pull request the fake holds, by address
 * @param scope.retargets where each retarget is recorded
 * @param scope.request the sweep asked for
 * @returns the note the pull request keeps, or undefined when it keeps none
 */
function sweepPull(url: string, { pulls, retargets, request }: SweepPullArguments): string | undefined {
  const pull = pulls.get(url);
  if (pull === undefined) return request.previous[url];
  if (pull.state === "open" && request.stacked.has(pull.base) && isBaseMerged(pulls, pull)) {
    pull.base = defaultBranchKept(request.defaults, pull.repository);
    noteRetarget({ url, base: pull.base }, { retargets, log: request.log });
  }
  return undefined;
}

/** The default branch of `repository`, which `defaults` keeps from now on. */
function defaultBranchKept(defaults: RetargetRequest["defaults"], repository: string): string {
  const fallback = defaults.get(repository) ?? "main";
  defaults.set(repository, fallback);
  return fallback;
}

/** Notes the `retarget` in `retargets`, and tells `log` of it. */
function noteRetarget(retarget: Retarget, { retargets, log }: NoteRetargetScope): void {
  retargets.push(retarget);
  log(`retargeted ${retarget.url} to ${retarget.base}`);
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
    divergence: (inputs, { target, installed }) => installed === null ? `there is no gh wrapper at ${target}` : (installed === fakeWrapperText(inputs) ? null : `${target} is not the fake's wrapper`),
    identityStale: (inputs, installed) => installed !== fakeWrapperText(inputs),
    mintFailure: (inputs, role) => (appRolesOf(inputs).includes(role) ? state.mintFailures[role] ?? null : null),
  };
}

/**
 * The read of a workflow run over what a test seeded.
 * @param state what the test seeded for the workflow runs
 * @param calls where each read is recorded
 */
function ciRunsOf(state: FakeCiRuns, calls: string[]): Required<Pick<CodeHost, "readCiRun">> {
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
function runArtifactsOf(state: FakeCiRuns, calls: string[]): Required<Pick<CodeHost, "readRunArtifacts">> {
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
 * The read of what a closed pull request still held (contract 1.20) over what a test seeded: null for a pull request that is open, merged or never given, as the contract says. An open or merged pull request is not read, since its work is not final, or it is on its base.
 * @param pulls every pull request the fake holds, by address
 * @param calls where each read is recorded
 */
function closedWorkOf(pulls: Pulls, calls: string[]): Required<Pick<CodeHost, "readClosedWork">> {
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
function mergeFlowsOf(flows: Map<string, MergeFlow>, calls: string[]): Required<Pick<CodeHost, "readMergeFlow">> {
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
function repositoryNamesOf(names: ReadonlyMap<string, string | null>, calls: string[]): Required<Pick<CodeHost, "currentRepositoryName" | "readRepositoryName">> {
  const named = (call: string, repository: string): string | null => {
    calls.push(`${call} ${repository}`);
    return names.get(repository) ?? null;
  };
  return {
    currentRepositoryName: async (repository) => named("currentRepositoryName", repository),
    readRepositoryName: async (repository) => named("readRepositoryName", repository),
  };
}
