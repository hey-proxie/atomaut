import type { Run } from "./code-host-reads.types.ts";
import type { RowReference } from "./closed-rows.types.ts";

/** The verdict of the blocker check when a closed row has open blockers: the blocker numbers and the sentence that says so. */
export type OpenBlockerVerdict = { kind: "open-blocker"; why: string; blockers: number[]; };

/** The verdict of the blocker check: clear, an open blocker, or a row that cannot be read. */
export type BlockerVerdict = { kind: "clear"; } | OpenBlockerVerdict | { kind: "cannot-ask"; why: string; };

/** What {@link blockerVerdict} is given: the PR's repository, its body, and the caller's `gh` runner. */
export type BlockerVerdictOptions = { repo: string; prBody: string | null | undefined; run?: Run; };

/** What reading the closed rows is given: the repository, the PR body, and the caller's `gh` runner. */
export type ClosingRowsOptions = { repo: string; prBody: string; run?: Run; };

/** The result of reading one closed row's open blockers: the numbers, or `null` with the failure that stopped the read. */
export type OpenBlockerReading = { open: number[] | null; failure: string | null; };

/** What reading one closed row's open blockers is given: the row, and the caller's `gh` runner. */
export type ReadOpenBlockersOptions = { row: RowReference; run?: Run; };

/** A closing row whose open blockers were read and are not empty: the row, and its open blocker numbers. */
export type BlockedReading = { row: RowReference; open: number[]; failure: string | null; };
