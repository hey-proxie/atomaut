import type { HerdrRunner, ProgramRunner } from "./index.types.ts";

/** The `codex` seam: runs the `codex` CLI with its arguments and an optional timeout, and returns its output. */
export type CodexCaller = (commandArguments: string[], timeout?: number) => string;

/** The directories and the runners the host's seams share. */
export type SeamContext = { paths: HostPaths; codex: CodexCaller; runProgram: ProgramRunner };

/** The scratch workspace a smoke start made, once herdr has named it. */
export type ScratchWorkspace = { workspace?: string };

/** The paths under the home directory that the seams read. */
export type HostPaths = { standalone: string; daemonPackages: string; daemonState: string; claudeLink: string; claudeVersions: string };

/** What the host's seams are given: the home directory, and the runners of programs and of `herdr`. */
export type HostSeamsOptions = { home?: string, runProgram?: ProgramRunner, herdr?: HerdrRunner };

/** The cause of a failed program: its standard error, when it had one. */
export type StderrCause = { stderr?: unknown };

/** The outcome of starting a seat in a scratch pane: whether it started, and why not when it did not. */
export type StartOutcome = { started: boolean; why?: string };

/** The arguments of one `codex` run: the candidate program, its arguments, the timeout, and the runner. */
export type CodexOnceOptions = { candidate: string; args: string[]; timeout?: number; runProgram: ProgramRunner; };

/** Reads one tool's version, or throws. */
export type ReadVersion = () => string;

/** The options of opening a scratch pane: the herdr runner, the names, the product, the start arguments, and where the workspace is noted. */
export type OpenScratchPaneOptions = { herdr: HerdrRunner; name: string; product: string; startArguments: string[]; noteWorkspace: (workspace: string | undefined) => void };

/** The options of starting a seat in a scratch pane: the herdr runner, the names, the product, the pane and the start arguments. */
export type StartScratchOptions = { herdr: HerdrRunner; name: string; product: string; pane: string; startArguments: string[] };

/** The options of closing a scratch workspace: the herdr runner and the workspace's id. */
export type CloseWorkspaceOptions = { herdr: HerdrRunner; workspace: string };

/** The options of rewriting the daemon's settings: its state directory, its settings file, and the settings as they are now. */
export type DaemonSettingsOff = { daemonState: string; file: string; settings: DaemonSettings };

/** The daemon's settings file: its `updater` block is read and rewritten, every other key is kept. */
export type DaemonSettings = { updater?: { autoUpdateEnabled?: unknown }; [key: string]: unknown };

/** The failures a smoke road is run with: whether the start fails, and whether the pane cannot be read. */
export type SmokeFailures = { startFails: boolean; readFails: boolean; };

/** The body a test runs with a scratch home directory, given that directory's path. */
export type ScratchHomeBody = (home: string) => void;
