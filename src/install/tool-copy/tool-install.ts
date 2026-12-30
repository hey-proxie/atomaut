// @ts-check
/** The version folders of an installed tool: building one from a release tag in the mirror, giving a release folder its UI build, and removing those nothing uses. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { compareReleaseTags, isReleaseTag } from "../../lib/versions/release-tag.ts";
import { pinnedPnpm } from "../programs/pnpm.ts";
import { doesDeclareUiBuild, ensureUiBuild, hasUiBuild, uiBuildAttached } from "../update/ui-asset.ts";
import type { UiAttached, UiSource } from "../update/ui-asset.types.ts";
import { pathAfterHomeMove } from "./tool-home-migration.ts";
import type { Build, BuildRequest, CompleteUiBuildRequest, ErrorWithStderr, FolderBuild, ManifestDependencies, PruneRequest, ReleaseUiCheck, UiBuildOutcome } from "./tool-install.types.ts";
import { currentVersionName } from "./tool-install/current-version.ts";
import { mirrorUiSource } from "./tool-install/git-mirror.ts";
import { withUpdateLock } from "./tool-install/update-lock.ts";
import { mirrorPath, versionFolder, versionNameOf, versionsDirectory } from "./tool-versions.ts";

/** The dependency install every release folder is given: production dependencies only, from no lockfile, running no script. The flags `update-tool.ts` has always used. */
export const PNPM_INSTALL = ["install", "--prod", "--no-frozen-lockfile", "--ignore-scripts", "--ignore-workspace"];
/** Inside what a person waits for on a first install, and inside a timer's run. */
const INSTALL_TIMEOUT_MS = 240_000;

/**
 * Whether the release `tag` has its UI build for this machine (A11-284): a version folder that holds the build is attached, whatever the release now answers, and any other is asked for.
 *
 * @param release the release to check
 * @param release.tool the tool's install directory
 * @param release.tag the release's tag
 * @param release.ui where its UI build is fetched from, the mirror's releases by default
 */
export const uiBuildReleased = ({ tool, tag, ui = mirrorUiSource(tool) }: ReleaseUiCheck): UiAttached => (hasUiBuild(versionFolder(tool, tag)) ? "attached" : uiBuildAttached(ui, tag));

/**
 * Fetch the UI build of the release folder `root` when it declares one and has none, behind the update lock so it never races an update: what `doctor --fix` and the ui server's heal run.
 * `ui` is where the build is fetched from (the mirror's releases by default). Returns the line to say and whether it failed. A folder that is not a release, ships no build, or has its build is left alone and says so; a lock another update holds is a failure that says so.
 */
export function fetchMissingUiBuild(root: string, ui?: UiSource): UiBuildOutcome {
  const name = versionNameOf(root);
  if (name === null || !isReleaseTag(name)) return { line: "not a release folder, so there is no build to fetch", failed: false };
  if (!doesDeclareUiBuild(root)) return { line: `${name} ships no UI build`, failed: false };
  if (hasUiBuild(root)) return { line: `the UI build of ${name} is in place`, failed: false };
  return fetchUnderUpdateLock(root, name, ui);
}

function fetchUnderUpdateLock(root: string, name: string, ui: UiSource | undefined): UiBuildOutcome {
  const tool = dirname(dirname(root));
  try {
    const done = withUpdateLock(tool, () => completeUiBuild({ tool, name, ...(ui !== undefined && { ui }) }));
    return done.state === "failed" ? { line: `the UI build of ${name} could not be fetched: ${done.reason}`, failed: true } : { line: done.said ?? `the UI build of ${name} is in place`, failed: false };
  } catch (error) {
    return { line: `the UI build of ${name} was not fetched now: ${String((error as Error).message).split("\n", 1)[0]}`, failed: true };
  }
}

/**
 * Give the version folder `name` the UI build its release ships, when the release declares one and the folder has none (A11-191). Used on the current folder when an update finds nothing newer: the
 * release that first ships the build is installed by the previous version's update, which fetches nothing, so the new version's own update completes it.
 *
 * @param opts what is needed to give the folder its build
 * @param opts.tool the tool's install directory
 * @param opts.name the version folder's name
 * @param opts.ui where the build is fetched from, the mirror's releases by default
 */
