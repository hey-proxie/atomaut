import type { RemoteSummary } from "./verdict.types.ts";

/** The record as the working tree has it, and as `origin/main` has it. */
export type ReportedRecordInput = { localText: string | null; remote: RemoteSummary; };
