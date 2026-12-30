import type { CodexCaller } from "./host-seams/codex-caller.types.ts";
import type { HerdrRunner, ProgramRunner } from "./index.types.ts";

/** The directories and the runners the host's seams share. */
export type SeamContext = { paths: HostPaths; codex: CodexCaller; runProgram: ProgramRunner };

/** The paths under the home directory that the seams read. */
export type HostPaths = { standalone: string; daemonPackages: string; daemonState: string; claudeLink: string; claudeVersions: string };

/** What the host's seams are given: the home directory, and the runners of programs and of `herdr`. */
export type HostSeamsOptions = { home?: string, runProgram?: ProgramRunner, herdr?: HerdrRunner };

/** The failures a smoke road is run with: whether the start fails, and whether the pane cannot be read. */
export type SmokeFailures = { startFails: boolean; readFails: boolean; };

/** The body a test runs with a scratch home directory, given that directory's path. */
export type ScratchHomeBody = (home: string) => void;
