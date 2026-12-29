/**
 * The fake code host's checks and review claims: the logs, reruns, cancels, past durations and progress of checks, and the claims a test seeded and the ones written.
 */
import type { CodeHost } from "../../contracts/code-host.types.ts";
import type { FakeChecksAndClaims } from "../repository/code-host-fake-state.types.ts";
import type { ChecksScope } from "./code-host-fake-checks.types.ts";

/**
 * The reads and writes of checks and review claims over what a test seeded.
 * @param state what the test seeded for the checks and claims
 * @param calls where each read and write is recorded
 */
export function checksAndClaimsOf(state: FakeChecksAndClaims, calls: string[]): Required<Pick<CodeHost, "readCheckLog" | "rerunFailedChecks" | "rerunRuns" | "runsInProgress" | "cancelRuns" | "readUsualDurations" | "readCheckProgress" | "readReviewClaims" | "writeReviewClaim">> {
  const scope: ChecksScope = { state, calls };
  return { ...checkReadsOf(scope), ...historyReadsOf(scope), ...rerunsOf(scope), ...runsInProgressOf(scope), ...cancelRunsOf(scope), ...claimReadsOf(scope), ...claimWritesOf(scope) };
}

function checkReadsOf({ state, calls }: ChecksScope): Required<Pick<CodeHost, "readCheckLog">> {
  return {
    async readCheckLog(detailsUrl) {
      calls.push(`readCheckLog ${detailsUrl}`);
      return state.logs.get(detailsUrl) ?? null;
    },
  };
}

function historyReadsOf({ state, calls }: ChecksScope): Required<Pick<CodeHost, "readUsualDurations" | "readCheckProgress">> {
  return {
    async readUsualDurations(detailsUrl) {
      calls.push(`readUsualDurations ${detailsUrl}`);
      return state.usualDurations.get(detailsUrl) ?? null;
    },
    async readCheckProgress(detailsUrl) {
      calls.push(`readCheckProgress ${detailsUrl}`);
      return state.checkProgress.get(detailsUrl) ?? null;
    },
  };
}

function rerunsOf(scope: ChecksScope): Required<Pick<CodeHost, "rerunFailedChecks" | "rerunRuns">> {
  return {
    rerunFailedChecks: rerunning(scope, "rerunFailedChecks", scope.state.reruns),
    rerunRuns: rerunning(scope, "rerunRuns", scope.state.runReruns),
  };
}

function rerunning({ state, calls }: ChecksScope, name: string, record: string[][]) {
  return async (detailsUrls: readonly string[]): Promise<string | null> => {
    calls.push(name);
    if (state.rerunRefusal !== null) return state.rerunRefusal;
    record.push([...detailsUrls]);
    return null;
  };
}

function runsInProgressOf({ state, calls }: ChecksScope): Required<Pick<CodeHost, "runsInProgress">> {
  return {
    async runsInProgress(detailsUrls, head) {
      calls.push("runsInProgress");
      state.inProgressAsked.push({ detailsUrls: [...detailsUrls], head });
      return state.runsInProgress;
    },
  };
}

function cancelRunsOf({ state, calls }: ChecksScope): Required<Pick<CodeHost, "cancelRuns">> {
  return {
    async cancelRuns(detailsUrls) {
      calls.push("cancelRuns");
      if (state.cancelRefusal !== null) return state.cancelRefusal;
      state.cancels.push([...detailsUrls]);
      return null;
    },
  };
}

function claimReadsOf({ state, calls }: ChecksScope): Required<Pick<CodeHost, "readReviewClaims">> {
  return {
    async readReviewClaims(repository, head) {
      calls.push(`readReviewClaims ${repository} ${head}`);
      return state.claimReadRefusal === null ? { entries: [...(state.claims.get(claimKeyOf(repository, head)) ?? [])] } : { unreadable: state.claimReadRefusal };
    },
  };
}

function claimWritesOf({ state, calls }: ChecksScope): Required<Pick<CodeHost, "writeReviewClaim">> {
  return {
    async writeReviewClaim({ repository, head, description, environment }) {
      calls.push(`writeReviewClaim ${repository} ${head}`);
      if (state.claimWriteRefusal !== null) return state.claimWriteRefusal;
      return recordClaimOf(state, { repository, head, description, environment });
    },
  };
}

function recordClaimOf(state: FakeChecksAndClaims, claim: FakeChecksAndClaims["claimWrites"][number]): null {
  state.claimWrites.push(claim);
  const entries = state.claims.get(claimKeyOf(claim.repository, claim.head)) ?? [];
  entries.push({ id: entries.length + 1, description: claim.description, created: state.now() });
  state.claims.set(claimKeyOf(claim.repository, claim.head), entries);
  return null;
}

function claimKeyOf(repository: string, head: string): string {
  return `${repository}@${head}`;
}
