import type { LabelledIssue } from "./index.types.ts";

/** The open issues a checked read returned, with the number GitHub's search index reports. */
export type OpenIssueRead = { issues: LabelledIssue[]; reportedCount: number; };

/** The two sets of open-issue numbers compared: whether they agree, and the numbers in one and not the other. */
export type OpenIssueSetSummary = { agree: boolean; onlyExamined: number[]; onlyReported: number[]; };

/** An issue that carries its state when the listing gave one. */
export type StatedIssue = LabelledIssue & { state?: "OPEN" | "CLOSED"; };

/** The read of the open issues or of all of them: the state, and how many issues the first ask requests. */
export type IssueListRequest = { state: "open" | "all"; limit?: number; };
