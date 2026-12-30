/**
 * The copies of a checkout that faults are made in, so that the working tree is never written. Each run of break-check keeps its copies in one directory of the system's temporary directory, named
 * after its own process, so that a later run removes what a killed one left.
 */
import { createHash } from "node:crypto";
import type { Dirent } from "node:fs";
import { appendFile, cp, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, sep } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import type { UnitControl } from "../../ticket-mode/jobserver/index.types.ts";
import { gitIn, pathsOf } from "../git.ts";
import type { CopyOptions, Places } from "../index/copies.types.ts";
import { clearScope } from "../one-run/limited-run.ts";
import { sourceHashOf } from "../source-hash.ts";

const PREFIX = "atomaut-break-check-";
const RUN_DIRECTORY = new RegExp(String.raw`^${PREFIX}(\d+)-(\d+)-`);
/** The file of a run's directory that lists the scopes it started. */
const SCOPES = "scopes";
/** The field of `/proc/<pid>/stat` after the name's closing bracket that holds the start time. */
const START_FIELD = 19;

const PACKAGES = "node_modules";
const ROOT_ONLY: CopyOptions = { linked: { packages: [PACKAGES], paths: [] }, leftOut: null, folder: "" };
const OWN_CACHE = ".cache";
const COPY_GIT_SETTINGS = ["user.name=break-check", "user.email=break-check@localhost.invalid", "commit.gpgsign=false", "core.hooksPath=/dev/null", "maintenance.auto=false", "gc.auto=0"];

/** A new directory for this process's copies, under `under`. */
export async function makeRunDirectory(under: string = tmpdir()): Promise<string> {
  const start = (await processStartOf(process.pid)) ?? "0";
  return mkdtemp(join(under, `${PREFIX}${process.pid}-${start}-`));
}

/** When the process `pid` started, in the clock ticks of `/proc`; `0` where that is not to be read but the process lives; null when it is gone. */
export async function processStartOf(pid: number): Promise<string | null> {
  const stat = await attemptAsync(() => readFile(`/proc/${pid}/stat`, "utf8"));
  if (stat.ok) return stat.value.slice(stat.value.lastIndexOf(")") + 2).split(" ", START_FIELD + 1)[START_FIELD] ?? "0";
  return process.platform !== "linux" && isSignalled(pid) ? "0" : null;
}

/** Whether the process `pid` lives, where `/proc` is not there to read. */
function isSignalled(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Note in `directory` that the scope `name` is about to start. */
export const noteScope = (directory: string, name: string): Promise<void> => appendFile(join(directory, SCOPES), `${name}\n`);

/** Remove, from `under`, the directory of every run whose process is gone, ending its scopes through `control`. One of another account, which cannot be removed, is left. */
export async function removeStale(control: UnitControl, under: string = tmpdir()): Promise<void> {
  const names = await readdir(under);
  await Promise.all(names.map((name) => removeIfStale(control, under, name)));
}

async function removeIfStale(control: UnitControl, under: string, name: string): Promise<void> {
  const owner = RUN_DIRECTORY.exec(name);
  if (owner === null || (await processStartOf(Number(owner[1]))) === owner[2]) return;
  await attemptAsync(() => removeLeft(control, join(under, name)));
}

/** End, through `control`, the scopes a run noted in `directory`, and remove it. */
async function removeLeft(control: UnitControl, directory: string): Promise<void> {
  const noted = await attemptAsync(() => readFile(join(directory, SCOPES), "utf8"));
  const scopes = noted.ok ? noted.value.split("\n").filter(Boolean) : [];
  await Promise.all(scopes.map((scope) => clearScope(control, scope)));
  await rm(directory, { recursive: true, force: true });
}

/** The files git does not ignore in the checkout at `root`, copied to `into`, with its packages linked and a repository of its own, since tests ask git for the tree. `linked` says what is linked, `leftOut` what is not copied, and `folder` is made where the command runs. */
export async function makeCopy(root: string, into: string, { linked, leftOut, folder }: CopyOptions = ROOT_ONLY): Promise<void> {
  const listed = pathsOf(await gitIn(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]));
  await mkdir(into, { recursive: true });
  for (const path of listed) if (path !== leftOut) await copyFileOf(root, into, path);
  await makeRepository(into);
  const realRoot = await realpath(root);
  for (const packages of linked.packages) await linkEntries({ root, realRoot, into }, packages);
  for (const path of linked.paths) if (!linked.packages.includes(path)) await linkPath(root, into, path);
  await mkdir(join(into, folder), { recursive: true });
}

