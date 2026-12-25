import type { DeclaredIdentities } from "../review/review-trust.ts";
import type { LogLine, RunCommand } from "../org-health/index.types.ts";

/** Runs the reads and writes of one triage: the command runner and the log. */
export type RunAndLog = { run: RunCommand; log: LogLine };

/** Reads the bodies of the triage rows already filed, with the command runner they are read through. */
export type ReadFiledRows = (run: RunCommand) => string[];

/** The triage rows already filed, with the command runner and the log the filing is made with. */
export type FiledRowsAndLog = RunAndLog & { filed: string[] };

/** The options of `fileOutsideIdleTriage`: the declared identities, the clock, the runner and the log, whether filing is enabled, and how the filed rows are read. */
export type FileOutsideIdleOptions = { declared: DeclaredIdentities; nowMs: number; run: RunCommand; log: LogLine; enabled: boolean; readFiled?: ReadFiledRows; };

/** The triage row filed for one idle outside pull request: its episode marker, its title and its body. */
export type IdleTriageRow = { marker: string; title: string; body: string };
