import type { ExecFileSyncOptions } from "node:child_process";
import type { readFileSync } from "node:fs";

/** One dependency the release declares that `node_modules` does not hold: the range wanted and the version found there (`null` when none). */
export type DependencyDrift = { name: string; wanted: string; installed: string | null };

/** What `installDependencies` did: nothing was needed, the release's dependencies are now in `node_modules`, or the install failed and the move must be held. */
export type DependencyInstall =
  | { state: "current" }
  | { state: "installed"; names: string[] }
  | { state: "failed"; names: string[]; command: string; reason: string };

/** Runs a git command in the tool's checkout and returns its output; it throws where git fails. */
export type GitRun = (commandArguments: string[]) => string;

/** Runs a file with its arguments and options, as `execFileSync` does. */
export type CommandExec = (file: string, commandArguments: string[], options: InstallSpawnOptions) => unknown;

/** The options the install is spawned with: always the fresh tree it runs in. */
export type InstallSpawnOptions = ExecFileSyncOptions & { cwd: string };

/** Gives the pnpm command and its arguments for a list of pnpm arguments. */
export type PnpmInvocation = (commandArguments: string[]) => { command: string; args: string[] };

/** How the install is run: `pnpm` gives the command, `exec` runs it. */
export type InstallRunner = { exec: CommandExec; pnpm: PnpmInvocation };

/** The options of `installDependencies`: the checkout, the release, git, and the seams for the install and the read. */
export type DependencyInstallOptions = {
  root: string; tag: string; run: GitRun; exec?: CommandExec; pnpm?: PnpmInvocation; read?: typeof readFileSync;
};

/** The options of `dependencyDrift`: the checkout, the release, git, and the seam for reading a manifest. */
export type DependencyDriftOptions = { root: string; tag: string; run: GitRun; read?: typeof readFileSync };

/** What a fresh-tree install is given: the checkout, the release, git, the dependencies it installs, and how pnpm runs. */
export type FreshInstallInput = { root: string; tag: string; run: GitRun; names: string[]; runner: InstallRunner };

/** What a failed install is reported with: the error, the dependencies it was for, and the command that reproduces it. */
export type FailedInstallInput = { err: unknown; names: string[]; command: string };

/** The two directories a finished `node_modules` is swapped in with: the one that was superseded and the live one. */
export type SupersededNodeModules = { superseded: string; live: string };

/** Where a pending finding is about: the release and the checkout. */
export type PendingFindingWhere = { tag: string; tool: string };

/** The unit, problem and detail of a pending finding. */
export type PendingFindingUnit = { unit: string; problem: string; detail: string };

/** The part of a `package.json` this file reads: its `version`, when it has one. */
export type PackageManifestVersion = { version?: unknown };

/** The part of a `package.json` the dependency reading uses: its dependencies, when it has any. */
export type DependencyManifest = { dependencies?: Record<string, string> };
