import type { Run } from "../hand-fix-ledger/base-freshness.types.ts";

/**
 * one unit of work that reached `main`: a pull request with the commits it carried, or a commit nothing groups.
 */
export type Change = { key: string; number: number | null; title: string; at: string; author: string | null; actors: (string | null)[]; body: string | null };

/** A change that the ledger counts, with the mechanism that counted it. */
export type LedgerEntry = { key: string; number: number | null; title: string; at: string; humanAuthored: boolean; via: "derived" | "declared" | "both"; humans: string[]; declared: DeclaredFix[] };

/** A `Hand-fix:` declaration in a change's body: the rule it was made under and the gate it passed. */
export type DeclaredFix = { did: string, gate: string };

/** A time range a change is read from. */
export type DateRange = { from: Date; to: Date; };

/** The changes reader: a function from a time range to the changes in it. */
export type ChangeReader = (range: DateRange) => Change[];

/** The logins that differ from the defaults: the org's own logins and the automation logins. */
export type ChangeLists = { org?: readonly string[]; automation?: readonly string[]; };

/** Writes one line of text, such as stdout or a report. */
export type LineWriter = (text: string) => void;

/** A change the ledger excluded, with the reason the declaration gives. */
export type ExcludedChange = { key: string; kind: string; reason: string; };

/** A change the ledger could not judge, with the reason. */
export type UnreadChange = { key: string; why: string; };

/** A change counted by the ledger. */
export type CountedVerdict = { verdict: "counted"; entry: LedgerEntry; };

/** The rule and reason a declaration gives for excluding a change. */
export type ExclusionReason = { kind: string; reason: string; };

/** A change excluded by the ledger. */
export type ExcludedVerdict = { verdict: "excluded"; key: string; kind: string; reason: string; };

/** A change left unread by the ledger. */
export type UnreadVerdict = { verdict: "unread"; key: string; why: string; };

/** A change the ledger found clean. */
export type CleanVerdict = { verdict: "clean"; };

/** One change's verdict: counted, excluded, unread or clean. */
export type ChangeVerdict = CountedVerdict | ExcludedVerdict | UnreadVerdict | CleanVerdict;

/** The inputs of {@link recordHandReroutes}. */
export type RecordHandReroutesInput = { logPath: string; markerPath: string; now: number; read?: ChangeReader; report?: LineWriter; };

/** The inputs of the recording of one read, once the marker says it is due. */
export type RerouteRecording = { logPath: string; markerPath: string; now: number; read: ChangeReader; report: LineWriter; };

/** The inputs of {@link readLedger}. */
export type ReadLedgerInput = { read: ChangeReader; now?: Date; days?: number; lists?: ChangeLists; };

/** The inputs of cutting the two windows. */
export type WindowInput = { now: Date; days: number; };

/** The inputs of reading a change list, or the reason it could not be read. */
export type ChangesOrWhyInput = { read: ChangeReader; range: DateRange; };

/** The inputs of the reading of two windows. */
export type ReadingInput = { changes: Change[]; from: Date; mid: Date; to: Date; days: number; lists?: ChangeLists; };

/** The inputs of an unknown reading. */
export type RefusedReadingInput = { why: string; days: number; };

/** The inputs of counting one change as a hand fix. */
export type CountedVerdictInput = { change: Change; humans: string[]; handFixes: DeclaredFix[]; lists?: ChangeLists; };

/** The inputs of {@link gatherChanges}: the checkout, the git runner, the repository and the base ref. */
export type GatherChangesInput = { checkout?: string; git?: Run; repo?: string; base?: string; };

/** A merged pull request as the ledger reads it: its author, title and body. */
export type MergedPullRead = { author: string | null; title: string; body: string; };

/** A first-parent commit's sha, its parents and its subject line. */
export type ParentedCommit = { sha: string; parents: string[]; subject: string; };

/** A first-parent commit on `main`, with when it was committed. */
export type FirstParentCommit = ParentedCommit & { at: string; };

/** The inputs of recording one first-parent commit as a change. */
export type RecordCommitInput = { git: Run; commit: FirstParentCommit; prs: Map<number, MergedPullRead>; logins: Map<string, string | null>; changes: Map<string, Change>; };

/** The inputs of {@link main}: the command-line arguments, the changes reader, the clock and where the lines go. */
export type HandFixMainOptions = { argv?: string[]; read?: ChangeReader; now?: Date; out?: LineWriter; };
