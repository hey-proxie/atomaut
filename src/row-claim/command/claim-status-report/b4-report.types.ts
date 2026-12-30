import type { SweepRow } from "../../../readings/sweep-window.types.ts";
import type { B4Ask, ClaimedRows, PrClosesReading } from "../../overlap/claim-b4-eligibility.types.ts";

/** The reads `check`'s B4 report makes; each is optional, and a test supplies what it drives. */
export type B4Reads = {
  write?: (text: string) => void;
  repo?: string;
  mine?: (issueNumber: number, where?: { repo?: string; }) => string[] | null;
  others?: (where?: { trackerRepo?: string; }) => { number: number; files: string[]; changedFiles: number; closes?: number[]; }[] | null;
  claimed?: (where?: { repo?: string; }) => { number: number; files: string[]; blockedBy: number[]; }[] | null;
  sweeps?: (where?: { repo?: string; }) => SweepRow[] | null;
  chairmanRows?: (where?: { repo?: string; }) => ReadonlySet<number> | null;
  emergencyRows?: (where?: { repo?: string; }) => ReadonlyMap<number, string> | null;
};

/** The open pull request B4 reads: its number, its files, how many files it changes, the rows it closes, and the tracker it is in. */
export type OtherPr = { number: number; files: string[]; changedFiles: number; closes?: number[]; repo?: string; repoKey?: string; };

/** The inputs of the claimed-row half of B4: the row, its Region files, the open pull requests, and the reads made for them. */
export type ClaimedHalfInputs = { issueNumber: number; myFiles: string[]; otherPrs: NonNullable<B4Ask["otherPrFiles"]>; dependencies: B4Reads; };

/** The row a claimed-row sentence is about: its number, and the open pull requests its Region verdict reads. */
export type ClaimedB4Row = { issueNumber: number; openPrs: PrClosesReading[]; };

/** The reads of B4's claimed-row half: the claimed rows, and the sweep windows read for them. */
export type ClaimedReads = { claimed: ClaimedRows | null; sweeps: SweepRow[] | null; };

/** Reads the rows a chairman labelled. */
export type ChairmanRowsRead = () => ReadonlySet<number> | null;

/** Reads the rows whose emergency the gate honours. */
export type EmergencyRowsRead = () => ReadonlyMap<number, string> | null;

/** The inputs of a chairman yield: the Region files, the row, the open pull requests, the reads, and the two lists read for it. */
export type ChairmanYieldInputs = { myFiles: string[]; issueNumber: number; openPrs: NonNullable<B4Ask["otherPrFiles"]>; reads: ClaimedReads; repo?: string; chairmanRows: ChairmanRowsRead; emergencyRows: EmergencyRowsRead; };

/** The reads `emergencyRowsOf` is given, each optional. */
export type EmergencyRowsDependencies = { repo?: string; mine?: unknown; others?: unknown; claimed?: unknown; chairmanRows?: unknown; emergencyRows?: (where?: { repo?: string; }) => ReadonlyMap<number, string> | null; };

/** The reads `chairmanRowsOf` is given, each optional. */
export type ChairmanRowsDependencies = { repo?: string; mine?: unknown; others?: unknown; claimed?: unknown; chairmanRows?: (where?: { repo?: string; }) => ReadonlySet<number> | null; };

/** The reads `readClaimedHalf` is given, each optional. */
export type ClaimedHalfDependencies = { repo?: string; claimed?: (where?: { repo?: string; }) => ClaimedRows | null; sweeps?: (where?: { repo?: string; }) => SweepRow[] | null; };
