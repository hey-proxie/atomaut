// @ts-check
import { fileURLToPath } from "node:url";

import type { CodeHost } from "../contracts/code-host.types.ts";
import type { PullListener } from "../contracts/code-host/pull-reads.types.ts";
import type { VerdictDoor } from "../contracts/code-host/review.types.ts";
import { branchCiOf, workflowRunsOf, workflowStandingsOf } from "./checks/code-host-ci.ts";
import { checksAndClaimsOf } from "./checks/code-host-fake-checks.ts";
import type { FakeHost } from "./code-host.types.ts";
import { ciRunsOf, jobLineReadsOf, runArtifactsOf } from "./code-host/ci-run-reads.ts";
import { closedWorkOf } from "./code-host/closed-work.ts";
import { archiveStatesOf, mergeFlowsOf, repositoryNamesOf } from "./code-host/repository-reads.ts";
import { sweepOf } from "./code-host/retarget-sweep.ts";
import { wrapperOf } from "./code-host/routing-wrapper.ts";
import { testControlsOf } from "./code-host/test-controls.ts";
import { type FakeWorld, fakeWorldOf } from "./code-host/world.ts";
import { createFakeRows } from "./code-host-rows.ts";
import { equalPatchesOf } from "./pulls/code-host-fake-equal-patch.ts";
import { actionsOf, branchUpdatesOf, closesOf, commentsOf, queuesOf, stackMergesOf } from "./pulls/code-host-fake-pull-actions.ts";
import { readsOf } from "./pulls/code-host-fake-pull-reads.ts";
import { mergedPullsOf } from "./pulls/code-host-merged-pulls.ts";
import { pullRecordsOf } from "./pulls/code-host-pull-record.ts";
import { stackSettlesOf } from "./pulls/code-host-stack-settles.ts";
import { queuedHeadsOf, unqueuedOf } from "./pulls/code-host-unqueued.ts";
import { repositoriesOf } from "./repository/code-host-fake-repositories.ts";
import { releasesOf } from "./repository/code-host-releases.ts";
import { repositoryPathsOf } from "./repository/code-host-repository-path.ts";

export { fakePullUrl } from "./code-host/test-controls.ts";
export type { FakeWorld } from "./code-host/world.ts";
export { equalPatchApprovalOf } from "./pulls/code-host-fake-equal-patch.ts";
export { queueFailureKey } from "./pulls/code-host-fake-pull-actions.ts";
export type { FakeBranchUpdates, FakeChecksAndClaims, FakeCiRuns, FakeCloses, FakeComments, FakePull, FakeQueues, FakeRepositories, FakeStackMerges, FakeWrapperState } from "./repository/code-host-fake-state.types.ts";

/** The fake's verdict door and its installer: files that post nothing, beside this one. */
const FAKE_DOOR: VerdictDoor = {
  source: fileURLToPath(new URL("verdict-door/pr-review-verdict.sh", import.meta.url)),
  installer: fileURLToPath(new URL("verdict-door/install-reviewer-bin.sh", import.meta.url)),
};

export function createFakeCodeHost(login: string | null = "fake-worker") {
  const world = fakeWorldOf(login);
  return Object.assign(hostOf(world), testControlsOf(world));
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
    ...repositoryNamesOf(world.names, world.calls), ...archiveStatesOf(world.archives, world.calls), ...closedWorkOf(world.pulls, world.calls), ...pullRecordsOf(world.pulls, world.calls),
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
    ...workflowRunsOf(world.workflowRuns, world.calls), ...jobLineReadsOf(world.jobLines, world.calls),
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
