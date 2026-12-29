// @ts-check
/**
 * The operations whose answers are GitHub's own, which the fake refuses by name instead of modelling.
 */

import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";

/**
 * A stand-in for an operation whose answer is GitHub's own shape: it throws, naming the operation. A core test cannot tell GitHub's answer from a seeded one, so a test that needs it runs against the GitHub plugin.
 * @param operation the name of the operation it stands in for
 */
export const unmodeled = (operation: string) => (): never => {
  throw new Error(`the fake rows do not model ${operation}: its answer is GitHub's own, so a test that needs it runs against the GitHub plugin's rows`);
};

export function unmodeledRunAnswers(): Pick<CodeHostRows, "approvalFactsOf" | "redRunOfHead" | "rerunFailedJobsOf" | "jobLogOf" | "testsFirstReadsOf"> {
  return {
    approvalFactsOf: unmodeled("approvalFactsOf"),
    redRunOfHead: unmodeled("redRunOfHead"),
    rerunFailedJobsOf: unmodeled("rerunFailedJobsOf"),
    jobLogOf: unmodeled("jobLogOf"),
    testsFirstReadsOf: unmodeled("testsFirstReadsOf"),
  };
}

export function unmodeledTextAnswers(): Pick<CodeHostRows, "pullTextOf" | "branchRefTextOf" | "addedFilesTextOf" | "fileAtTextOf" | "defaultBranchFileTextOf"> {
  return {
    pullTextOf: unmodeled("pullTextOf"),
    branchRefTextOf: unmodeled("branchRefTextOf"),
    addedFilesTextOf: unmodeled("addedFilesTextOf"),
    fileAtTextOf: unmodeled("fileAtTextOf"),
    defaultBranchFileTextOf: unmodeled("defaultBranchFileTextOf"),
  };
}
