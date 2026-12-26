export type Route = Readonly<{ route: string; count: number; p99Ms: number }>;

/** What a row is judged by: when the latest failing thing ended (`failedAt`, undefined for none), its detail, and its fix. */
export type JudgedRow = Readonly<{ failedAt: number | undefined; detail: string; fix: string }>;
