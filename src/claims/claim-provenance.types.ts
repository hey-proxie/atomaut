import type { RowsRun } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";

/** One label event of a row: the label was applied (`labeled`) or taken off (`unlabeled`), at this ISO time. */
export type LabelEvent = { event: "labeled" | "unlabeled", label: string, at: string };
/** A closed row with the label events its history records. */
export type ClosedRowEvents = { number: number, title: string, closedAt: string, stateReason?: string, events: LabelEvent[] };
/** One session's claim window on a row: from when its label went on to when it came off (`to` is absent while the label is still on, and `from` is absent when the start was not recorded). */
export type Claim = { session: string, from?: string, to?: string };
/** A parsed JSON value, read field by field; its shape is never trusted. */
export type ParsedJson = ReturnType<typeof JSON.parse>;
/** The verdict on a row with no claim event, with the line that says why. */
export type Attribution = { verdict: "worker" | "work" | "undeclared"; line: string; };
/** The closing pull request of a row, as the timeline read gave it. */
export type ClosingPr = { number: number, headRefName: string, merged: boolean, createdAt: string, sessionLabels: string[] };
/** An open row, with the labels it carries right now. */
export type OpenIssue = { number: number; labels: string[]; };
/** The options that narrow an audit to rows closed after an ISO time. */
export type SinceOption = { since?: string; };
/** The options of a read that goes through a runner, which a test can replace. */
export type RunOption = { run?: RowsRun; };
/** The options of the closed-row read: the runner, and the open rows the event log is checked against. */
export type ClosedRowReadOptions = RunOption & { openIssues?: OpenIssue[]; };
/** One closed row as the listing gave it, before its label events are joined on. */
export type ClosedRowListingEntry = { number: number; title: string; closedAt: string; stateReason?: string; };
