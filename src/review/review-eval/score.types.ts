/** How many pull requests agreed out of how many were counted. */
export type AgreementCount = { agreed: number; total: number; };

/** The agreement over a run: over all its pull requests, over the not-convinced ones, and whether it clears the requirement. */
export type Score = { agreed: number; total: number; negatives: AgreementCount; pass: boolean | null; };

/** A requirement asked with `--require N/M`: at least `need` agreements out of `of` pull requests. */
export type Requirement = { need: number; of: number; };

/** What the report is built from: the requirement asked, if any, and the reviewer's model and effort. */
export type ReportRun = { require: Requirement | null; model: string; effort: string; };
