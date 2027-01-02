// @ts-check
/**
 * What a test does with the fake host beyond the contract: it seeds the world, reads what the host was asked to do, and emits events.
 */

import type { CodeHostEvent } from "../../contracts/code-host.ts";
import type { DefaultBranchRed } from "../../contracts/code-host/ci.types.ts";
import type { MergeFlow } from "../../contracts/code-host/merge-queue.types.ts";
import type { ArchiveState } from "../../contracts/code-host/repository-access.types.ts";
import type { HostRepository, RepositoryOwner } from "../../contracts/code-host/repository-picking.types.ts";
import { HOST } from "../repository/code-host-fake-state.ts";
import type { FakePull, Subscriber } from "../repository/code-host-fake-state.types.ts";
import type { PushAccessSeat } from "./test-controls.types.ts";
import type { FakeWorld } from "./world.ts";

/**
 * The address of a pull request the fake holds.
 * @param repository the repository the pull request is in, as `owner/name`
 * @param number the pull request's number
 */
export const fakePullUrl = (repository: string, number: number): string => `https://github.com/${repository}/pull/${number}`;

/**
 * Every control a test has over the fake host: the world it reads, what it seeds and what it emits.
 * @param world what the test seeds, and the calls the fake records
 */
export function testControlsOf(world: FakeWorld) {
  return { ...exposedStateOf(world), ...exposedCiOf(world), ...exposedCallsOf(world),
    ...ownerSeedsOf(world), ...repositorySeedOf(world), ...pushSeedOf(world), ...defaultBranchSeedOf(world), ...pullSeedOf(world), ...emitAndRerunsOf(world) };
}

function exposedStateOf(world: FakeWorld) {
  return {
    listeners: world.listeners, rowsWorld: world.rowsWorld, checksAndClaims: world.checksAndClaims, branchUpdates: world.branchUpdates,
    closes: world.closes, comments: world.comments, mergedPulls: world.mergedPulls, unqueued: world.unqueued, queuedHeads: world.queuedHeads, stackMerges: world.stackMerges, ciRuns: world.ciRuns,
  };
}

function exposedCiOf(world: FakeWorld) {
  return {
    branchCi: world.branchCi, workflowRuns: world.workflowRuns, workflowStandings: world.workflowStandings, stackSettles: world.stackSettles, releases: world.releases, jobLines: world.jobLines,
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
    ...archiveSeedOf(world),
  };
}

function archiveSeedOf(world: FakeWorld) {
  return {
    seedArchiveState(repository: string, state: ArchiveState | null) {
      world.archives.set(repository, state);
    },
  };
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

/**
 * Whether an event is one the subscriber's filter names.
 * @param subscriber the subscriber whose filter is asked about
 * @param subscriber.filter the event kinds and the change the subscriber names
 * @param event the event asked about
 */
const isSubscribedTo = ({ filter }: Subscriber, event: CodeHostEvent): boolean => (filter.kinds?.includes(event.kind) ?? true) && (filter.ref === undefined || filter.ref.id === event.ref.id);
