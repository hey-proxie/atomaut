import type { fetchLabels as fetchIssueLabels } from "../../row-claim/claim-writes/claim-release-and-decline/row-read.ts";
import type { LintDependencies } from "../../spec-lint/machine-answers.types.ts";
import type { defaultRun } from "../issue-body-and-region-checks/command-run.ts";
import type { absentRegionTopDirectoryReason } from "../issue-body-and-region-checks/region-repository-refusals.ts";

/** One finding of the spec lint: the field it is about, and the rule it breaks. */
export type LintFinding = { field: string; rule: string; };

/** What a promotion asks of the lint. Every field is injectable; absent, it is this machine's. */
export type SpecLintAtPromotion = {
  /** `rows.specLint`. Absent, this checkout's declaration says (`readSpecLintFlag`). */
  enabled?: boolean;
  /** The lint's three machine questions. Absent, `specLintDeps`. */
  deps?: LintDependencies;
  /** Told each refusal's findings. The act sites pass `recordSpecLintRefusals`; a bare verdict records nothing. */
  record?: (issueNumber: number, findings: readonly LintFinding[]) => void;
};

/** The seams `promoteGate` is given: the `gh` call, the label reader, and the spec lint's settings at promotion. */
export type PromoteGateDependencies = { run: typeof defaultRun; fetchLabels: typeof fetchIssueLabels; specLint?: SpecLintAtPromotion; };

/** The outcome of `promoteGate`: the refusal, or `null` when the row may be promoted. */
export type PromoteGateOutcome = { refusal: string | null; };

/** The label reader the state of a row is read with. */
export type LabelReadSeams = { fetchLabels: typeof fetchIssueLabels; };

/** The state of an open, unclaimed row: the refusal, or `null`, and the labels the read saw. */
export type OpenUnclaimedState = { refusal: string | null; labels: string[]; };

/** The options of `recordSpecLintRefusals`: the ledger's path and the time of the record, both defaulted. */
export type SpecLintRecordOptions = { logPath?: string; now?: number; };

/** The options of `promoteRefusalReason`: the seams of the Region directory check, and the spec lint's settings. */
export type PromoteRefusalOptions = {
  absentDeps?: Parameters<typeof absentRegionTopDirectoryReason>[1]; specLint?: SpecLintAtPromotion;
};

/** The arguments of `fileableBodyRefusal`: the seams of the Region directory check, and the spec lint's settings. */
export type FileableBodyOptions = { absentDeps: Parameters<typeof absentRegionTopDirectoryReason>[1]; specLint: SpecLintAtPromotion };
