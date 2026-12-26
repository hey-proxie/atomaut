/**
 * The copies of a checkout that faults are made in, so that the working tree is never written. Each run of break-check keeps its copies in one directory of the system's temporary directory, named
 * after its own process, so that a later run removes what a killed one left.
 */
import { appendFile, cp, mkdir, mkdtemp, readdir, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { attemptAsync } from "../lib/attempt.ts";
import type { UnitControl } from "../ticket-mode/jobserver/index.types.ts";
import { gitIn, pathsOf } from "./git.ts";

const PREFIX = "atomaut-break-check-";
const RUN_DIRECTORY = new RegExp(String.raw`^${PREFIX}(\d+)-(\d+)-`);
/** The file of a run's directory that lists the scopes it started. */
const SCOPES = "scopes";
/** The field of `/proc/<pid>/stat` after the name's closing bracket that holds the start time. */
const START_FIELD = 19;

const PACKAGES = "node_modules";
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
  await Promise.all(scopes.map((scope) => attemptAsync(() => control.systemctl(["kill", "--signal=SIGKILL", scope]))));
  await rm(directory, { recursive: true, force: true });
}

/** The files git does not ignore in the checkout at `root`, copied to `into`, with its packages linked and a repository of its own, since tests ask git for the tree. */
export async function makeCopy(root: string, into: string): Promise<void> {
  const listed = pathsOf(await gitIn(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]));
  await mkdir(into, { recursive: true });
  for (const path of listed) await copyFileOf(root, into, path);
  await makeRepository(into);
  await linkPackages(root, into);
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
  await gitIn(directory, ["add", "--all"]);
  await gitIn(directory, [...settings, "commit", "--quiet", "--no-verify", "--allow-empty", "--message=the copy break-check breaks"]);
}

/** A `node_modules` in `into` of links to the entries of the checkout at `root`, but for the cache, which the copy keeps of its own. */
async function linkPackages(root: string, into: string): Promise<void> {
  const listed = await attemptAsync(() => readdir(join(root, PACKAGES)));
  const entries = listed.ok ? listed.value.filter((entry) => entry !== OWN_CACHE) : [];
  await mkdir(join(into, PACKAGES), { recursive: true });
  await Promise.all(entries.map((entry) => symlink(join(root, PACKAGES, entry), join(into, PACKAGES, entry))));
}
