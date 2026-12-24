/** The dependencies a release declares that `node_modules` does not hold, and the install that brings them in before the checkout moves. */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, delimiter, dirname, join } from "node:path";
import { pnpmCliInvocation } from "../lib/npm-cli-executable.ts";
import { compareReleaseTags, isReleaseTag } from "../lib/release-tag.ts";

/** One dependency the release declares that `node_modules` does not hold: the range wanted and the version found there (`null` when none). */
export type DependencyDrift = { name: string; wanted: string; installed: string | null };

/** What `installDependencies` did: nothing was needed, the release's dependencies are now in `node_modules`, or the install failed and the move must be held. */
export type DependencyInstall =
  | { state: "current" }
  | { state: "installed"; names: string[] }
  | { state: "failed"; names: string[]; command: string; reason: string };

/**
 * The package manager is pnpm (this repository's `no-npm-spawn` guard: a spawn of `npm` from `src/` is refused), reached through `pnpmCliInvocation`. The release carries no lockfile, so
 * `--no-frozen-lockfile` (a frozen install is pnpm's default under CI and would refuse); `--prod` is the production `dependencies` only; `--ignore-workspace` keeps a
 * `pnpm-workspace.yaml` in a parent directory of the host's checkout from turning this into a workspace install. Nothing installed has a lifecycle script, and none runs unattended on the host.
 */
const PNPM_INSTALL = ["install", "--prod", "--no-frozen-lockfile", "--ignore-scripts", "--ignore-workspace"];

/** Inside the tick unit's `TimeoutStartSec=600`, which this runs in the `ExecStartPre` of. */
const INSTALL_TIMEOUT_MS = 240_000;

/**
 * The fresh tree: BESIDE the checkout, so the finished `node_modules` is renamed into it on one filesystem and never copied.
 * @param root the tool's checkout
 * @param tag the release
 */
const freshTreeFor = (root: string, tag: string): string => join(dirname(root), `${basename(root)}-deps-${tag}`);

/**
 * The command the install runs, as one line a person can run to read pnpm's own error.
 * @param root the tool's checkout
 * @param tag the release the install is for
 */
export const installCommand = (root: string, tag: string): string =>
  `git -C ${root} worktree add --detach ${freshTreeFor(root, tag)} refs/tags/${tag} && (cd ${freshTreeFor(root, tag)} && pnpm ${PNPM_INSTALL.join(" ")})`;

/**
 * INSTALL THE RELEASE'S DEPENDENCIES BEFORE THE CHECKOUT MOVES, in a fresh tree, and swap the finished `node_modules` in. The live `node_modules` is touched only by two renames after an install
 * that succeeded, so a failed or killed install leaves the host exactly as it was (the fresh tree is removed at the start of the next run). The superseded `node_modules` is removed, not kept:
 * the long-running units are restarted by the caller. A failed install is the returned `failed`, with pnpm's last lines as the reason; only a git that cannot be read throws, as it does
 * for every other step of the move.
 * @param where @returns {DependencyInstall}
 * @param where.root the string
 * @param where.tag the string
 * @param where.run the function
 * @param where.exec the function
 * @param where.pnpm the function
 * @param where.read the read
 */
export function installDependencies({ root, tag, run, exec = execFileSync, pnpm = pnpmCliInvocation, read }: {
  root: string; tag: string; run: (args: string[]) => string; exec?: (file: string, args: string[], options: object) => unknown;
  pnpm?: (args: string[]) => { command: string; args: string[] }; read?: typeof readFileSync;
}): DependencyInstall {
  const drift = dependencyDrift({ root, tag, run, read });
  if (drift.length === 0) return { state: "current" };
  return installOrFail({ root, tag, run, names: drift.map(({ name }) => name), runner: { exec, pnpm } });
}

function installOrFail({ root, tag, run, names, runner }: { root: string; tag: string; run: (args: string[]) => string; names: string[]; runner: InstallRunner }): DependencyInstall {
  try {
    return installIntoFreshTree({ root, tag, run, names, runner });
  } catch (err) {
    discardFreshTree(run, freshTreeFor(root, tag));
    return failedInstall({ err, names, command: installCommand(root, tag) });
  }
}

function installIntoFreshTree({ root, tag, run, names, runner }: { root: string; tag: string; run: (args: string[]) => string; names: string[]; runner: InstallRunner }): DependencyInstall {
  const fresh = freshTreeFor(root, tag);
  discardFreshTree(run, fresh);
  run(["worktree", "add", "--detach", fresh, `refs/tags/${tag}`]);
  runPnpmInstall(fresh, runner);
  swapInNodeModules(root, fresh);
  discardFreshTree(run, fresh);
  return { state: "installed", names };
}

