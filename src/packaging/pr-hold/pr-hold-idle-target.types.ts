/** What the code host holds of the row the hold waits on: its state and labels, and the pull requests of atomaut that close it (by number: the same row, `a11ign/a11ign#4524`). */
export type TargetRow = { state?: "OPEN" | "CLOSED", labels: string[], closedBy?: number[] };
