// @ts-check
/**
 * The fake's reads of a workflow run and of its artifacts.
 */

import type { CodeHost } from "../../contracts/code-host.types.ts";
import type { JobLine } from "../../contracts/code-host/ci.types.ts";
import type { FakeCiRuns } from "../repository/code-host-fake-state.types.ts";

/**
 * The read of a workflow run over what a test seeded.
 * @param state what the test seeded for the workflow runs
 * @param calls where each read is recorded
 */
export function ciRunsOf(state: FakeCiRuns, calls: string[]): Required<Pick<CodeHost, "readCiRun">> {
  return {
    async readCiRun(repository, runId) {
      const key = `${repository}#${runId}`;
      calls.push(`readCiRun ${key}`);
      state.asked.push(key);
      return state.runs.get(key) ?? null;
    },
  };
}

/**
 * The read of an organisation's job line (contract 5.19) over what a test seeded, by organisation: null for one it did not seed.
 * @param lines what the test seeded
 * @param calls where each read is recorded
 */
export function jobLineReadsOf(lines: ReadonlyMap<string, JobLine | null>, calls: string[]): Required<Pick<CodeHost, "readJobLine">> {
  return {
    async readJobLine(organisation) {
      calls.push(`readJobLine ${organisation}`);
      return lines.get(organisation) ?? null;
    },
  };
}

/**
 * The read of a run's artifacts over what a test seeded: null for a run that was not seeded.
 * @param state the runs and artifacts a test seeded
 * @param calls where each read is recorded
 * @returns the fake's artifact read
 */
export function runArtifactsOf(state: FakeCiRuns, calls: string[]): Required<Pick<CodeHost, "readRunArtifacts">> {
  return {
    async readRunArtifacts(repository, runId, name) {
      const key = `${repository}#${runId}`;
      calls.push(`readRunArtifacts ${key} ${name}`);
      const named = (state.artifacts.get(key) ?? []).filter((artifact) => artifact.name === name);
      return state.runs.has(key) ? named.map(({ createdAt, expired }) => ({ createdAt, expired })) : null;
    },
  };
}
