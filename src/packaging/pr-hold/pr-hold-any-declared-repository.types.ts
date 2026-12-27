/** A referenced item's resolved facts as the gate reads them: whether it is open, closed or merged, its labels, and when it resolved and last changed. */
export type Fact = { state: "open" | "closed" | "merged"; labels: string[]; resolvedAt: number | null; changedAt: number | null };
