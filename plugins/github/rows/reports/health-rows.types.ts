import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of a read of the repositories a team of an organisation reaches: the organisation, the team's slug, and the executor that asks. */
export type TeamRepositoriesArguments = { org: string; team: string; run: RowsRun };

/** The arguments of a read of the newest items of a repository, how many to read, and the executor that asks. */
export type RepositoryWindowArguments = { repo: string; window: number; run: RowsRun };

/** The arguments of a read of the jobs of one workflow run: the run, how many per page, the shape to print, and the executor that asks. */
export type ReleaseJobsArguments = { repo: string; runId: number; window: number; shape: "named" | "failed"; run: RowsRun };
