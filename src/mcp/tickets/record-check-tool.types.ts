import type { CheckResult } from "../../ticket-mode/after-merge/checks.ts";

/** What a person can record of a check they ran. */
export type PersonResult = Exclude<CheckResult, "superseded">;

/** The body a close is sent with: the page's own, and who ran the check when the call says. */
export type RecordCheckBody = Readonly<{ result: PersonResult; evidence: string; by: "person"; who?: string }>;
