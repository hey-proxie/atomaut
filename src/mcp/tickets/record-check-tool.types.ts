import type { CheckResult } from "../../ticket-mode/after-merge/checks.ts";

/** What a person can record of a check they ran. */
export type PersonResult = Exclude<CheckResult, "superseded"> | "later";

/** The body a close or a park is sent with: the page's own, who ran the check when the call says, and a park's day. */
export type RecordCheckBody = Readonly<{ result: PersonResult; evidence: string; by: "person"; who?: string; until?: string }>;
