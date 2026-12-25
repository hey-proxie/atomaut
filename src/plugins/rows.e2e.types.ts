/** What a child run of a program reports: its exit code, what it printed, and the project's files it loaded. */
export type ChildRunOutcome = { code: number | null; stdout: string; stderr: string; loads: string[] };
