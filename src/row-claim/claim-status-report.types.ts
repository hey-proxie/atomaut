import type { ClaimedRows, B4Ask } from "./claim-b4-eligibility.types.ts";
import type { ClaimedObjects, ClaimStatus } from "./claim-record-reading.types.ts";
import type { Tracker } from "./claim-runners-and-vocabulary.types.ts";
import type { SweepRow } from "../readings/sweep-window.types.ts";

/** The tracker a key names, or the refusal that says why no tracker has it. */
export type TrackerLookup = { ok: true; tracker: Tracker; } | { ok: false; reason: string; };

/** A claimed row's facts as its status is printed: its number, title, claim status, body and the branch and worktree it recorded. */
export type TrackerStatusInputs = { issueNumber: number; title: string; status: ClaimStatus; body: string | null; recorded: ClaimedObjects; };

/** An unclaimed row as it is printed: its number, title and who filed it. */
export type UnclaimedRow = { issueNumber: number; title: string; filedBy: string; };

/** The facts of a row's status: its title and claim status. */
export type StatusFacts = { title: string; status: ClaimStatus; };

/** The body of a row, `null` on a failed lookup, and the branch and worktree its claim recorded. */
export type StatusRecord = { body: string | null; recorded: ClaimedObjects; };

/** A claimed row as its line is printed: the subject, title, who filed it, its claim status and what it recorded. */
export type ClaimedRowPrint = { subject: string; title: string; filedBy: string; status: ClaimStatus; recorded: ClaimedObjects; };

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
export type ClaimedB4Row = { issueNumber: number; openPrs: { closes?: number[] | number | null; }[]; };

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

/** What a failed spawn of a command says on the way out: its output, its error output and its status. */
export type SpawnFailure = { stdout?: string; stderr?: string; status?: number; };
