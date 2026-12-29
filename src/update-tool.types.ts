import type { readdirSync, readFileSync } from "node:fs";

import type { ReleaseWorld } from "./install/update/release-world.types.ts";
import type { GitSandbox } from "./lib/git/git-sandbox.ts";
import type { GitRunner } from "./update-primary.types.ts";
import type { DependencyInstall } from "./update-tool/dependency-install.types.ts";
import type { StartProgram } from "./update-tool/host-file-migration.types.ts";

/** A unit file or the launcher, with the text the service manager or the shell will read. */
export type ProgramHolder = { holder: string; text: string };
/** What a move to a release would take from one holder: the programs it runs that HEAD has and the release does not. */
export type LostPrograms = { holder: string; programs: string[] };
/** A `host:check` finding that the installed units or the dependencies need an install before the checkout moves. */
export type PendingFinding = { unit: string; problem: string; detail: string };
/** The release a finding is for, and the tool's checkout it is in. */
export type ReleaseAndTool = { tag: string; tool: string };
/** Where the installed units are read from, and the prefix of their names. */
export type InstalledUnits = { installedDir: string; prefix: string };
/** Where the installed units and the launcher are read from. */
export type InstalledPrograms = InstalledUnits & { launcher: string };
/** How the installed units and the launcher are read; the real file functions by default. */
export type ProgramReaders = { read?: typeof readFileSync; readDir?: typeof readdirSync };
/** The question asked of each holder: what a move to `tag` would take from it. */
export type ProgramsLostQuery = { tag: string; holders: ProgramHolder[]; root: string; run: GitRunner };
/** The installer the command line hands `updateTool`, and whether it installed anything. */
export type RecordingInstaller = { installDeps: (tag: string) => DependencyInstall; state: { installed: boolean } };
/** What `installPendingFindings` is asked about: the tool, the release the host is held at, and where the installed units are. */
export type PendingFindingsOptions = InstalledUnits & ProgramReaders & { tool: string; toolVersion: string; binDir: string; run?: GitRunner };
/** The options of `installPendingFindings`, with the git runner always given. */
export type PendingFindingsWithRun = PendingFindingsOptions & { run: GitRunner };
/** The seams `updateTool` takes, each defaulted to the real one. */
export type UpdateToolOptions = { run?: GitRunner; toolVersion?: string; lostByMove?: (tag: string) => LostPrograms[]; installDeps?: (tag: string) => DependencyInstall; };
/** The install that failed, as `updateTool` reports it. */
export type FailedInstall = Extract<DependencyInstall, { state: "failed" }>;
/** `systemctl`, or a test's stand-in for it: a file, its arguments and the options of the spawn. */
export type ServiceExec = (file: string, commandArguments: string[], options: object) => unknown;
/** The seams `restartLongRunning` takes: the service manager and where its lines go. */
export type RestartDependencies = { exec?: ServiceExec; out?: Pick<Console, "log" | "error">; };
/** One unit to restart, with the service manager and where its lines go. */
export type RestartUnitOptions = { unit: string; exec: ServiceExec; out: Pick<Console, "log" | "error">; };

/** The seams `moveAndRestart` takes, each defaulted to the real one. */
export type CheckoutSeams = RestartDependencies & { run?: GitRunner; start?: StartProgram };

/** The stand-in git a test hands `fakeGit`: the release tags it holds and the output of `git status`. */
export type FakeGitOptions = { tags: string[]; dirty?: string };
/** The two lines a test captures from a move: what was logged and what was reported as an error. */
export type CapturedLines = { log: string[]; error: string[] };
/** The upstream repository a release is made in. */
export type Upstream = Readonly<{ dir: string }>;
/** A release's files, written into the upstream repository before its tag. */
export type ReleaseMaker = (upstream: Upstream) => void;
/** A tool checkout with the v1.0.0 and v1.0.1 tags, and the installed units it is given to run. */
export type DependencyHost = { world: ReleaseWorld; tool: string; units: string; git: (commandArguments: string[]) => string; v100: string; v101: string };
/** The body of a test that runs on a `DependencyHost`. */
export type DependencyHostBody = (host: DependencyHost) => void;
/** The seeds of a dependency host: where it is built and the release made in its upstream. */
export type HostSeed = { scratch: string; release: ReleaseMaker };
/** The seeds of a clone: the release world, where it is built and the release made in its upstream. */
export type CloneSeed = HostSeed & { world: ReleaseWorld };
/** A checkout placed in a release world, and the scratch directory its units are in. */
export type HostAt = { world: ReleaseWorld; tool: string; scratch: string };
/** One `pnpm` call the stand-in recorded: its command, arguments, directory and PATH, and the commits of the checkout and the fresh tree. */
export type PnpmCall = { file: string; args: string[]; cwd: string; path: string; toolHead: string; freshHead: string };
/** What the `pnpm` stand-in does: fails as an unreachable registry does, or installs. */
export type StubbedPnpmOptions = { fails?: boolean };
/** A git sandbox a real-git test builds, and the scratch directory its clones are made in. */
export type CloneScratch = { sandbox: GitSandbox; scratch: string };

/** The body of a test that runs on a primary checkout, given its root directory. */
export type RootBody<T> = (root: string) => T;
