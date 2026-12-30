import type { BuildRow } from "../close-rows-for-merged-pr/verify-row.types.ts";
import type { DeclaredRow } from "../plugins/contracts/code-host-rows-closing.types.ts";

/** A merged pull request's closing references, read in one lookup: its rows with their labels, their build rows, and the merge facts. */
export type ClosingRead = { issues: DeclaredRow[]; builds: Map<number, BuildRow | null>; sha: string; prMergedAt: string | null; headRefName: string | null; prBody: string; };

/** A closing reference's row with its build row, as the verify row is filed from. */
export type ClosingRowBuild = { number: number; build: BuildRow | null; };
