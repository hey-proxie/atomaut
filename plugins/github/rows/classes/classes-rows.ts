import type { RowsHelpers } from "../../../../src/plugins/contracts/code-host-rows.ts";
import type { CodeHostRows } from "../../../../src/plugins/contracts/code-host-rows.ts";
import type { AnsweringRun, RunnerRequest } from "../../../../src/plugins/contracts/code-host-rows-facts.types.ts";
import type { RowsClasses } from "../../../../src/plugins/contracts/code-host-rows-classes.types.ts";
import type { RowsRunners } from "../index.ts";
import { changedFilesPageOf, fileSharedFailureRow, jobFailedStepOf, jobLogTextOf, jobOfCheckUrl, openPullBehindBy, pullMergedAtOf, recentRunsOf, redCheckOf, sharedFailureRowsOf, updatePullBranch } from "./class-ci-reads.ts";
import { closedClassRowsOf, closedRowsTitledOf, labelledRowsOf, mainCommitLoginsSince, mergedPullsSince, openRowsCarryingLabel } from "./class-row-reads.ts";
import { commentBodyOf, commentOnCheckoutRowByInput, postMarkedIssueComment } from "./class-comment-ops.ts";
import { readRowsByLabel } from "../row-lifecycle/rows-by-label.ts";
import { readMergedPullRequests } from "../row-lifecycle/rows-since.ts";

/** The operations of this section. */
export type ClassesRows = Pick<CodeHostRows, keyof RowsClasses>;

/**
 * The operations of this section, which throw when `gh` refuses: what a caller does with a refusal stays in core.
 * @param runners the runners of this code host; `withAnswer` makes one with a policy, when the host has one
 * @param helpers returns the shared helpers (the pool and the window cut), read each time an operation needs them
 */
export function classesRowsOf(runners: RowsRunners, helpers: () => RowsHelpers): ClassesRows {
  const byLabel: Parameters<typeof sharedFailureRowsOf>[0] = (ask) => readRowsByLabel(ask, helpers().pool);
  const sincing = () => ({ pool: helpers().pool, WindowCutShort: helpers().WindowCutShort });
  return {
    redCheckOf, recentRunsOf, jobOfCheckUrl, jobFailedStepOf, jobLogTextOf, changedFilesPageOf, pullMergedAtOf, openPullBehindBy, updatePullBranch, fileSharedFailureRow,
    sharedFailureRowsOf: (request) => sharedFailureRowsOf(byLabel, request),
    closedClassRowsOf, closedRowsTitledOf, labelledRowsOf: (request) => labelledRowsOf(byLabel, request),
    mainCommitLoginsSince, mergedPullsSince: (request) => mergedPullsSince((ask) => readMergedPullRequests(ask, sincing()), request),
    postMarkedIssueComment, commentBodyOf, openRowsCarryingLabel,
    commentOnCheckoutRowByInput: ({ number, body, cwd, timeoutMs }) => commentOnCheckoutRowByInput({ number, body, run: answeringRunnerOf(runners, { cwd, timeoutMs, echo: false }) }),
  };
}

function answeringRunnerOf(runners: RowsRunners, request: RunnerRequest): AnsweringRun {
  if (runners.withAnswer === undefined) throw new Error("this code host's rows were built with no runner of their own, so a runner with a policy cannot be made");
  return runners.withAnswer(request);
}
