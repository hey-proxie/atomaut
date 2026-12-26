// @ts-check
import type { GuardCheckRun } from "../../contracts/code-host-rows.ts";
import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import type { CheckRunBrief, RowsQueue } from "../../contracts/code-host-rows-queue.types.ts";
import { mergeOperations } from "./code-host-merge.ts";
import type { FakeRowPull, FakeRowsWorld } from "../code-host-rows-world/index.types.ts";
import type { FakeQueue, GhFailure } from "./code-host-queue.types.ts";
import { isClosedUnmerged } from "./pull-closed.ts";

export const emptyQueue = (): FakeQueue => ({ mainSha: null, checkRunTotals: new Map(), checks: new Map(), trunkRuns: new Map(), annotations: new Map(), originPulls: new Map(), checkoutRuns: new Map(), runsOnMain: new Map(),
  budget: null, dispatched: [], dispatchRefusal: null, onDispatch: null });

/**
 * The key a workflow's runs are seeded under in {@link FakeQueue.trunkRuns}.
 * @param repository the repository, as `owner/name`
 * @param workflow the workflow file
 * @param eventFilter the event the runs are filtered by, or none
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- the filter is typed null for "no filter", and a default would not replace that null
export const trunkRunsKey = (repository: string, workflow: string, eventFilter: string | null): string => `${repository} ${workflow} ${eventFilter ?? ""}`;

/**
 * What `gh` throws for a call GitHub answers 404 to, in the words `gh` prints them: the status is in the message and in `stderr`.
 * @param what the call that was asked, in words
 */
export const notFound = (what: string): Error & GhFailure => Object.assign(new Error(`Command failed: gh api ${what}\ngh: Not Found (HTTP 404)\n`), { status: 1, stderr: "gh: Not Found (HTTP 404)\n" });

const answer = <T>(found: T | Error): T => {
  if (Error.isError(found)) throw found;
  return found;
};

const isOpen = (pull: FakeRowPull): boolean => !pull.merged && !isClosedUnmerged(pull);

const openPulls = (world: FakeRowsWorld): FakeRowPull[] => world.pulls.values().filter(isOpen).toArray();

/** When auto-merge was requested, as the listings carry it. */
const ENABLED_AT = "2026-01-01T00:00:00Z";

const queueEntryOf = (world: FakeRowsWorld, number: number) => {
  if (Error.isError(world.queue.entries)) throw world.queue.entries;
  return world.queue.entries.find((entry) => entry.pull === number);
};

const briefOf = (run: GuardCheckRun): CheckRunBrief => ({ name: run.name, conclusion: run.conclusion, completedAt: run.completedAt });

export function queueOperations(world: FakeRowsWorld): Pick<CodeHostRows, keyof RowsQueue> {
  return { ...trunkOperations(world), ...redTrunkOperations(world), ...tableOperations(world) };
}

/**
 * The reads of the queue table: the open pull requests, their queue seats and a commit's check runs, and the budget.
 * @param world the world the table reads from
 */
function tableOperations(world: FakeRowsWorld): Pick<CodeHostRows, "openMainPullRollupsOf" | "openPullRowsOf" | "pullQueueStatesOf" | "checkRunBriefsOf" | "apiBudgetOf"> {
  return {
    ...pullRollupOperation(world),
    ...openPullRowOperation(world),
    ...queueStateOperation(world),
    ...checkRunBriefOperations(world),
  };
}

function pullRollupOperation(world: FakeRowsWorld): Pick<CodeHostRows, "openMainPullRollupsOf"> {
  return {
    openMainPullRollupsOf: () => {
      const queued = new Map(mergeOperations(world).openPullsForQueue({}).map((read) => [read.number, read]));
      return openPulls(world).filter((pull) => (pull.baseRefName ?? "main") === "main").slice(0, 100).map((pull) => ({ ...queued.get(pull.number), headRefOid: pull.headRefOid ?? `head-${pull.number}`,
        autoMergeRequest: pull.armed ? { enabledAt: ENABLED_AT } : null }));
    },
  };
}

function openPullRowOperation(world: FakeRowsWorld): Pick<CodeHostRows, "openPullRowsOf"> {
  return {
    openPullRowsOf: () => {
      world.calls.push("openPullRowsOf");
      return openPulls(world).slice(0, 100).map((pull) => ({ number: pull.number, headRefName: pull.headRefName, headRefOid: pull.headRefOid ?? `head-${pull.number}`, updatedAt: pull.updatedAt ?? pull.createdAt,
        draft: pull.isDraft, labels: [...pull.labels], auto_merge: pull.armed ? { merge_method: "merge" } : null }));
    },
  };
}

function queueStateOperation(world: FakeRowsWorld): Pick<CodeHostRows, "pullQueueStatesOf"> {
  return {
    pullQueueStatesOf: () => {
      world.calls.push("pullQueueStatesOf");
      return openPulls(world).slice(0, 100).map((pull) => {
        const entry = queueEntryOf(world, pull.number);
        return { number: pull.number, autoMergeRequest: pull.armed ? { enabledAt: ENABLED_AT } : null, mergeQueueEntry: entry === undefined ? null : { state: entry.state, position: entry.position } };
      });
    },
  };
}

