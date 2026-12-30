/** The runner both of this tool's code-host readings and writes go through. */
import { assertNoLeakInArgv } from "../../lib/leak-patterns.ts";
import type { RowsRun } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";
import { rows } from "../../plugins/rows.ts";

/** What `execFileSync` let a program print before it cut it off (1 MiB), which this tool's `gh` has always been held to. */
const EXEC_FILE_BUFFER = 1024 * 1024;

/**
 * The code host's program, run as this tool always ran `gh`: the git variables of a hook taken off (`sandboxGitEnvironment`), what it says on stderr kept to the failure, and the leak guard in the runner, so every call is covered.
 */
export const codeHostRun = (): RowsRun => rows().runnerWith({ withoutGitEnv: true, echo: false, maxBuffer: EXEC_FILE_BUFFER, guard: (arguments_) => assertNoLeakInArgv(rows().command, [...arguments_]) });
