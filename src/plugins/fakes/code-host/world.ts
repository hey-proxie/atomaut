// @ts-check
/**
 * The empty world of one fake host: what it keeps, before a test seeds it.
 */

import type { DefaultBranchRed, JobLine } from "../../contracts/code-host/ci.types.ts";
import type { MergeFlow } from "../../contracts/code-host/merge-queue.types.ts";
import type { PullListener } from "../../contracts/code-host/pull-reads.types.ts";
import type { ArchiveState } from "../../contracts/code-host/repository-access.types.ts";
import type { FakeBranchCi, FakeWorkflowRuns, FakeWorkflowStandings } from "../checks/code-host-ci.types.ts";
import { emptyRowsWorld } from "../code-host-rows.ts";
import type { FakeMergedPulls } from "../pulls/code-host-merged-pulls.types.ts";
import type { FakeStackSettles } from "../pulls/code-host-stack-settles.types.ts";
import type { FakeQueuedHeads, FakeUnqueued } from "../pulls/code-host-unqueued.types.ts";
import type { FakeBranchUpdates, FakeChecksAndClaims, FakeCiRuns, FakeCloses, FakeComments, FakePull, FakeQueues, FakeRepositories, FakeStackMerges, FakeWrapperState, Subscriber } from "../repository/code-host-fake-state.types.ts";
import type { FakeReleases } from "../repository/code-host-releases.types.ts";
import type { FakeRepositoryPaths } from "../repository/code-host-repository-path.types.ts";
import type { Retarget } from "./retarget-sweep.types.ts";
import type { ReviewRequest } from "./world.types.ts";

/** The fake world of one host: what the fake code host keeps. */
export type FakeWorld = ReturnType<typeof fakeWorldOf>;

export function fakeWorldOf(login: string | null) {
  return { ...pullsWorldOf(login), ...activityWorldOf(), ...checksWorldOf(), ...ciWorldOf(), ...unqueuedWorldOf() };
}

function pullsWorldOf(login: string | null) {
  return {
    login,
    pulls: new Map<string, FakePull>(),
    repositories: new Set<string>(),
    defaultBranches: new Map<string, DefaultBranchRed>(),
    ...repositoryFactsOf(),
    listeners: new Map<string, PullListener>(),
    repositoriesWorld: repositoriesWorldOf(login),
  };
}

const repositoryFactsOf = () => ({ mergeFlows: new Map<string, MergeFlow>(), names: new Map<string, string | null>(), archives: new Map<string, ArchiveState | null>() });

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
  const queues: FakeQueues = { failures: new Map(), holdRefusal: null, held: new Set(), holds: [], reasons: new Map() };
  const repositoryPaths: FakeRepositoryPaths = { answers: new Map(), asked: [] };
  const jobLines = new Map<string, JobLine | null>();
  return { jobLines, ciRuns, branchCi, workflowRuns, workflowStandings, stackSettles, releases, queues, repoPaths: repositoryPaths, rowsWorld: emptyRowsWorld() };
}
