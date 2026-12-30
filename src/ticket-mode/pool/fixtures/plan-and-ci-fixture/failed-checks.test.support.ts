/** Red checks, the logs of their failed jobs, and a code host that holds them. */

import { at } from "../run-setup-fixture.test.support.ts";
import type { World } from "../run-setup-fixture.types.ts";
import type { BranchUpdatesAsked, WithCi } from "./failed-checks.test.support.types.ts";

export const SECOND_HEAD = `5e6f7a8b${"0".repeat(32)}`;
export const jobPage = (id: number) => `https://github.com/x/nbl-ui-netbox/actions/runs/${id * 10}/job/${id}`;
export const redCheck = (name: string, id: number, minute = 400) => ({ __typename: "CheckRun", name, conclusion: "FAILURE", completedAt: at(minute), detailsUrl: jobPage(id), isRequired: false });
export const stamped = (lines: string[]) => lines.map((line) => `2026-10-20T10:00:00.1234567Z ${line}`).join("\n");
/** The log of a job whose test failed: the runner's noise, the failing test, and the exit code every failed step ends on. */
export const TEST_FAILED = stamped(["##[group]Run npm test", "npm warn deprecated left-pad@1.0.0", "not ok 3 - git spawn classification", "AssertionError: expected 1 to equal 2", "##[error]Process completed with exit code 1."]);
export const RUNNER_LOST = stamped(["Run npm test", "##[error]The hosted runner lost communication with the server.", "##[error]Process completed with exit code 143."]);

/**
 * A world whose code host holds the log of an Actions job from `logs` (by job id; any other job's log cannot be read), and records each read of a log (`logReads`, by job id) and each rerun it was asked for (`reruns`, the pages of the checks), which `rerunRefusal` makes the code host refuse.
 * @param base the world the code host is part of
 * @param logs the log of each Actions job, by job id
 * @param rerunRefusal the refusal the code host gives each rerun, or none
 */
export function withCi(base: World, logs: Record<number, string>, rerunRefusal: string | null = null): WithCi {
  for (const [id, text] of Object.entries(logs)) base.host.checksAndClaims.logs.set(jobPage(Number(id)), text);
  base.host.refuseReruns(rerunRefusal);
  const { checksAndClaims, calls } = base.host;
  return {
    ...base,
    get reruns() { return checksAndClaims.reruns; },
    get logReads() { return calls.flatMap((call) => { const job = /^readCheckLog .*\/job\/(\d+)$/.exec(call); return job === null ? [] : [Number(job[1])]; }); },
  };
}
export const asked = (ci: BranchUpdatesAsked) => ci.host.branchUpdates.asked.map(({ url, expectedHead }) => [url, expectedHead]);
