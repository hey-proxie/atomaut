/** One call the gate asks its code host, with the repository it names. */
export type Call = { args: string[], repo: string | undefined };
/** An order the gate answers with, as these tests read it. */
export type Order = { session: string, cause: string, subject: string };
/** What a batched call answers: its stdout, or the failure a refused call makes. */
export type Answer = { stdout: string } | { failed: true, stdout: string, stderr: string, status: number | null, code?: string };