/** How the install is run: `pnpm` gives the command, `exec` runs it. */
type InstallRunner = {
  exec: (file: string, args: string[], options: object) => unknown;
  pnpm: (args: string[]) => { command: string; args: string[] };
};

/**
 * pnpm's shim is `#!/usr/bin/env node`, and a systemd unit's PATH need not hold the node this process runs on: its directory goes first.
 * @param fresh the fresh tree the install runs in
 * @param runner how the install is run
 * @param runner.exec runs the command
 * @param runner.pnpm gives the command for pnpm
 */
function runPnpmInstall(fresh: string, { exec, pnpm }: InstallRunner): void {
  const env = { ...process.env, PATH: [dirname(process.execPath), process.env.PATH ?? ""].filter((dir) => dir !== "").join(delimiter) };
  const invocation = pnpm(PNPM_INSTALL);
  exec(invocation.command, invocation.args, { cwd: fresh, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: INSTALL_TIMEOUT_MS });
}

function swapInNodeModules(root: string, fresh: string): void {
  const [finished, live] = [join(fresh, "node_modules"), join(root, "node_modules")];
  if (!existsSync(finished)) throw new Error(`\`pnpm ${PNPM_INSTALL.join(" ")}\` finished and left no node_modules in ${fresh}`);
  const superseded = `${live}.superseded`;
  rmSync(superseded, { recursive: true, force: true });
  if (existsSync(live)) renameSync(live, superseded);
  renameFinishedIntoPlace(finished, live, superseded);
  rmSync(superseded, { recursive: true, force: true });
}

function renameFinishedIntoPlace(finished: string, live: string, superseded: string): void {
  try {
    renameSync(finished, live);
  } catch (err) {
    restoreSuperseded({ superseded, live });
    throw err;
  }
}

function restoreSuperseded({ superseded, live }: { superseded: string; live: string; }): void {
  if (existsSync(superseded)) renameSync(superseded, live);
}

/**
 * Removes the fresh tree and its registration. A tree that will not go is left for the next run's discard, which is why nothing here is reported: it cannot change what the install did.
 * @param run git, run in the tool's checkout
 * @param fresh the fresh tree
 */
function discardFreshTree(run: (args: string[]) => string, fresh: string): void {
  unregisterFreshTree(run, fresh);
  deleteFreshTree(run, fresh);
}

function unregisterFreshTree(run: (args: string[]) => string, fresh: string): boolean {
  try {
    run(["worktree", "remove", "--force", fresh]);
    return true;
  } catch {
    return false;
  }
}

function deleteFreshTree(run: (args: string[]) => string, fresh: string): boolean {
  try {
    deleteAndPrune(run, fresh);
    return true;
  } catch {
    return false;
  }
}

function deleteAndPrune(run: (args: string[]) => string, fresh: string): void {
  rmSync(fresh, { recursive: true, force: true });
  run(["worktree", "prune"]);
}

function failedInstall({ err, names, command }: { err: unknown; names: string[]; command: string }): DependencyInstall {
  const text = String((err as any)?.stderr || (err as any)?.message || err).trim();
  return { state: "failed", names, command, reason: text.split("\n").filter((line) => line.trim() !== "").slice(-3).join(" | ") || "no output" };
}

/**
 * THE DEPENDENCIES OF RELEASE `tag` THAT `node_modules` IN `root` DOES NOT HOLD. Asked by the move before it advances and by `host:check` (through `installPendingFindings`), so the hold and the
 * report cannot disagree. A range `satisfies` cannot read is judged by what it CAN tell: absent is drift, and a range that differs from the one the checkout's own HEAD declares is drift; an
 * unchanged one that has something installed is not, or an exotic range would reinstall on every tick.
 * @param where @returns {DependencyDrift[]}
 * @param where.root THE DEPENDENCIES OF RELEASE `tag` THAT `node_modules` IN `root` DOES NOT HOLD.
 * @param where.tag THE DEPENDENCIES OF RELEASE `tag` THAT `node_modules` IN `root` DOES NOT HOLD.
 * @param where.run the function
 * @param where.read the read
 */
