// @ts-check
/**
 * herdr web ui's prebuilt release: what counts as a built plugin, and the copy of its release the terminal service runs (HEY-78).
 *
 * Since 0.5.x the plugin's source is not built. Its install step downloads a signed server into `<root>/.ovis/server/releases/<name>` and points `<root>/.ovis/server/bin` at the one that runs, so a root
 * with no `node_modules` and no `dist` is whole. The release that runs is read through that link, never picked from `releases/`, so atomaut cannot disagree with the plugin about which it is. A
 * `from-source` file beside the link is the plugin's record that it was told to run its source instead, and then no release counts.
 *
 * The terminal runs a copy under the agent-org home: a plugin update deletes the plugin's folder, and it did so under a running server.
 * @module
 */
import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, statSync, utimesSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { agentOrgHome } from "../paths.ts";
import type { Env } from "../paths.types.ts";

/** What a release must hold to run: the server and the browser client it serves. */
const RELEASE_FILES = ["ovis-server", join("dist", "index.html")] as const;

/** The launcher a release may hold. The plugin's installer leaves it out when it cannot fetch or run it, and the server then runs without it. */
const LAUNCHER = join("bin", "ovis-launcher");

/** The folders the build of a plugin with no release leaves in its root: its dependencies and its built code. A root without either cannot run (A11-469). */
const PLUGIN_BUILD = ["node_modules", "dist"] as const;

/** A folder a copy is made in before it is renamed into place, named for the process that makes it. */
const STAGE_PREFIX = ".stage-";

/** The release a plugin runs: its folder, that folder's name, such as `0.5.16-615f970e`, and whether it holds a launcher. */
export type PluginRelease = Readonly<{ directory: string; name: string; launcher: boolean }>;

/** What finding a release asks of the machine: whether a path exists, and its real path, or null when nothing is there. The default real path is this machine's; a stand-in for the files brings its own. */
export type PluginFiles = Readonly<{ exists: (path: string) => boolean; realpath?: (path: string) => string | null }>;

const serverDir = (root: string) => join(root, ".ovis", "server");

const runsFromSource = (root: string, exists: (path: string) => boolean): boolean => exists(join(serverDir(root), "from-source"));

const hasLauncher = (directory: string, exists: (path: string) => boolean): boolean => exists(join(directory, LAUNCHER));

/** Whether `directory` holds everything a release needs to run, each asked of `exists`. */
export const isWholeRelease = (directory: string, exists: (path: string) => boolean): boolean => RELEASE_FILES.every((file) => exists(join(directory, file)));

/** The folders of a source build that the plugin at `root` does not have, each asked of `exists`. */
export const missingSourceBuild = (root: string, exists: (path: string) => boolean): readonly string[] => PLUGIN_BUILD.filter((folder) => !exists(join(root, folder)));

/** What the plugin at `root` lacks to run, asked of `files`: nothing when it has a release, else what a source build would be missing. */
export const missingPluginBuild = (root: string, files: PluginFiles): readonly string[] => (pluginRelease(root, files) === null ? missingSourceBuild(root, files.exists) : []);

/** The release the plugin at `root` runs, asked of `files`: the whole folder under `releases/` that its `bin` link names, or null when it has none. */
export function pluginRelease(root: string, files: PluginFiles): PluginRelease | null {
  const { exists, realpath = realpathOrNull } = files;
  const releases = realpath(join(serverDir(root), "releases"));
  const directory = realpath(join(serverDir(root), "bin"));
  if (releases === null || directory === null || !isRunnable(root, { releases, directory }, exists)) return null;
  return { directory, name: basename(directory), launcher: hasLauncher(directory, exists) };
}

/** The real path of `path`, or null when nothing is there. */
function realpathOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/** Whether the plugin at `root` runs `directory`, asked of `exists`: a whole release in its `releases` folder, and not set aside for its source. */
const isRunnable = (root: string, { releases, directory }: Readonly<{ releases: string; directory: string }>, exists: (path: string) => boolean): boolean =>
  !runsFromSource(root, exists) && dirname(directory) === releases && isWholeRelease(directory, exists);

const stagedReleases = (env: Env, home: string) => join(agentOrgHome(env, home), "terminal", "releases");

/** Where the terminal service's copy of the release called `name` is, under the agent-org home that `env` and `home` name. */
export const stagedReleaseDirectory = (env: Env, home: string, name: string): string => join(stagedReleases(env, home), name);

/**
 * Makes the terminal's copy of `release` when it is not there whole, and drops the copies no unit needs: all but this one and the one used before it, which a server not yet restarted still runs.
 * @param release the plugin's release to copy
 * @param env the environment that names the agent-org home
 * @param home the person's home directory
 * @returns the copy's folder
 */
export function stageRelease(release: PluginRelease, env: Env, home: string): string {
  const staged = stagedReleaseDirectory(env, home, release.name);
  if (!isWholeCopy(staged, release)) {
    copyIntoPlace(release.directory, staged);
    prune(dirname(staged), release.name);
  }
  markUsed(staged);
  return staged;
}

/** Whether the copy at `staged` holds all that `release` runs with: one made before the release had a launcher does not. */
const isWholeCopy = (staged: string, release: PluginRelease): boolean => isWholeRelease(staged, existsSync) && (!release.launcher || hasLauncher(staged, existsSync));

/** Sets the time of the copy at `staged` to now: a copy's time is when it was last asked for, which is what `prune` orders them by. */
function markUsed(staged: string): void {
  const now = new Date();
  utimesSync(staged, now, now);
}

/** Copies `source` beside `target` and renames it there, so `target` never names half a release. */
function copyIntoPlace(source: string, target: string): void {
  const stage = join(dirname(target), `${STAGE_PREFIX}${process.pid}`);
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  remove(stage);
  copyThrough(source, stage, target);
}

/** Copies `source` into the folder `stage` and moves that to `target`, leaving no `stage` behind however it ends. */
function copyThrough(source: string, stage: string, target: string): void {
  try {
    cpSync(source, stage, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
    replace(target, stage);
  } finally {
    remove(stage);
  }
}

/** Puts the folder `stage` where `target` is, or was. */
function replace(target: string, stage: string): void {
  remove(target);
  renameSync(stage, target);
}

const remove = (path: string) => rmSync(path, { recursive: true, force: true });

/** Removes every copy in `releases` but `current` and the last used other one, and what a killed copy left behind. */
function prune(releases: string, current: string): void {
  const entries = readdirSync(releases).filter((name) => name !== current);
  const older = entries.filter((name) => !name.startsWith(STAGE_PREFIX))
    .map((name) => ({ name, usedAt: statSync(join(releases, name)).mtimeMs }))
    .toSorted((a, b) => b.usedAt - a.usedAt)
    .slice(1);
  const abandoned = entries.filter((name) => name.startsWith(STAGE_PREFIX) && !isAlive(Number(name.slice(STAGE_PREFIX.length))));
  for (const name of [...older.map((entry) => entry.name), ...abandoned]) remove(join(releases, name));
}

/** Whether the process `pid` runs: one that may not be signalled does, and is another person's. */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}
