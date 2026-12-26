import type { stateLabelFindings } from "../claims/claim-labels.ts";
import type { LabelledIssue } from "./index.types.ts";

/** A row that carries `ready` beside a label that already means not pickable: its number, title, and those labels. */
export type MutexViolation = { number: number; title: string; conflicting: string[]; };

/** A row that carries `ready` beside `in-progress`: its number, title, and the session labels that hold it. */
export type HandClaim = { number: number; title: string; sessions: string[]; };

/** A row that carries both `backlog` and `ready`: its number, title, and every label it has. */
export type BothBoardLabelsRow = { number: number; title: string; labels: string[]; };

/** The state-label findings of the open rows, with the rows they were found among and GitHub's count of open rows. */
export type StateLabelReport = { findings: ReturnType<typeof stateLabelFindings>; issues: LabelledIssue[]; reportedCount: number; };
