/**
 * The plugin copies a herdr server has not freed yet (HEY-87).
 *
 * From herdr 0.9.5 every `herdr plugin install` makes a new folder, `plugins/github-installations/<plugin>/<pid>-<generation>`, with the plugin's files in its `checkout/`. A running herdr server holds a shared lock
 * on the `.in-use` file of every installation it has loaded, and herdr's own cleanup frees an installation only when `plugins.json` no longer names it and nothing holds that lock. The cleanup runs when a server
 * starts, so older copies stay on disk until herdr restarts. A reinstall loop (HEY-78) left 18 of them, about 8 GB.
 *
 * atomaut never deletes them and never restarts herdr (ADR 0001 of HEY-87): deleting would bypass the lease that protects a running server, and a restart ends every pane, which is a person's step (A11-223). This
 * module reads the folders and says what herdr would free, by herdr's own rule, and `doctor` shows the row.
 * @module
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import type { Check } from "../doctor/rows/check-row.types.ts";
import type { Folders, Found, HerdrCopies, HerdrCopiesDependencies, HerdrCopy, Unreadable } from "./herdr-copies.types.ts";

const INSTALLATIONS = join("plugins", "github-installations");
const IN_USE = ".in-use";
const CHECKOUT = "checkout";
const ROW = "herdr plugin copies";
const UNREADABLE_ROW = "herdr plugin installations";

/** From this many left copies the row warns: one copy after a normal tag move is expected until herdr restarts, three or more is a loop or a long-running herdr. */
const WARN_COPIES = 3;
const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
const DU_TIMEOUT_MS = 20_000;

/** The step that frees them: the commands `docs/guide/services.md` gives for a herdr upgrade, and the reason they are a person's. */
const FREE_STEP = "at a quiet moment, with no live run on the board, run `atomaut stop herdr` then `atomaut start herdr`: herdr frees every copy nothing uses when it starts (every pane restarts once)";

/**
 * The installations herdr would free, by herdr's own cleanup rule: an installation is current when the canonical `plugin_root` of any entry of `pluginsJson` is inside its `checkout`, and every other one with
 * an `.in-use` file is left. One with no `.in-use` file is never reclaimed by herdr, so it is only counted. `configDirectory` is herdr's configuration folder; `dependencies` reads the machine's disk unless a test hands in its own.
 *
 * Null when there is nothing to say: herdr before 0.9.5 has no `github-installations`, and a missing or unreadable `plugins.json` leaves nothing to call left (herdr's own cleanup is as careful).
 * A `github-installations` folder, or a plugin folder in it, that is there and cannot be read is not empty: it is in `unreadable`, and the row says it cannot count. Nothing is changed on disk.
 * @param configDirectory herdr's configuration folder
 * @param pluginsJson the text of `plugins.json`, or null when there is none
 * @param dependencies what reading the installations asks of the machine
 */
export function readHerdrCopies(configDirectory: string, pluginsJson: string | null, dependencies: HerdrCopiesDependencies = realHerdrCopiesDependencies): HerdrCopies | null {
  const directory = join(configDirectory, INSTALLATIONS);
  const plugins = dependencies.folders(directory);
  if (plugins.kind === "absent") return null;
  if (plugins.kind === "unreadable") return { dir: directory, left: [], untracked: 0, bytes: 0, unreadable: [{ path: directory, why: plugins.why }] };
  const roots = pluginsJson === null ? null : protectedRoots(pluginsJson, dependencies);
  return roots === null ? null : copiesIn(installationsIn(directory, plugins.names, dependencies), roots, dependencies);
}

/**
 * The copies among the `installations` of a `dir` (with its `unreadable` folders), given the canonical `roots` `plugins.json` lists: the ones herdr would free, how many it never frees, and the folders that could not be read.
 * @param found the installations and unreadable folders under the installations folder
 * @param found.dir the installations folder
 * @param found.installations the copies found under it
 * @param found.unreadable the plugin folders that could not be read
 * @param roots the canonical roots `plugins.json` lists
 * @param dependencies what reading the installations asks of the machine
 */
function copiesIn({ dir: directory, installations, unreadable }: Found, roots: readonly string[], dependencies: HerdrCopiesDependencies): HerdrCopies {
  const waiting = installations.filter((installation) => !isCurrent(installation, roots, dependencies));
  const left = waiting.filter(({ path }) => dependencies.exists(join(path, IN_USE)));
  const bytes = left.length === 0 ? 0 : dependencies.usage(left.map(({ path }) => path));
  return { dir: directory, left, untracked: waiting.length - left.length, bytes, unreadable };
}

