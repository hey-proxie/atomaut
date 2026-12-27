import type { describeEntry } from "./private-temporary.ts";
/**
 * What one leaked entry is, read with `lstat` and at most one `readdir` of the entry itself, never a walk. `ageMs` is how long before the teardown read it was
 * last modified. A directory's mtime moves when something is added to or removed from it, which is what tells a late writer from a removal that never ran.
 * `vanished` and `unreadable` are facts too: an entry the report could not read is still a leak and is never dropped for it.
 */
export type EntryDetail =
  | { name: string; kind: "directory"; count: number; first: string[]; ageMs: number }
  | { name: string; kind: "file" | "other"; ageMs: number }
  | { name: string; kind: "vanished" }
  | { name: string; kind: "unreadable"; reason: string };

/** A test file that left something behind: its path from the project root, the names of what is in its directory, and what the first `ENTRIES_NAMED_PER_FILE` of them are. */
export type Leak = { file: string; entries: string[]; details: EntryDetail[] };

/** The entry a leak report describes as a directory: what it holds and how long ago it was last changed. */
export type DirectoryDetail = Extract<EntryDetail, { kind: "directory" }>;

/** What a test file's directory is made from: the run root, the test's path, the project root, and the environment and base to read. */
export type FileDirectoryOptions = {
  runRoot: string | undefined; testPath: string; projectRoot: string; env?: NodeJS.ProcessEnv; base?: string;
};

/** Reports a run's leaks, then removes the run root: what the teardown returns to the run's end. */
export type FinishRun = () => Promise<void>;

/** What the teardown is given: the run root to report and remove, and the base, environment and output it uses. */
export type FinishRunOptions = { runRoot: string; base?: string; env?: NodeJS.ProcessEnv; write?: (line: string) => void };

/** What a leak report is read from: the run root, the base it lives under and the line writer. */
export type LeakReportRequest = { runRoot: string; base: string; write: (line: string) => void };

/** A suite's run root and the base it is in. */
export type SuiteRun = { base: string; runRoot: string };

/** What a run root is made from: the base it lives under, the time it starts at and the process it belongs to. */
export type RunRootOptions = { base?: string; now?: Date; pid?: number };

/** The setup lists a test runner's config may name: the global setup and the setup files. */
export type RunnerSetupConfig = { globalSetup?: string[]; setupFiles?: string[] };

/** A test directory a leaker run was made in: its base, its run root and the directory a test file leaks into. */
export type LeakerDirectory = { base: string; runRoot: string; dir: string };

/** What a spawned test run returned: its exit status, its output, the directory it ran in, the base it ran under and the run roots it made. */
export type SpawnedRun = { status: number | null; output: string; directory: string; base: string; runs: string[] };

/** What the live-run skip is decided from: the runner's config and the environment it runs in. */
export type LiveSkipInput = { config: unknown; env: NodeJS.ProcessEnv };

/** What a leak search is made from: the base the runs live in, the time it reads entries at and how an entry is described. */
export type FindLeaksOptions = { base?: string; now?: number; describe?: typeof describeEntry };

/** A fixture run that two cases read, filled by the first that asks. */
export type SharedRun = { run?: SpawnedRun };
