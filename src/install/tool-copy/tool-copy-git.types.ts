/** What a run of `git` gave back: its exit status, which is null when it did not exit, and what it printed. */
export type GitResult = Readonly<{ status: number | null; stdout: string }>;
