import type { readOtherScopes } from "../../work-gate-program.ts";

/** A lane of the other scopes, as the gate reads it. */
export type Lane = ReturnType<typeof readOtherScopes>[number];
/** One call the gate asks its code host, with the repository it names. */
export type Call = { args: string[], repo: string | undefined };
/** What a batched call answers: its stdout, or the failure a refused call makes. */
export type Answer = { stdout: string } | { failed: true, stdout: string, stderr: string, status: number | null };
/** The request a tracker's list read is handed, with the run it goes through. */
export type RowsRequest = { label?: string; run: (commandArguments: string[]) => string };
/** Says whether a batched call is refused. */
export type RefusalOf = (call: Call) => boolean;
/** The rows reads of the code host, each taking the request a tracker's list is asked with. */
export type RowsReaders = Record<string, (request: RowsRequest) => unknown>;