/** The ignored `node_modules` directories of the checkout at `root`, the root's among them. */
export async function packageDirectoriesOf(root: string): Promise<string[]> {
  const ignored = pathsOf(await gitIn(root, ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"]));
  const found = ignored.map((path) => path.replace(/\/$/, "")).filter((path) => basename(path) === PACKAGES);
  return [...new Set([PACKAGES, ...found])];
}

/** A hash of every file of the copy at `copy`, but for its repository and packages: it changes with any change to what was copied, whether or not git would see it. */
export async function treeOfCopy(copy: string): Promise<string> {
  const hash = createHash("sha256");
  const lines = await linesOf(copy, "");
  for (const line of lines) hash.update(line);
  return hash.digest("hex");
}

/** A line for each file and link under the folder `under` of `copy`, in the order of their names. */
async function linesOf(copy: string, under: string): Promise<string[]> {
  const entries = await readdir(join(copy, under), { withFileTypes: true });
  const kept = entries.filter(({ name }) => name !== ".git" && name !== PACKAGES).toSorted((a, b) => a.name.localeCompare(b.name));
  const lines = await Promise.all(kept.map((entry) => lineOf(copy, join(under, entry.name), entry)));
  return lines.flat();
}

async function lineOf(copy: string, path: string, entry: Dirent): Promise<string[]> {
  if (entry.isDirectory()) return linesOf(copy, path);
  const content = entry.isSymbolicLink() ? await readlink(join(copy, path)) : sourceHashOf(await readFile(join(copy, path), "latin1"));
  return [`${JSON.stringify([path, content])}\n`];
}

/** Copy the file or link `path` of the checkout at `root` to `into`; one that is deleted in the working tree is left out. */
async function copyFileOf(root: string, into: string, path: string): Promise<void> {
  await mkdir(dirname(join(into, path)), { recursive: true });
  const copied = await attemptAsync(() => cp(join(root, path), join(into, path), { verbatimSymlinks: true, recursive: true }));
  if (!copied.ok && (copied.error as NodeJS.ErrnoException).code !== "ENOENT") throw copied.error;
}

async function makeRepository(directory: string): Promise<void> {
  const settings = COPY_GIT_SETTINGS.flatMap((setting) => ["-c", setting]);
  await gitIn(directory, ["init", "--quiet"]);
  await gitIn(directory, ["add", "--all", "--force"]);
  await gitIn(directory, [...settings, "commit", "--quiet", "--no-verify", "--allow-empty", "--message=the copy break-check breaks"]);
}

/** In the copy `places` names, a directory `packages` of links to the entries of the checkout's, but for the cache, which the copy keeps of its own. */
async function linkEntries(places: Places, packages: string): Promise<void> {
  const listed = await attemptAsync(() => readdir(join(places.root, packages)));
  const entries = listed.ok ? listed.value.filter((entry) => entry !== OWN_CACHE) : [];
  await mkdir(join(places.into, packages), { recursive: true });
  await Promise.all(entries.map((entry) => linkEntry(places, join(packages, entry))));
}

/**
 * Link the package entry `path` as `places` says. A link to a package of the checkout's own, as a workspace makes, leads to the copy's, or a fault in that package would not be seen; a `@scope` directory may hold such links.
 */
async function linkEntry(places: Places, path: string): Promise<void> {
  const { root, realRoot, into } = places;
  if (basename(path).startsWith("@")) return linkEntries(places, path);
  const found = await attemptAsync(() => realpath(join(root, path)));
  const own = found.ok ? relative(realRoot, found.value) : "..";
  const isInside = !own.startsWith("..") && !own.split(sep).includes(PACKAGES);
  const isOwnSource = isInside && !(await isHoldingIgnored(root, own));
  await symlink(isOwnSource ? join(into, own) : join(root, path), join(into, path));
}

/** Whether the folder `own` of the checkout at `root` holds, or is, something git ignores beside packages, such as a build a copy would lack. */
async function isHoldingIgnored(root: string, own: string): Promise<boolean> {
  const listed = await gitIn(root, ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory", "--", own]);
  return pathsOf(listed).some((path) => basename(path) !== PACKAGES);
}

/** Link the ignored `path` of the checkout at `root` into `into`. */
async function linkPath(root: string, into: string, path: string): Promise<void> {
  await mkdir(dirname(join(into, path)), { recursive: true });
  await symlink(join(root, path), join(into, path));
}
