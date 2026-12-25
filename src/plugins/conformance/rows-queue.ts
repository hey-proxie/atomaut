// @ts-check
import type { CodeHostRows } from "../contracts/code-host-rows.types.ts";
import type { RowsQueue } from "../contracts/code-host-rows-queue.types.ts";
import { expect } from "./suite.ts";
import type { Conditional } from "./suite.types.ts";
import { refused, doesThrow, withRunRows } from "./rows-support.ts";
import type { DeferredCallTable, Subject } from "./rows-support.types.ts";
import type { Repository } from "./rows-queue.types.ts";

/** The operations of this section, each a function of the rows. */
export const QUEUE_OPERATIONS = ["mainShaOf", "checkRunTotalOf", "dispatchWorkflow", "checkoutWorkflowRunsOf", "openMainPullRollupsOf", "workflowRunsOnMain", "trunkRunsOf", "annotationsOfCheckRun", "originPullOfCommit",
  "openPullRowsOf", "pullQueueStatesOf", "checkRunBriefsOf", "apiBudgetOf"] as const satisfies readonly (keyof RowsQueue & keyof CodeHostRows)[];


function refusedQueueReads(rows: CodeHostRows, repository: Repository): DeferredCallTable {
  return {
    mainShaOf: () => rows.mainShaOf({ repo: repository, run: refused }), checkRunTotalOf: () => rows.checkRunTotalOf({ repo: repository, sha: "a".repeat(40), run: refused }),
    checkoutWorkflowRunsOf: () => rows.checkoutWorkflowRunsOf({ workflow: "w.yml", limit: 10, run: refused }), openMainPullRollupsOf: () => rows.openMainPullRollupsOf({ repo: repository, run: refused }),
    workflowRunsOnMain: () => rows.workflowRunsOnMain({ repo: repository, workflow: "w.yml", perPage: 10, run: refused }), trunkRunsOf: () => rows.trunkRunsOf({ repo: repository, workflow: "w.yml", eventFilter: null, run: refused }),
    annotationsOfCheckRun: () => rows.annotationsOfCheckRun({ repo: repository, checkRunId: 1, run: refused }), originPullOfCommit: () => rows.originPullOfCommit({ repo: repository, sha: "a".repeat(40), run: refused }),
    openPullRowsOf: () => rows.openPullRowsOf({ repo: repository, run: refused }), pullQueueStatesOf: () => rows.pullQueueStatesOf({ repo: repository, run: refused }),
    checkRunBriefsOf: () => rows.checkRunBriefsOf({ repo: repository, sha: "a".repeat(40), run: refused }),
  };
}

/** The checks of this section: a refused read throws or answers null, a refused write throws. Each is `withRunRows(...)` or `withRows(...)` of `rows-support.ts`. */
export const QUEUE_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "a read the rows could not make for the trunk, the queue table and the red-trunk reading throws, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository: repository } = probe;
    const reads = refusedQueueReads(rows, repository);
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
    expect(rows.apiBudgetOf({ repo: repository, run: refused }) === null, "a budget that could not be read is null: null is never 'nothing is left'");
  }),
  "a write the rows could not make for the trunk sweep throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    expect(doesThrow(() => rows.dispatchWorkflow({ repo: probe.repository, workflow: "w.yml", run: refused })), "dispatchWorkflow must throw when the dispatch is refused");
  }),
};
