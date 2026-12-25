import { execFileSync } from "node:child_process";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";

export { EXIT, DRAIN_MARKER, draining, isGateProcess } from "./read-memo-and-exit/tick-exit-and-drain.ts";
export { GH_READ_TIMEOUT_MS, ghCallName, ghWithin, holdTickBudget, inRepository, repositoryNow } from "./read-memo-and-exit/gh-spawn.ts";
export { readMemo, READ_MEMO_MAX_BYTES, holdReadMemo, releaseReadMemo, readMemoReading, forgetReads, readOnlyGh } from "./read-memo-and-exit/read-memo.ts";
export { defaultRun, isGhRun, isAmbientRun, capturingStderr, standingFor } from "./read-memo-and-exit/gh-runs.ts";
export { releaseBehindNow } from "./read-memo-and-exit/release-behind-reads.ts";
export { BATCH_MAX_CALLS, BATCH_OUTER_GRACE_MS, readWithFirstWaveTogether, runBatch } from "./read-memo-and-exit/first-wave-batch.ts";
export { OPEN_ROWS_LIMIT, conditionalOpenRows, readOpenRowsAsListed } from "./read-memo-and-exit/open-rows-reads.ts";
export { OPEN_PRS_FIRST_PAGE, OPEN_PRS_LIMIT, withChecksPending } from "./read-memo-and-exit/open-pr-listing.ts";
export { readPrs, TICK_SCOPES_ENV, MAX_UNCHANGED_SECONDS } from "./read-memo-and-exit/open-pr-reads.ts";
export type { ConditionalReads } from "./read-memo-and-exit/conditional-reads.types.ts";
export { ghAskWithin, useConditionalSource, conditionalFor, restReadsOfTick } from "./read-memo-and-exit/conditional-reads.ts";
export { KEPT_READ_MAX_AGE_MS } from "./read-memo-and-exit/kept-reads-store.ts";
export { KEPT_ANSWERS_MAX_AGE_MS, keptClosedAnswers } from "./read-memo-and-exit/closed-answers-kept.ts";
export { withPagedFiles } from "./read-memo-and-exit/paged-pr-files.ts";
export { GH_READS, GIT_READS } from "./read-memo-and-exit/gh-reads-table.ts";

/**
 * Every `git` spawn in this file, stripped of the `GIT_*` redirects git exports into a hook environment.
 * `git-environment.ts`'s header records the incident: fifteen commits landed in the wrong checkout because an
 * inherited `GIT_DIR` beat `cwd`. This tick runs under systemd, where the environment is not one a
 * person typed and is therefore not one anybody has looked at.
 * @param command the program to run, `git` for every caller in this file
 * @param commandArguments the program's arguments
 */
export const defaultSpawn = (command: string, commandArguments: string[]) => execFileSync(command, commandArguments, { encoding: "utf8", env: sandboxGitEnvironment() });
