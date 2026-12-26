/** One call the gate asks its code host, with the repository it names. */
export type Call = { args: string[], repo: string | undefined };
/** What a batched call answers: its stdout, or the failure a refused call makes. */
export type Answer = { stdout: string } | { failed: true, stdout: string, stderr: string, status: number | null, code?: string };
/** The failed answer of a batched call. */
export type FailedAnswer = Extract<Answer, { failed: true }>;
/** The run a reader is handed: one `gh` call, aimed at a repository when it names one. */
export type RunFunction = (commandArguments: string[], repository?: string) => string;
/** Says whether a call is refused. */
export type RefusalOf = (call: Call) => boolean;
/** The error `execFileSync` throws for a refused `gh` call. */
export type ThrownGhError = { status: number, stderr: string };
