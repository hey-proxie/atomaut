/** The gate's reads of pull requests, commits, checks and runs, and the executor's process, which a fake has none of. */

import type { CodeHostRows } from "../../../contracts/code-host-rows.types.ts";
import type { FakeRowsWorld } from "../../code-host-rows.ts";
import { isClosedUnmerged } from "../../pulls/pull-closed.ts";
import { answer } from "./gate-world.ts";

/**
 * The executor's process: a fake has no `gh` to start, so a core test of a gate read seeds the world, and a test of the process is the GitHub plugin's.
 * @param what the call that would start the process
 */
const noGh = (what: string) => (): never => {
  throw new Error(`the fake code host has no gh to start for ${what}: a core test of a gate read seeds the world, and a test of the process is the GitHub plugin's`);
};

/**
 * The reads of pull requests, commits, checks and runs the gate makes, and the executor's process, which a fake has none of.
 * @param world the world the reads read from
 */
export function pullOperations(world: FakeRowsWorld): Pick<CodeHostRows, "gateRun" | "runTogether" | "readRequiredContexts" | "mainTipOf" | "pullsOfBranch" | "newestMergedPulls" | "openPullListArgs" | "pullFileNamesOf" | "commitShasOf"
  | "compareDiffOf" | "failingCheckNamesAt" | "checkRunSummariesAt" | "mergeGroupRunsOf" | "jobsOfMergeGroupRun" | "actionsJobOf"> {
  return {
    ...gateSetupOperations(world),
    ...pullListingOperations(world),
    ...pullFileOperations(world),
    ...compareDiffOperation(world),
    ...failingChecksOperations(world),
    ...mergeGroupOperations(world),
    ...actionsJobOperation(world),
  };
}

function gateSetupOperations(world: FakeRowsWorld): Pick<CodeHostRows, "gateRun" | "runTogether" | "readRequiredContexts" | "mainTipOf"> {
  return {
    gateRun: noGh("the gate's executor"),
    runTogether: noGh("a batch of calls"),
    readRequiredContexts: () => (world.gate.requiredChecks !== null && world.gate.requiredChecks.length > 0
      ? { contexts: [...world.gate.requiredChecks] }
      : { contexts: null, diagnosis: "the fake code host's world lists no required checks." }),
    mainTipOf: () => world.gate.mainTip,
  };
}

function pullListingOperations(world: FakeRowsWorld): Pick<CodeHostRows, "pullsOfBranch" | "newestMergedPulls" | "openPullListArgs"> {
  return {
    pullsOfBranch: ({ branch, limit }) => world.pulls.values().filter((pull) => pull.headRefName === branch).toArray().slice(0, limit)
      .map((pull) => ({ number: pull.number, state: pull.merged ? "MERGED" : (isClosedUnmerged(pull) ? "CLOSED" : "OPEN") })),
    newestMergedPulls: () => world.pulls.values().filter((pull) => pull.merged && pull.mergedAt !== null).toArray().toSorted((a, b) => String(b.mergedAt).localeCompare(String(a.mergedAt))).slice(0, 100)
      .map((pull) => ({ number: pull.number, headRefName: pull.headRefName, mergedAt: String(pull.mergedAt), title: pull.title ?? `Pull ${pull.number}`, labels: pull.labels.map((name) => ({ name })) })),
    openPullListArgs: (limit, fields) => ["fake-open-pull-list", String(limit), fields],
  };
}

function pullFileOperations(world: FakeRowsWorld): Pick<CodeHostRows, "pullFileNamesOf" | "commitShasOf"> {
  return {
    pullFileNamesOf: ({ number }) => [...(pullOrThrow(world, number).files ?? [])],
    commitShasOf: ({ number }) => [...(pullOrThrow(world, number).commits ?? [])],
  };
}

function pullOrThrow(world: FakeRowsWorld, number: number) {
  const pull = world.pulls.get(number);
  if (pull === undefined) throw new Error(`the fake holds no pull request #${number}`);
  return pull;
}

function compareDiffOperation(world: FakeRowsWorld): Pick<CodeHostRows, "compareDiffOf"> {
  return {
    compareDiffOf: ({ base, head }) => {
      world.calls.push(`compareDiffOf ${base}...${head}`);
      const found = world.gate.diffs.get(`${base}...${head}`);
      if (found === undefined) throw new Error(`the fake holds no diff ${base}...${head}`);
      return answer(found);
    },
  };
}

function failingChecksOperations(world: FakeRowsWorld): Pick<CodeHostRows, "failingCheckNamesAt" | "checkRunSummariesAt"> {
  return {
    failingCheckNamesAt: ({ commit }) => {
      world.calls.push(`failingCheckNamesAt ${commit}`);
      return [...answer(world.gate.failingChecks.get(commit) ?? [])];
    },
    checkRunSummariesAt: ({ commit }) => [...answer(world.gate.checkSummaries.get(commit) ?? [])],
  };
}

function mergeGroupOperations(world: FakeRowsWorld): Pick<CodeHostRows, "mergeGroupRunsOf" | "jobsOfMergeGroupRun"> {
  return {
    mergeGroupRunsOf: ({ withConclusion }) => answer(world.gate.mergeGroupRuns).map(({ conclusion, ...run }) => (withConclusion ? { ...run, conclusion } : run)),
    jobsOfMergeGroupRun: ({ runId }) => {
      const found = world.gate.mergeGroupJobs.get(runId);
      if (found === undefined) throw new Error(`the fake holds no jobs of run ${runId}`);
      return [...answer(found)];
    },
  };
}

function actionsJobOperation(world: FakeRowsWorld): Pick<CodeHostRows, "actionsJobOf"> {
  return {
    actionsJobOf: ({ jobId }) => {
      world.calls.push(`actionsJobOf ${jobId}`);
      const found = world.gate.actionsJobs.get(jobId);
      if (found === undefined) throw new Error(`the fake holds no job ${jobId}`);
      return answer(found);
    },
  };
}
