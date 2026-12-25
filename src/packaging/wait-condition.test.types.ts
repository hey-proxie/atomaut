/** The states of the items a wait names, as the gate reads them: each item's state and labels, and when it was resolved or last changed. */
export type Facts = { items: Record<string, { state: "open" | "closed" | "merged"; labels: string[]; resolvedAt: number | null; changedAt: number | null }> };

/** A parsed wait that names an item by repository and number, such as `merged a/b#5`. */
export type RepositoryWait = { repo: string; number: number };
