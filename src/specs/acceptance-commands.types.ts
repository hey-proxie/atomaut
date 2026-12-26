import type { SpawnSyncReturns } from "node:child_process";
import type { BodyReportInput } from "../acceptance-commands/acceptance-report-and-closure.ts";
import type { orgSideAcceptanceVerdict } from "./acceptance-commands.ts";

/** A pull request as the org side reads it: every field is unknown until it is read, so each is checked before it is trusted. */
export type OrgSidePullRequest = {
  number?: unknown; headRefName?: unknown; headRefOid?: unknown; isCrossRepository?: unknown; body?: unknown;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub gives null when the head's repository was deleted, and a read that does not ask for it leaves it out
  headRepository?: { name?: unknown; nameWithOwner?: unknown; } | null; author?: { login?: unknown; };
};

/** `pass` and `fail` are the command's own verdict at `head`; `not-run` is every other state, which ARMS NOTHING (an unread verdict is not a pass). */
export type OrgSideVerdict = { kind: "pass" | "fail" | "not-run"; head: string | null; lines: string[]; why: string; };

/** The project's outside switches as the caller read them: absent when none was read. */
export type OutsideSwitches = Readonly<Record<string, unknown>> | null;

/** `agree`: the same pass or fail as the job. `disagree`: the two differ, which the canary counts. `not-compared`: the home did not run, or the job's verdict was not read. */
export type ShadowAcceptance =
  | { on: false; }
  | { on: true; blocks: false; verdict: OrgSideVerdict; job: "pass" | "fail" | null; agreement: "agree" | "disagree" | "not-compared"; };

/** The shadow verdict's options: the switches, the job's own verdict, a caller's verdict seam, and the org side's seams. */
export type ShadowAcceptanceOptions = {
  switches: OutsideSwitches; job?: "pass" | "fail";
  verdictOf?: (pr: OrgSidePullRequest | null) => OrgSideVerdict;
} & Parameters<typeof orgSideAcceptanceVerdict>[1];

/** What a report gives: whether it passed, and its lines. */
export type ReportOutcome = { ok: boolean; lines: string[]; };

/** A checkout seam: the directory holding the merge of a head, given the head and the pull request's number. */
export type CheckoutSeam = (head: string, number: number) => string;

/** The org side's seams for one pull request: eligibility, checkout, preparation, the report, its release and the row labels. */
export type OrgSideSeams = {
  byDeclaredIdentity: (pr: OrgSidePullRequest) => boolean; baseRepo: string; checkout: CheckoutSeam; prepare?: (cwd: string) => void;
  report?: (input: BodyReportInput, cwd: string) => ReportOutcome; release?: (cwd: string) => void; rowLabels?: BodyReportInput["rowLabels"];
};

/** One report run: the pull request's body, author and head, its checkout directory, and the seams that prepare, report and release it. */
export interface ReportRun {
  body: string;
  author: string;
  head: string;
  cwd: string;
  prepare: (cwd: string) => void;
  report: (input: BodyReportInput, cwd: string) => ReportOutcome;
  release: (cwd: string) => void;
  rowLabels: BodyReportInput["rowLabels"];
}

/** A run that starts from a checkout: the report run without its directory, plus the checkout seam and the pull request's number. */
export interface CheckoutRun extends Omit<ReportRun, "cwd"> {
  checkout: CheckoutSeam;
  number: number;
}

/** A checkout's directory, or the failure that means there is none. */
export type CheckoutDirectory = { cwd: string; } | { failure: string; };

/** The eligibility seams: whether the author is a declared identity, and the repository the head must belong to. */
export type EligibilitySeams = { byDeclaredIdentity: (pr: OrgSidePullRequest) => boolean; baseRepo: string; };

/** Whether a pull request is eligible for the org side's run, and the reason it is not. */
export type EligibilityVerdict = { eligible: true; } | { eligible: false; reason: string; };

/** A `git` seam: the arguments and the directory one git call runs in, and the output it gives. */
export type GitSeam = (commandArguments: string[], cwd: string) => string;

/** An action on a directory, which gives nothing back. */
export type CwdAction = (cwd: string) => void;

/** The seams of the merge checkout: the repository it is fetched from, the scratch directory, and `git`. */
export type CheckoutMergeSeams = { repoRoot: string; scratch: string; git?: GitSeam; };

/** The arguments of one checkout's merge: the same seams, with the head and the number fixed. */
export type CheckoutMergeOf = { repoRoot: string; scratch: string; git: GitSeam; head: string; number: number; };

/** The seams of a checkout's install: the install itself and the test for its lockfile. */
export type InstallSeams = { run?: CwdAction; exists?: (path: string) => boolean; };

/** The seams of a checkout's release: the repository the worktree was added to, and `git`. */
export type ReleaseSeams = { repoRoot: string; git?: GitSeam; };

/** The row labels the report input carries, when the pull request names any. */
export type RowLabelsPart = { rowLabels?: BodyReportInput["rowLabels"] };

/** A report input that carries only the row labels the report was handed. */
export type RowLabelsInput = { rowLabels?: unknown; };

/** A seam result that carries only whether the report passed. */
export type OkOnly = { ok: boolean; };

/** A pull request that carries only its head commit. */
export type HeadOnly = { headRefOid: string; };

/** A refusal that carries only its reason. */
export type ReasonOnly = { reason: string; };

/** The fixture a merge test builds: its directory, the marker its command writes, and the head. */
export type MergeFixture = { directory: string; marker: string; head: string; };

/** Runs the command-line tool with the given environment and gives its result. */
export type CliRun = (environment: Record<string, string>) => SpawnSyncReturns<string>;
