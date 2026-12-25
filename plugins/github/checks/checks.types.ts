import type { ExecOptions, ExecResult } from "../../../src/plugins/manifest.ts";

/** Reads the stacked pull requests answer of a repository, as `gh` prints it. */
/** One command the checks asked for: its file, its arguments and its options. */
export type AskedCommand = { file: string; args: readonly string[]; options: ExecOptions | undefined };

/** One command the checks asked for: its arguments and the environment it ran in. */
export type AskedWithEnvironment = { args: readonly string[]; env: Readonly<Record<string, string>> | undefined };

/** The answer of listing the gh extensions: the status it exited with and its error text. */
export type ExtensionListing = Readonly<{ status: number | null; stderr: string }>;

/** Reads the stacked pull requests answer of a repository, as `gh` prints it. */
export type Stacks = (repository: string) => ExecResult;
