import type { RowsRun } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { fileOverlapReason } from "./file-overlap-rule.ts";

/** A `gh` run that takes its arguments and returns what it printed. */
export type GhRunner = (arguments_: string[]) => string;

/** A code repository B4 reads, by the key the project names it with, and the repository itself. */
export type B4Repository = { key: string; repo: string; };

/** The reads a session's eligibility check makes: the run they are handed, the tracker, its code repositories, and the branch `--adopt` re-stamps. */
export type EligibilityDependencies = { ghRun?: RowsRun; repo?: string; repos?: readonly B4Repository[]; adoptedBranch?: string; };

/** The run and the tracker that the reads before B4 are made with. */
export type HeldBeforeB4Reads = { run: RowsRun; repo: string; };

/** The run and the tracker that a read of the tracker's rows is made with. */
export type TrackerReads = { run: GhRunner; repo: string; };

/** A holder a priority row was let past. `repo` is set for a pull request in a repository other than the first. */
export type WalkedPast = { kind: "row" | "pr"; number: number; repo?: string; };

/** A B4 verdict and the holders a priority row was let past. `emergency` is the incident its `priority:emergency` yield was for, else `null`. */
export type YieldVerdict = { reason: string | null; walked: WalkedPast[]; emergency: string | null; };

/** A claimed row with its Region and the rows it is blocked by. */
export type ClaimedRegion = { number: number; files: string[]; blockedBy: number[]; };

/** Every `in-progress` row with a Region, as B4 reads them. */
export type ClaimedRows = ClaimedRegion[];

/** The inputs of B4's halves. `made` is set for `check`, which asks the same questions of the reads it already made and writes nothing; the claim reads its own. */
export type B4Ask = {
  myFiles: string[] | null; otherPrFiles: Parameters<typeof fileOverlapReason>[1] | null; issueNumber: number; adoptedBranch?: string;
  run: GhRunner; repo: string; repos?: readonly B4Repository[];
  made?: { claimed: ClaimedRows | null; sweepFreeze: (myFiles: string[]) => string | null; chairmanRows: () => ReadonlySet<number> | null;
    emergencyRows: () => ReadonlyMap<number, string> | null; };
};

/** The closes of a listed pull request: the rows it says it closes, as a list, or a bare number in the hand-run fixtures. */
export type PrClosesReading = { closes?: number[] | number; };

/** The arguments of the B4 open pull request overlap: the reads it is asked with, and the holders it is limited to. */
export type OpenPrOverlapOptions = { ask: B4Ask; only?: ReadonlySet<number>; };

/** A label on a row, as the gate's label read gives it. */
export type LabelNode = { name: string; };

/** The options of the claimed-regions check: the row, its open pull requests, the reads, and the holders it is limited to. */
export type ClaimedRegionsOptions = { issueNumber: number; openPrs: PrClosesReading[]; run: GhRunner; repo: string; repos?: readonly B4Repository[]; only?: ReadonlySet<number>; made?: B4Ask["made"]; };

/** The row and the open pull requests the claimed-regions verdict is asked about. */
export type ClaimedRegionsVerdictWhere = { issueNumber: number; openPrs: PrClosesReading[]; };