export function dependencyDrift({ root, tag, run, read = readFileSync }: { root: string; tag: string; run: (args: string[]) => string; read?: typeof readFileSync }): DependencyDrift[] {
  const wanted = dependenciesAt(run, `refs/tags/${tag}`);
  if (Object.keys(wanted).length === 0) return [];
  const before = dependenciesAt(run, "HEAD");
  return Object.entries(wanted).flatMap(([name, range]) => {
    const installed = installedVersion(root, name, read);
    const held = installed !== null && (satisfies(installed, range) ?? range === before[name]);
    return held ? [] : [{ name, wanted: range, installed }];
  });
}

/**
 * The version `node_modules` holds for `name`, or `null` when it holds none (or one with no `version`). Any other read failure throws.
 * @param root the tool's checkout
 * @param name the dependency
 * @param read how the `package.json` is read
 */
function installedVersion(root: string, name: string, read: typeof readFileSync): string | null {
  try {
    const { version } = JSON.parse(String(read(join(root, "node_modules", name, "package.json"), "utf8"))) as { version?: unknown };
    return typeof version === "string" ? version : null;
  } catch (err) {
    if ((err as any)?.code === "ENOENT") return null;
    throw err;
  }
}

/**
 * Whether `version` satisfies `range`, for the shapes this tool's `dependencies` take (an exact version, `^x.y.z`, `~x.y.z` and `*`); `null` for any other (a union, a URL, a pre-release) or a
 * version that is no `x.y.z`, which is "could not tell" and never "no". There is no `semver` to import: this file runs before the install that would bring one.
 */
export function satisfies(version: string, range: string): boolean | null {
  const spec = range.trim();
  const named = /^([\^~]?)(\d+\.\d+\.\d+)$/.exec(spec);
  const isUnusableSpec = !isReleaseTag(`v${version}`) || (spec !== "*" && (named === null || !isReleaseTag(`v${named[2]}`)));
  if (isUnusableSpec) return null;
  if (named === null) return true;
  return namedRangeHolds(version, named[1], named[2]);
}

function namedRangeHolds(version: string, operator: string, wanted: string): boolean {
  const order = compareReleaseTags(`v${version}`, `v${wanted}`);
  if (operator === "") return order === 0;
  if (order < 0) return false;
  const [have, want] = [version.split(".").map(Number), wanted.split(".").map(Number)];
  if (operator === "~") return have[0] === want[0] && have[1] === want[1];
  if (want[0] > 0) return have[0] === want[0];
  return want[1] > 0 ? have[0] === 0 && have[1] === want[1] : order === 0;
}

/**
 * `dependencies` of the `package.json` git holds at `ref`: `{}` when that tree has no `package.json` or names none. A git that cannot be read throws, and the caller says it could not look.
 * @param run git, run in the tool's checkout
 * @param ref the commit or tag to read
 */
export function dependenciesAt(run: (args: string[]) => string, ref: string): Record<string, string> {
  if (run(["ls-tree", "--name-only", ref, "--", "package.json"]).trim() === "") return {};
  return (JSON.parse(run(["show", `${ref}:package.json`])) as { dependencies?: Record<string, string> }).dependencies ?? {};
}

/** @param drift @returns {string} */
const describeDrift = (drift: DependencyDrift[]): string => drift.map(({ name, wanted, installed }) => `${name}@${wanted} (node_modules holds ${installed ?? "none"})`).join(", ");

/**
 * @param drift the dependencies `node_modules` does not hold
 * @param where the release and the checkout the finding is about
 * @param where.tag the release
 * @param where.tool the tool's checkout
 */
export function dependenciesPendingFinding(drift: DependencyDrift[], { tag, tool }: { tag: string; tool: string }): { unit: string; problem: string; detail: string } {
  return { unit: "package.json", problem: "host-install-pending",
    detail: `release ${tag} declares dependencies the tool's \`node_modules\` (${tool}) does not hold: ${describeDrift(drift)}, so \`update-tool\` HOLDS the checkout where it is and the tick runs the last good version. `
      + "THE CHECKOUT MAY NOT BE ADVANCED FIRST: that is the tick crash of 2026-10-09. \`update-tool\` installs into a fresh tree and advances on every run, so this stands because that install failed. "
      + `Run \`${installCommand(tool, tag)}\` to read pnpm's own error, fix its cause (network, registry, disk), then \`git -C ${tool} worktree remove --force ${freshTreeFor(tool, tag)}\` and \`cd ${tool} && node src/update-tool.ts\`, `
      + "which repeats the install, renames the finished node_modules in and advances. This finding clears when node_modules holds what the release declares." };
}
