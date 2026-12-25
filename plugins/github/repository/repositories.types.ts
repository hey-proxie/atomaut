import type { ExecResult } from "../../../src/plugins/manifest.ts";

/** One entry of `gh repo list --json name,nameWithOwner` as it arrives: each field unchecked. */
export type ListedRepository = { name?: unknown; nameWithOwner?: unknown };

/** The result a test's recording `exec` gives for the argument list it is asked to run. */
export type ExecAnswer = (arguments_: readonly string[]) => ExecResult;

/** One `exec` call a test recorded: the program, its arguments and the options it was given. */
export type RecordedExecCall = { file: string; args: readonly string[]; options: unknown };

/** The options of a recorded `exec` call, read for the environment it was given. */
export type RecordedCallOptions = { env: unknown };
