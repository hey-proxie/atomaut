/** An open issue as the audit reads it: its number, title and label names. */
export type LabelledIssue = { number: number, title: string, labels: string[] };

/** A closed issue closed as completed: its number, title, close time, and state reason when it has one. */
export type ClosedIssue = { number: number, title: string, closedAt: string, stateReason: string | null };

/** A ready row with its body: its number, title, label names and the body text. */
export type ReadyRowWithBody = { number: number, title: string, labels: string[], body: string };