/**
 * The canonical `plugin_root` of every entry `pluginsJson` lists, whatever its source (herdr protects every listed entry, not one per repository), or null when it is not a list.
 * @param pluginsJson the text of `plugins.json`
 * @param dependencies what the disk answers, for the canonical paths
 */
function protectedRoots(pluginsJson: string, dependencies: HerdrCopiesDependencies): string[] | null {
  const roots = parsedList(pluginsJson)?.flatMap(rootOf);
  return roots === undefined ? null : roots.map((root) => canonicalPath(root, dependencies));
}

/**
 * `path` through its nearest existing ancestor's canonical path, read through `dependencies`, so a root and a checkout that are not there yet are compared on the same footing as ones that are.
 * @param path the path to make canonical
 * @param dependencies what the disk answers, for the canonical paths
 */
function canonicalPath(path: string, dependencies: HerdrCopiesDependencies): string {
  const real = dependencies.realpath(path);
  if (real !== null) return real;
  const parent = dirname(path);
  return parent === path ? resolve(path) : join(canonicalPath(parent, dependencies), basename(path));
}

function parsedList(text: string): unknown[] | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** The absolute `plugin_root` of one `entry` of `plugins.json`, as a list of one, or none. */
function rootOf(entry: unknown): string[] {
  const root = isRecord(entry) ? entry.plugin_root : undefined;
  return typeof root === "string" && isAbsolute(root) ? [root] : [];
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null;

/**
 * Every `<plugin>/<generation>` folder of `plugins` under `directory`, and the plugin folders that could not be read, listed through `dependencies`.
 * @param directory the installations folder
 * @param plugins the plugin folders in it
 * @param dependencies what reading the installations asks of the machine
 */
function installationsIn(directory: string, plugins: readonly string[], dependencies: HerdrCopiesDependencies): Found {
  const reads = plugins.map((plugin) => ({ path: join(directory, plugin), plugin, read: dependencies.folders(join(directory, plugin)) }));
  return {
    dir: directory,
    installations: reads.flatMap(({ path, plugin, read }) => (read.kind === "folders" ? read.names.map((generation) => ({ path: join(path, generation), plugin })) : [])),
    unreadable: reads.flatMap(({ path, read }) => (read.kind === "unreadable" ? { path, why: read.why } : [])),
  };
}

/**
 * Whether a root of `roots` (canonical, from `plugins.json`) is inside the `checkout` of the installation at `path`, compared as herdr does, by canonical paths read through `dependencies`.
 * @param installation the installation to check
 * @param installation.path the folder of the installation
 * @param roots the canonical roots `plugins.json` lists
 * @param dependencies what reading the installations asks of the machine
 */
function isCurrent({ path }: HerdrCopy, roots: readonly string[], dependencies: HerdrCopiesDependencies): boolean {
  const canonicalCheckout = canonicalPath(join(path, CHECKOUT), dependencies);
  return roots.some((root) => isInside(root, canonicalCheckout));
}

function isInside(path: string, folder: string): boolean {
  const from = relative(folder, path);
  const leavesFolder = from === ".." || from.startsWith(`..${sep}`) || isAbsolute(from);
  return !leavesFolder;
}

/**
 * The `herdr plugin copies` row: none when there is nothing to say; `ok` while fewer than three copies wait and they take under a gibibyte; a warning from there, with the step that frees them. A folder that
 * could not be read has a warning row of its own, since what is in it is not known, and when it is the installations folder itself there is no count to give. No form of either row has a `repair`:
 * `doctor --fix` never restarts herdr, because that ends every pane and is a person's step (A11-223). `copies` is read fresh, so the row clears once herdr has restarted.
 */
export function herdrCopiesChecks(copies: HerdrCopies | null): Check[] {
  if (copies === null) return [];
  const unreadable = copies.unreadable.length === 0 ? [] : [unreadableRow(copies.unreadable)];
  const cannotCount = copies.unreadable.some(({ path }) => path === copies.dir);
  return [...(cannotCount ? [] : [countRow(copies)]), ...unreadable];
}

function countRow(copies: HerdrCopies): Check {
  if (copies.left.length === 0) return passing(`no plugin copy waits for herdr to free it${untrackedSentence(copies)}`);
  return shouldWarn(copies) ? warning(copies) : waiting(copies);
}

/** The warning for the `unreadable` folders: the copies in them are not counted, and the account that runs atomaut has to be able to read them. */
function unreadableRow(unreadable: readonly Unreadable[]): Check {
  const named = unreadable.map(({ path, why }) => `${path} (${why})`).join(", ");
  const detail = `${named} cannot be read, so the plugin copies in ${plural(unreadable.length, "it", "them")} are not counted`;
  return { name: UNREADABLE_ROW, ok: true, detail, fix: `make ${unreadable[0].path} readable by the account that runs atomaut, then run \`atomaut doctor\` again`, warning: true };
}

const passing = (detail: string): Check => ({ name: ROW, ok: true, detail, fix: null });

/** Whether the `left` copies reach three, or their `bytes` a gibibyte, whichever comes first. */
function shouldWarn({ left, bytes }: HerdrCopies): boolean {
  const isHeavy = bytes !== null && bytes >= GIB;
  return left.length >= WARN_COPIES || isHeavy;
}

function warning(copies: HerdrCopies): Check {
  const { left, bytes } = copies;
  const taking = bytes === null ? "" : ` ${plural(left.length, "takes", "take")} ${formatBytes(bytes)}`;
  const folders = [...new Set(left.map(({ plugin }) => plugin))].join(", ");
  const detail = `${left.length} plugin ${plural(left.length, "copy", "copies")} herdr has not freed${taking} (${folders})${untrackedSentence(copies)}`;
  return { name: ROW, ok: true, detail, fix: FREE_STEP, warning: true };
}

function waiting(copies: HerdrCopies): Check {
  const { left, bytes } = copies;
  const size = bytes === null ? "" : ` (${formatBytes(bytes)})`;
  const older = `${left.length} older plugin ${plural(left.length, "copy", "copies")}${size}`;
  return passing(`${older} ${plural(left.length, "waits", "wait")} for herdr to free ${plural(left.length, "it", "them")} when it next starts${untrackedSentence(copies)}`);
}

/**
 * What is said of the `untracked` folders under `dir` that herdr never frees: nothing when there are none.
 * @param copies the copies whose untracked folders are said
 */
function untrackedSentence(copies: HerdrCopies): string {
  const { dir: directory, untracked } = copies;
  if (untracked === 0) return "";
  return `; ${untracked} ${plural(untracked, "folder herdr will not free (no .in-use file) is", "folders herdr will not free (no .in-use file) are")} under ${directory}`;
}

const plural = (count: number, one: string, many: string): string => (count === 1 ? one : many);

/** `bytes` in binary units: one decimal from a gibibyte, whole mebibytes below it, and "under 1 MB" under that. */
export function formatBytes(bytes: number): string {
  if (bytes >= GIB) return `${(bytes / GIB).toFixed(1)} GB`;
  if (bytes >= MIB) return `${Math.round(bytes / MIB)} MB`;
  return "under 1 MB";
}

/** What reading the installations asks of this machine's disk. */
export const realHerdrCopiesDependencies: HerdrCopiesDependencies = { folders: folderNames, exists: existsSync, realpath: canonical, usage: duBytes };

function folderNames(path: string): Folders {
  try {
    return { kind: "folders", names: readdirSync(path, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name) };
  } catch (error) {
    const why = errorCodeOf(error);
    return NOTHING_THERE.has(why) ? { kind: "absent" } : { kind: "unreadable", why };
  }
}

/** The errors that say there is no folder to read, rather than one that could not be read. */
const NOTHING_THERE: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR"]);

const errorCodeOf = (error: unknown): string => (isRecord(error) && typeof error.code === "string" ? error.code : "an unknown error");

function canonical(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/** `du -sk` over every one of `paths` at once, summed in bytes; null when it cannot start, times out, or does not name each path. A folder it could not read in full (du exits 1 and still prints a size) counts as far as it was read. */
function duBytes(paths: readonly string[]): number | null {
  if (paths.length === 0) return 0;
  const result = spawnSync("du", ["-sk", "--", ...paths], { encoding: "utf8", timeout: DU_TIMEOUT_MS });
  return result.error === undefined ? kibibytesIn(result.stdout, paths.length) : null;
}

/** The bytes the lines of `output`, from `du -sk`, add up to, or null unless there is one size line for each of `count` paths. */
function kibibytesIn(output: string, count: number): number | null {
  const sizes = output.split("\n").filter((line) => line !== "").map((line) => /^(\d+)\t/.exec(line)?.[1]);
  if (sizes.length !== count || sizes.includes(undefined)) return null;
  return sizes.reduce((total, size) => total + Number(size) * 1024, 0);
}