export function completeUiBuild({ tool, name, ui = mirrorUiSource(tool) }: CompleteUiBuildRequest): Build {
  const folder = versionFolder(tool, name);
  const step = ensureUiBuild({ folder, name, source: ui });
  return step.state === "failed" ? { state: "failed", folder, reason: step.reason } : { state: "present", folder, ...(step.said !== undefined && { said: step.said }) };
}

/**
 * Build `versions/<name>` from `ref` in the mirror: `git archive` into `<name>.partial`, the pinned pnpm install when the release declares dependencies, then a rename into place, so a failed or killed
 * build never leaves a half folder and a folder that is there is whole. A folder that is there is not built again, but it is given its UI build when its release declares one and it has none.
 * `pnpm` is the install's command (the pinned one in production); `exec` runs it; `unpacker` runs `git archive` and `tar`; `ui` is where the release's UI build is fetched from, which a release before the marker never asks.
 *
 * THE UI BUILD IS FETCHED BEFORE THE DEPENDENCY INSTALL (A11-191): the likeliest failure is a release whose asset CI has not attached yet, and it should cost an unpack, not a pnpm install, each time
 * the timer tries again. A build that cannot be had fails the whole build, so the version never becomes current without it.
 *
 * @param opts what the build works from
 * @param opts.tool the tool's install directory
 * @param opts.name the version folder's name
 * @param opts.ref the git ref the release is unpacked from
 * @param opts.exec runs the install, as `execFileSync` does by default
 * @param opts.pnpm the pnpm command for the install, the pinned one by default
 * @param opts.ui where the release's UI build is fetched from
 * @param opts.unpacker runs `git archive` and `tar`, as `execFileSync` does by default
 */
export function buildVersion({ tool, name, ref, exec = execFileSync, pnpm = pinnedPnpm, ui = mirrorUiSource(tool), unpacker = execFileSync }: BuildRequest): Build {
  const folder = versionFolder(tool, name);
  if (existsSync(join(folder, "src", "bin.ts"))) return completeUiBuild({ tool, name, ui });
  const partial = `${folder}.partial`;
  return buildBeside({ tool, name, ref, exec, pnpm, ui, unpacker, folder, partial, archive: `${partial}.tar` });
}

function buildBeside(build: FolderBuild): Build {
  try {
    return buildAndRename(build);
  } catch (error) {
    return abandonBuild(build, error);
  }
}

function buildAndRename(build: FolderBuild): Build {
  unpackRelease(build);
  const fetched = ensureUiBuild({ folder: build.partial, name: build.name, source: build.ui });
  if (fetched.state === "failed") throw new Error(fetched.reason);
  if (dependenciesIn(build.partial).length > 0) installDependencies(build);
  renameSync(build.partial, build.folder);
  return { state: "built", folder: build.folder, ...(fetched.said !== undefined && { said: fetched.said }) };
}