function checkRunBriefOperations(world: FakeRowsWorld): Pick<CodeHostRows, "checkRunBriefsOf" | "apiBudgetOf"> {
  const { queue } = world.tail;
  return {
    checkRunBriefsOf: ({ sha }) => {
      world.calls.push(`checkRunBriefsOf ${sha}`);
      const seeded = queue.checks.get(sha);
      if (seeded !== undefined) return [...answer(seeded)];
      return world.pulls.values().find((pull) => pull.headRefOid === sha)?.checkRuns?.map(briefOf) ?? [];
    },
    apiBudgetOf: () => queue.budget,
  };
}

/**
 * The reads of the red-trunk reading: the runs by event, the annotations of a check run and the pull request a commit came from. The runs of a workflow the world was never seeded for answer GitHub's own 404, since such a workflow does not exist.
 * @param world the world the reads read from
 */
function redTrunkOperations(world: FakeRowsWorld): Pick<CodeHostRows, "trunkRunsOf" | "annotationsOfCheckRun" | "originPullOfCommit"> {
  return {
    ...trunkRunReadOperation(world),
    ...annotationsOperation(world),
    ...originPullOperation(world),
  };
}

function trunkRunReadOperation(world: FakeRowsWorld): Pick<CodeHostRows, "trunkRunsOf"> {
  const { queue } = world.tail;
  return {
    trunkRunsOf: ({ repo: repository, workflow, eventFilter }) => {
      world.calls.push(`trunkRunsOf ${repository} ${workflow} ${eventFilter ?? ""}`.trimEnd());
      const found = queue.trunkRuns.get(trunkRunsKey(repository, workflow, eventFilter));
      if (found === undefined) throw notFound(`--method GET repos/${repository}/actions/workflows/${workflow}/runs`);
      const runs = answer(found);
      return runs === null ? null : [...runs];
    },
  };
}

function annotationsOperation(world: FakeRowsWorld): Pick<CodeHostRows, "annotationsOfCheckRun"> {
  const { queue } = world.tail;
  return {
    annotationsOfCheckRun: ({ repo: repository, checkRunId }) => {
      world.calls.push(`annotationsOfCheckRun ${repository} ${checkRunId}`);
      const annotations = answer(queue.annotations.get(String(checkRunId)) ?? []);
      return annotations === null ? null : [...annotations];
    },
  };
}

function originPullOperation(world: FakeRowsWorld): Pick<CodeHostRows, "originPullOfCommit"> {
  const { queue } = world.tail;
  return {
    originPullOfCommit: ({ repo: repository, sha }) => {
      world.calls.push(`originPullOfCommit ${repository} ${sha}`);
      return answer(queue.originPulls.get(sha) ?? null);
    },
  };
}

/**
 * The operations of the trunk, the commits and the sweep.
 * @param world the world the operations read and write
 */
function trunkOperations(world: FakeRowsWorld): Pick<CodeHostRows, "mainShaOf" | "checkRunTotalOf" | "dispatchWorkflow" | "checkoutWorkflowRunsOf" | "workflowRunsOnMain"> {
  return {
    ...mainShaOperations(world),
    ...dispatchOperation(world),
    ...checkoutRunsOperation(world),
    ...mainRunsOperation(world),
  };
}

function mainShaOperations(world: FakeRowsWorld): Pick<CodeHostRows, "mainShaOf" | "checkRunTotalOf"> {
  const { queue } = world.tail;
  return {
    mainShaOf: () => {
      const sha = answer(queue.mainSha);
      if (sha === null) throw new Error("the fake holds no tip of main: seed world.tail.queue.mainSha");
      return sha;
    },
    checkRunTotalOf: ({ sha }) => answer(queue.checkRunTotals.get(sha) ?? 0),
  };
}

function dispatchOperation(world: FakeRowsWorld): Pick<CodeHostRows, "dispatchWorkflow"> {
  const { queue } = world.tail;
  return {
    dispatchWorkflow: ({ repo: repository, workflow }) => {
      world.calls.push(`dispatchWorkflow ${repository} ${workflow}`);
      queue.onDispatch?.(workflow);
      if (queue.dispatchRefusal !== null) throw new Error(queue.dispatchRefusal);
      queue.dispatched.push(workflow);
    },
  };
}

function checkoutRunsOperation(world: FakeRowsWorld): Pick<CodeHostRows, "checkoutWorkflowRunsOf"> {
  const { queue } = world.tail;
  return {
    checkoutWorkflowRunsOf: ({ workflow }) => {
      const runs = answer(queue.checkoutRuns.get(workflow) ?? []);
      return runs === null ? null : [...runs];
    },
  };
}

function mainRunsOperation(world: FakeRowsWorld): Pick<CodeHostRows, "workflowRunsOnMain"> {
  const { queue } = world.tail;
  return {
    workflowRunsOnMain: ({ workflow, perPage }) => {
      const runs = workflow === "trunk.yml" ? world.trunkRuns : answer(queue.runsOnMain.get(workflow) ?? []);
      return runs.slice(0, perPage);
    },
  };
}
