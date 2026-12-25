import type { ExecOptions } from "../../../src/plugins/manifest.ts";

/** The variables to put back after a test: the `PATH` as it was, and the `A11Y_PR_OPEN` value it had before the test set it. */
export type RestoreEnvironmentOptions = { PATH: string | undefined; before: string | undefined };

/** One call a test's stand-in `exec` received: the arguments it was given and the options it was given with them. */
export type RecordedExecCall = { args: readonly string[]; options: ExecOptions };
