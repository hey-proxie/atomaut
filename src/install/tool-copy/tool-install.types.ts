import type { UiSource } from "../update/ui-asset.types.ts";

/** A program run as `execFileSync` runs it; a test passes one that records what it was asked to run. */
export type Exec = (file: string, commandArguments: string[], options: object) => unknown;

/** git in the bare mirror. */
export type Git = (commandArguments: string[]) => string;

/** The pnpm command an install runs: its program and the arguments it is given. */
export type Pnpm = (commandArguments: string[]) => { command: string; args: string[] };

/** What building a version folder did, and a line to say about its UI build when there is one (A11-191). A `failed` build leaves nothing behind but the reason. */
export type Build = Readonly<{ state: "built" | "present"; folder: string; said?: string }> | Readonly<{ state: "failed"; folder: string; reason: string }>;

/** What one build works from, and the three places it writes: the version folder, the `.partial` beside it and the archive. */
export type FolderBuild = { tool: string; name: string; ref: string; exec: Exec; pnpm: Pnpm; ui: UiSource; unpacker: Exec; folder: string; partial: string; archive: string };

/** What building a version folder is given: the tool's install directory, the folder's name and the git ref it is unpacked from, and the programs and sources a test may replace. */
export type BuildRequest = { tool: string; name: string; ref: string; exec?: Exec; pnpm?: Pnpm; ui?: UiSource; unpacker?: Exec };

/** What completing a folder's UI build is given: the tool's install directory, the folder's name, and where the build is fetched from. */
export type CompleteUiBuildRequest = { tool: string; name: string; ui?: UiSource };

/** The release whose UI build is checked: the tool's install directory, the release's tag, and where its build is fetched from. */
export type ReleaseUiCheck = { tool: string; tag: string; ui?: UiSource };

/** The outcome of fetching a folder's UI build: the line to say, and whether the fetch failed. */
export type UiBuildOutcome = { line: string; failed: boolean };

/** What pruning the version folders works from: the tool's install directory, the versions a run still uses, and the folder of the process pruning. */
export type PruneRequest = { tool: string; inUse: readonly string[]; self: string };

/** Tells whether a process id is running. */
export type ProcessCheck = (pid: number) => boolean;

/** Reads the text of a file, or null when it cannot be read. */
export type TextRead = (path: string) => string | null;

/** A piece of work that is run, and whose result is returned. */
export type Work<T> = () => T;

/** How the update lock is taken: whether a process id is running, and which attempt this is. */
export type LockTake = { isRunning: ProcessCheck; attempt: number };

/** The dependencies a `package.json` names, when it names any. */
export type ManifestDependencies = { dependencies?: Record<string, string> };

/** An error that may carry the standard error of the program that failed. */
export type ErrorWithStderr = { stderr?: unknown };