function unpackRelease({ tool, ref, unpacker, folder, partial, archive }: FolderBuild): void {
  rmSync(partial, { recursive: true, force: true });
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  unpacker("git", ["-C", mirrorPath(tool), "archive", "--format=tar", `--output=${archive}`, ref], { env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"] });
  unpacker("tar", ["-xf", archive, "-C", partial], { stdio: ["ignore", "pipe", "pipe"] });
  rmSync(archive, { force: true });
  if (!existsSync(join(partial, "src", "bin.ts"))) throw new Error(`${ref} holds no src/bin.ts, so it is not a release of atomaut`);
}

/**
 * Runs the pinned pnpm install in the partial folder, with the node this process runs on first in its PATH: pnpm's shim is `#!/usr/bin/env node`, and a unit's PATH need not hold that node.
 *
 * @param build the build the install belongs to
 * @param build.exec runs the install
 * @param build.pnpm the pnpm command for the install
 * @param build.partial the folder the install runs in
 */
function installDependencies({ exec, pnpm, partial }: FolderBuild): void {
  const invocation = pnpm(PNPM_INSTALL);
  const environment = { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: "0", PATH: [dirname(process.execPath), process.env.PATH ?? ""].filter((directory) => directory !== "").join(delimiter) };
  exec(invocation.command, invocation.args, { cwd: partial, env: environment, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: INSTALL_TIMEOUT_MS });
  if (!existsSync(join(partial, "node_modules"))) throw new Error(`\`pnpm ${PNPM_INSTALL.join(" ")}\` finished and left no node_modules in ${partial}`);
}

function abandonBuild({ folder, partial, archive }: FolderBuild, error: unknown): Build {
  rmSync(partial, { recursive: true, force: true });
  rmSync(archive, { force: true });
  const text = String((error as ErrorWithStderr)?.stderr || (error as Error)?.message || error).trim();
  return { state: "failed", folder, reason: text.split("\n").filter((line) => line.trim() !== "").slice(-3).join(" | ") || "no output" };
}

/** `dependencies` of the `package.json` in `folder`: none when there is no file or it names none. */
function dependenciesIn(folder: string): string[] {
  try {
    const manifest = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as ManifestDependencies;
    return Object.keys(manifest.dependencies ?? {});
  } catch {
    return [];
  }
}

/**
 * Remove each version folder nothing uses (A11-169): not `current`, not the newest older release that holds a UI build (the board's fallback while `current` has none), not the folder of the process
 * pruning, and not one a run that still has a workspace (live or parked) names. A parked run
 * counts as using its version, because an answer resumes it on its old settings. A folder is compared by its real path too: a run started before the tool home moved names it at the old
 * home (HEY-280), which holds a link, or nothing on a host that moved before one was left. `inUse` is the queue's, read by the caller; a caller that could not read it prunes nothing. A leftover
 * `.partial` folder of an earlier failed build is removed too. @returns the names removed
 *
 * @param prune what the prune works from
 * @param prune.tool the tool's install directory
 * @param prune.inUse the names of the versions a run still uses
 * @param prune.self the folder of the process pruning
 */
export function pruneVersions({ tool, inUse, self }: PruneRequest): string[] {
  const directory = versionsDirectory(tool);
  if (!existsSync(directory)) return [];
  const keep = foldersToKeep(tool, inUse, self);
  const removed: string[] = [];
  for (const name of readdirSync(directory)) {
    if (didRemoveUnlessKept(directory, name, keep)) removed.push(name);
  }
  return removed;
}

function foldersToKeep(tool: string, inUse: readonly string[], self: string): Set<string> {
  const current = currentVersionName(tool);
  return new Set([self, ...inUse, ...[current, fallbackBuildOf(tool, current)].flatMap((name) => (name === null ? [] : [versionFolder(tool, name)]))].map((path) => pathAfterHomeMove(resolve(path), dirname(dirname(tool)))).flatMap((path) => [path, safeRealpath(path)]));
}

/**
 * True only for a removed version, which is what a prune reports: a leftover `.partial` is removed without being named.
 * @param directory the folder of the versions
 * @param name the entry to look at
 * @param keep the folders that stay
 */
function didRemoveUnlessKept(directory: string, name: string, keep: ReadonlySet<string>): boolean {
  const folder = join(directory, name);
  const isLeftover = name.endsWith(".partial") || name.endsWith(".partial.tar");
  if (!isLeftover && isKept(folder, keep)) return false;
  rmSync(folder, { recursive: true, force: true });
  return !isLeftover;
}

function isKept(folder: string, keep: ReadonlySet<string>): boolean {
  return keep.has(resolve(folder)) || keep.has(safeRealpath(folder));
}

/**
 * The release a board serves while `current` has no UI build of its own (A11-284's fallback): the newest release older than `current` whose folder holds its build. Kept by {@link pruneVersions}, so
 * the board shows the previous build (Updating, then Back) and not an Updating page with nothing behind it. Null when `current` is not a release or no older one has a build.
 *
 * @param tool the tool's install directory
 * @param current the version `current` names, or null when there is none
 */
function fallbackBuildOf(tool: string, current: string | null): string | null {
  if (current === null || !isReleaseTag(current)) return null;
  const older = readdirSync(versionsDirectory(tool)).filter((name) => isReleaseTag(name) && compareReleaseTags(name, current) < 0).toSorted((a, b) => compareReleaseTags(b, a));
  return older.find((name) => hasUiBuild(versionFolder(tool, name))) ?? null;
}

function safeRealpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}
