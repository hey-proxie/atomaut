import type { ExecResult } from "../../../src/plugins/manifest.ts";
import type { Gh } from "../index.types.ts";

/** A function that makes the `gh` of one listing, each time it is called. */
export type GhFactory = () => Gh;

/** One `gh` call a test records: its command line, and the environment it ran with. */
export type AskedCall = { said: string; env: unknown };

/** One entry of `gh repo list --json name,nameWithOwner` as it arrives: each field unchecked. */
export type ListedRepository = { name?: unknown; nameWithOwner?: unknown };

/** The result a test's recording `exec` gives for the argument list it is asked to run. */
export type ExecAnswer = (arguments_: readonly string[]) => ExecResult;

/** One `exec` call a test recorded: the program, its arguments and the options it was given. */
export type RecordedExecCall = { file: string; args: readonly string[]; options: unknown };

/** The options of a recorded `exec` call, read for the environment it was given. */
export type RecordedCallOptions = { env: unknown };
