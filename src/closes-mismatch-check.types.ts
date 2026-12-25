import type { ClosesDeclaration } from "./acceptance-commands/command-classes-and-declarations.ts";
import type { extractClosesDeclaration } from "./acceptance-commands/acceptance-report-and-closure.ts";
import type { lookupRecentClosesPrs } from "./merge-guard/lookups.ts";
import type { ClaimedBranchReads, ClaimedRow, ClaimedRows, PrHead } from "./closes-mismatch/claimed-branch-reads.types.ts";
import type { ConsumerFileReader } from "./closes-mismatch/consumer-declaration-check.types.ts";
import type { trackerReposFor } from "./closes-mismatch/claimed-branch-reads.ts";

/** A verdict of the mismatch check: passed, refused with reasons, or not asked, with the reason it could not be. */
export type MismatchReport = { ok: true } | { ok: false, reasons: string[] } | { ok: null, reason: string };

/** A closing reference GitHub resolved: a bare number of the PR's own repository, or a row of a named one. */
export type ResolvedIssue = number | { repo?: string, number: number };

/** A recent sibling pull request that declares a `Closes`, with the numbers GitHub resolved for it. */
export type ClosesSibling = { number: number, resolved: number[] };

/** The verdict of the third direction, the claimed-branch comparison: passed with a note, refused with reasons, or not asked. */
export type ClaimedBranchReport =
  | { ok: true, note: string | null }
  | { ok: false, reasons: string[] }
  | { ok: null, reason: string };

/** Every read the whole comparison makes, so the CLI and the host gate hand it the same questions answered through their own `gh`. */
export type ClosesFacts = {
  /** The PR's closing references as GitHub resolved them, `null` when the read failed. */
  resolved: () => ResolvedIssue[] | null;
  claimed: ClaimedBranchReads;
  /** The acceptance text the consumer-declaration comparison reads, or `text: null` and the line naming why not. */
  acceptance: () => { text: string | null; named: string; };
  consumerFile: ConsumerFileReader;
  recent: () => ReturnType<typeof lookupRecentClosesPrs>;
};

/** A row by its repository and number. */
export type RowKey = { repo: string; number: number; };

/** A row a body declares, with whether the declaration named it without a repository. */
export type DeclaredKey = RowKey & { bare: boolean; };

/** The options `closesVerdictOf` takes: the repository the pull request is in, and the reads. */
export type ClosesVerdictOptions = { prRepo: string; facts: ClosesFacts; };

/** The exit and the lines of a verdict that may refuse (1), or could not ask (2). */
export type ClosesVerdict = { exit: 0 | 1 | 2; lines: string[]; };

/** The verdict of a check that is skipped: it exits 0 and prints the reason. */
export type SkippedVerdict = { exit: 0; lines: string[]; };

/** The exit and lines of a direction that may refuse (1), with the consumer's pass lines held back to print after the verdict. */
export type EarlierDirections = { exit: 0 | 1; lines: string[]; heldNotes: string[]; };

/** What the claimed-branch and consumer-declaration directions are asked with. */
export type EarlierDirectionsInput = { declaration: ClosesDeclaration; prNumber: number; prRepo: string; facts: ClosesFacts; };

/** What a real mismatch's verdict is built from. */
export type MismatchOfInput = { declaration: ReturnType<typeof extractClosesDeclaration>; resolved: ResolvedIssue[] | null; prRepo: string; prNumber: number; facts: ClosesFacts; report: Extract<MismatchReport, { ok: false; }>; lines: string[]; heldNotes: string[]; };

/** The options `closesMismatchReport` takes: the pull request's body, and the repository a bare `#N` takes. */
export type MismatchReportOptions = { body: string; prRepo?: string; };

/** The inputs `reasonsOfMismatch` words its reasons from. */
export type ReasonsOfMismatchInput = { accidentalClosures: RowKey[]; unresolvedDeclarations: DeclaredKey[]; wrongRepository: DeclaredKey[]; declared: DeclaredKey[]; body: string; prRepo: string; };

/** The inputs `accidentalReason` words the refusal of one accidental closure from. */
export type AccidentalReasonInput = { issue: RowKey; declaredLabel: string; body: string; prRepo: string; };

/** The line of a body that holds a closing phrase, numbered from one, with the phrase trimmed. */
export type ClosingPhrase = { line: number; text: string; };

/** A recent pull request, as the sibling read sees it: its number, its body, and the numbers GitHub resolved for it. */
export type RecentClosesPr = { number: number; body: string; resolved: number[]; };

/** A refused mismatch report, the only kind a verdict is made on. */
export type RefusedMismatch = { ok: false; reasons: string[]; };

/** The numbers a pull request declared and the numbers GitHub resolved for it. */
export type UnderTest = { declared: number[]; resolved: ResolvedIssue[]; };

/** A verdict that exits 0 (passed) or 1 (refused), with the lines it prints. */
export type VerdictResult = { exit: 0 | 1; lines: string[]; };

/** A refusal's verdict: always exit 1, with its lines. */
export type RefusalVerdict = { exit: 1; lines: string[]; };

/** The pull request whose claimed branch is compared: its number and its repository. */
export type ClaimedBranchPr = { prNumber: number; prRepo: string; };

/** The options `claimedBranchReport` takes: the open claimed rows, and the repository a bare `Closes #n` names. */
export type ClaimedBranchOptions = { rows: ClaimedRow[] | ClaimedRows | null; prRepo?: string; };

/** The inputs `headClaimVerdict` decides on: the open claimed rows, the PR's head, and its repository. */
export type HeadClaimInput = { rows: ClaimedRow[] | ClaimedRows; head: PrHead; prRepo: string; };

/** The inputs `holderRefusal` words its refusal from: the rows holding the branch, the branch, and the repository. */
export type HolderRefusalInput = { holders: ClaimedRow[]; branch: string; prRepo: string; };

/** The inputs `cannotRuleOutReasons` words the reasons a branch cannot be ruled out from: the rows, the unread trackers, the branch and the repository. */
export type CannotRuleOutInput = { list: ClaimedRow[]; unreadTrackers: string[]; branch: string; prRepo: string; };

/** The options a fixture row takes: whether its claim record is unreadable, and the repository it belongs to. */
export type RowFixtureOptions = { unreadable?: boolean; repo?: string; };

/** The options a fixture head takes: whether the branch comes from a fork. */
export type HeadFixtureOptions = { fork?: boolean; };

/** A verdict that carries its printed lines, which is all a test of the lines reads. */
export type LinesVerdict = { lines: string[]; };

/** The options the CLI verdict helper takes: the repository of the pull request, and the project whose trackers are read. */
export type CliVerdictOptions = { prRepo?: string; declaration?: Parameters<typeof trackerReposFor>[1]; };

/** The world a CLI run is set up with: the head branch, the claimed rows of the own tracker or the read's failure, and the other tracker's. */
export type RunCheckWorld = { headRef: string; rows: ClaimedRow[] | "fail"; other?: ClaimedRow[] | "fail"; };
