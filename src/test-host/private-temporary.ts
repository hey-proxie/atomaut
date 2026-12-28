/**
 * Every removal goes through `requirePrivate`, since with `TMPDIR` unset a cleanup would otherwise resolve to the shared `/tmp`.
 */
import { randomBytes } from "node:crypto";
import { lstat, mkdir, mkdtemp, readdir, rmdir, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { SESSION_TMPDIR_ENV } from "../ticket-mode/memory-folder/environment.ts";
import type { DirectoryDetail, EntryDetail, FileDirectoryOptions, FindLeaksOptions, FinishRun, FinishRunOptions, Leak, LeakReportRequest, RunRootOptions, SuiteRun } from "./private-temporary.types.ts";
import { markRunRefused } from "./run-refusal.ts";

/** The env var the globalSetup publishes the run root in, and the workers read it from. */
export const RUN_ROOT_ENV = "A11Y_PRIVATE_TMP_RUN";
/** Where the runs live, overridable so a test can keep a fixture run out of the real base. */
export const BASE_ENV = "A11Y_PRIVATE_TMP_BASE";
/** A leak fails the run unless this is `report`, which names the leakers and passes. */
export const LEAK_POLICY_ENV = "A11Y_PRIVATE_TMP_LEAKS";
const RUN_PREFIX = "run-";
const ENTRIES_NAMED_PER_FILE = 5;
const NAMES_SHOWN_PER_DIRECTORY = 3;
/**
 * The runtime's caches in `TMPDIR` (tsx's, v8's and node's compile caches), which no test made and none can remove, so they are not a leak. Exact names only: `tsx-1000-x` is still a leak.
 */
const RUNTIME_CACHE = /^(?:(?:tsx|v8-compile-cache)-\d+|node-compile-cache)$/;

/**
 * Makes this test file's own directory under the run root and returns it, for the caller to point `TMPDIR` at, so `os.tmpdir()` and every child process the
 * test spawns land there.
 * @param given the test file's run root, path and project root, with the optional environment and base
 * @param given.runRoot the run root `setup` published, which must be under the base
 * @param given.testPath the absolute path of the test file
 * @param given.projectRoot the directory the test file's path is made relative to
 * @param given.env the environment to read the base from
 * @param given.base the directory the runs live in
 */
export async function makeFileDirectory({ runRoot, testPath, projectRoot, env: environment = process.env, base = privateBase(environment) }: FileDirectoryOptions): Promise<string> {
  const directory = join(requirePrivate(runRoot, base), fileDirectoryName(testPath, projectRoot));
  await mkdir(directory, { recursive: true });
  return directory;
}

/**
 * A test file's directory name: its path from the project root as ONE path segment, readable back into the path. `/` is `@-` and a literal `@` is `@@`, so the
 * name stays inside `[A-Za-z0-9_.@-]`. It is not `encodeURIComponent`, because its `%` breaks the `file:` URLs and systemd unit names that tests build from `TMPDIR`.
 * @param testPath the test file's path, under the project root
 * @param projectRoot the directory the test file's path is made relative to
 */
export function fileDirectoryName(testPath: string, projectRoot: string): string {
  return relative(projectRoot, testPath).replaceAll('@', "@@").replaceAll('/', "@-");
}

export function privateBase(environment: Readonly<NodeJS.ProcessEnv> = process.env, home: string = homedir()): string {
  return environment[BASE_ENV] || join(home, ".cache", "atomaut", "tmp");
}

/**
 * Throws unless `path` is a non-empty absolute path that is, or is inside, a `<base>/run-*` directory. The one gate every removal passes: `<base>` itself,
 * a sibling of it, `..` out of it and `/tmp` all fail, because their first segment under the base is not `run-*`.
 * @param path the path about to be removed
 * @param base the directory the runs live in
 */
export function requirePrivate(path: string | undefined, base: string): string {
  if (!path) throw new Error("private-tmp: refusing an empty or unset path; the cleanup would resolve to the shared temp directory");
  if (!isAbsolute(path)) throw new Error(`private-tmp: refusing the relative path ${JSON.stringify(path)}`);
  const resolved = resolve(path);
  const [run = ""] = relative(resolve(base), resolved).split(sep);
  if (!run.startsWith(RUN_PREFIX)) throw new Error(`private-tmp: refusing ${resolved}: not a run root or inside one under ${join(resolve(base), `${RUN_PREFIX}*`)}`);
  return resolved;
}

/**
 * rstest's globalSetup entry. Runs before the first test file and returns the teardown, which rstest also calls when a test failed.
 */
export default async function setup(): Promise<FinishRun> {
  const givenBase = process.env[BASE_ENV];
  const { base, runRoot } = await makeSuiteRun();
  process.env[BASE_ENV] = base;
  process.env[RUN_ROOT_ENV] = runRoot;
  return async () => {
    Reflect.deleteProperty(process.env, RUN_ROOT_ENV);
    if (givenBase === undefined) Reflect.deleteProperty(process.env, BASE_ENV);
    else process.env[BASE_ENV] = givenBase;
    await finishRun({ runRoot, base });
  };
}

/**
 * The run root of a suite and the base it is in: in the session's memory folder where its preload puts a test's folders (HEY-487), else under {@link privateBase}. A run that was given a base of its own keeps it.
 * @param environment the variables of the runner's process
 */
export async function makeSuiteRun(environment: NodeJS.ProcessEnv = process.env): Promise<SuiteRun> {
  const inMemory = await memoryRunRoot(environment);
  if (inMemory !== null) return { base: dirname(inMemory), runRoot: inMemory };
  const base = privateBase(environment);
  return { base, runRoot: await createRunRoot({ base }) };
}

/**
 * A run root asked for in the session's `TMPDIR`, which the session's preload makes in its memory folder when there is room. Null where it did not: no session, no preload, the drive, or a `TMPDIR` that takes no folder.
 * @param environment the variables of the runner's process
 */
async function memoryRunRoot(environment: NodeJS.ProcessEnv): Promise<string | null> {
  const session = environment[SESSION_TMPDIR_ENV];
  if (!session || (environment[BASE_ENV] ?? session) !== session) return null;
  const made = await folderIn(session);
  if (made === null) return null;
  if (dirname(made) !== resolve(session)) return made;
  await rmdir(made);
  return null;
}

/**
 * A folder for a run root made directly in `session`, or null where none can be: a process can outlive its run, whose sweep removed the folder.
 * @param session the session's `TMPDIR`
 */
async function folderIn(session: string): Promise<string | null> {
  try {
    return await mkdtemp(join(session, `${runName()}-`));
  } catch {
    return null;
  }
}

/**
 * The teardown: report, then remove. The removal is in a `finally` so a refused policy or a failed read still leaves no run root behind. A leak is reported on a passing run too, because a test that passes and leaves a directory behind is the one nobody looks at.
 * @param given the run root to report and remove, with the base, environment and output
 * @param given.runRoot the run root to report and remove
 * @param given.base the directory the runs live in
 * @param given.env the environment that decides whether a leak fails the run
 * @param given.write receives each line of the leak report
 */
export async function finishRun({ runRoot, base = privateBase(), env: environment = process.env, write = (line) => console.error(line) }: FinishRunOptions): Promise<void> {
  const leaks = await reportThenRemove({ runRoot, base, write });
  if (leaks.length === 0 || !isLeakFatal(environment)) return;
  markRunRefused(environment);
  throw new Error(`private-tmp: ${leaks.length} test file(s) left something in their private TMPDIR`);
}

async function reportThenRemove({ runRoot, base, write }: LeakReportRequest): Promise<Leak[]> {
  try {
    return await reportLeaks({ runRoot, base, write });
  } finally {
    await removeRunRoot(runRoot, base);
  }
}

async function reportLeaks({ runRoot, base, write }: LeakReportRequest): Promise<Leak[]> {
  const leaks = await findLeaks(runRoot, { base });
  for (const line of leakReport(leaks)) write(line);
  return leaks;
}

/**
 * Each test file whose directory still holds something, with what it holds. Absence of a directory is not a leak: a file whose worker never started has none. The runtime's own caches (`RUNTIME_CACHE`) are not a test's.
 * Only the names listed come from the directory read; `describe` annotates them and can never remove one, so an entry that cannot be read is still a leak.
 * @param runRoot the run root to read
 * @param options what the read is made from
 * @param options.base the directory the runs live in
 * @param options.now the moment of the read
 * @param options.describe the function that describes each entry
 */
export async function findLeaks(runRoot: string, { base = privateBase(), now = Date.now(), describe = describeEntry }: FindLeaksOptions = {}): Promise<Leak[]> {
  const root = requirePrivate(runRoot, base);
  const listing = await readdir(root, { withFileTypes: true });
  const directories = listing.filter((entry) => entry.isDirectory());
  const read = await Promise.all(directories.map(({ name }) => leakedIn({ root, name, now, describe })));
  return read.filter(({ entries }) => entries.length > 0).toSorted((a, b) => a.file.localeCompare(b.file));
}

async function leakedIn({ root, name, now, describe }: { root: string; name: string; now: number; describe: typeof describeEntry }): Promise<Leak> {
  const listing = await readdir(join(root, name));
  const entries = listing.filter((entry) => !RUNTIME_CACHE.test(entry)).toSorted(compareCodeUnits);
  const details = await Promise.all(entries.slice(0, ENTRIES_NAMED_PER_FILE).map((entry) => describe(join(root, name), entry, now)));
  return { file: testFileOf(name), entries, details };
}

/**
 * What `name` in `dir` is. ENOENT is `vanished` (it was listed, then removed before it was read); any other failure is `unreadable` with its code. An `lstat`,
 * so a symlink is reported as itself and never followed out of the run root.
 * @param directory the directory the entry is in
 * @param name the entry's name within `dir`
 * @param now the moment of the teardown read, in epoch milliseconds
 */
export async function describeEntry(directory: string, name: string, now: number): Promise<EntryDetail> {
  const path = join(directory, name);
  try {
    return await detailOfEntry(path, name, now);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" ? { name, kind: "vanished" } : { name, kind: "unreadable", reason: code ?? String(error) };
  }
}

async function detailOfEntry(path: string, name: string, now: number): Promise<EntryDetail> {
  const info = await lstat(path);
  const ageMs = Math.max(0, now - info.mtimeMs);
  if (!info.isDirectory()) return { name, kind: info.isFile() ? "file" : "other", ageMs };
  const listing = await readdir(path);
  const inside = listing.toSorted(compareCodeUnits);
  return { name, kind: "directory", count: inside.length, first: inside.slice(0, NAMES_SHOWN_PER_DIRECTORY), ageMs };
}

export function testFileOf(directoryName: string): string {
  return directoryName.replaceAll(/@([@-])/g, (_, mark) => (mark === "@" ? "@" : "/"));
}

/**
 * The report's lines: one per leaking file naming the file and what it left, then a total. Empty when nothing leaked, so a clean run adds nothing to the output.
 * Each line KEEPS its earlier text as a prefix and appends what each named entry is, so a log grep for `<file> left N in its TMPDIR` still matches.
 * @param leaks the test files that left something, sorted by file
 */
export function leakReport(leaks: Leak[]): string[] {
  if (leaks.length === 0) return [];
  const lines = leaks.map(({ file, entries, details }) => {
    const shown = entries.slice(0, ENTRIES_NAMED_PER_FILE).join(", ");
    const more = entries.length > ENTRIES_NAMED_PER_FILE ? `, ... and ${entries.length - ENTRIES_NAMED_PER_FILE} more` : "";
    const what = details.length > 0 ? `; ${details.map(describeDetail).join("; ")}` : "";
    return `  ${file} left ${entries.length} in its TMPDIR: ${shown}${more}${what}`;
  });
  return [`private-tmp: ${leaks.length} test file(s) left something in their private TMPDIR (removed with the run):`, ...lines];
}

function describeDetail(detail: EntryDetail): string {
  switch (detail.kind) {
    case "vanished": { return `${detail.name}: vanished before it could be read`;
    }
    case "unreadable": { return `${detail.name}: unreadable (${detail.reason})`;
    }
    case "file": { return `${detail.name}: file, modified ${ago(detail.ageMs)} before the teardown`;
    }
    case "other": { return `${detail.name}: not a file or directory, modified ${ago(detail.ageMs)} before the teardown`;
    }
    case "directory": { return describeDirectory(detail);
    }
  }
}

function describeDirectory(detail: DirectoryDetail): string {
  const what = detail.count === 0
    ? "empty directory"
    : `directory of ${detail.count} ${detail.count === 1 ? "entry" : "entries"} (${detail.first.join(", ")}${detail.count > detail.first.length ? ", ..." : ""})`;
  return `${detail.name}: ${what}, modified ${ago(detail.ageMs)} before the teardown`;
}

/**
 * `120ms`, `5.0s`, `3m07s`, `2h05m`: how long before the teardown, to the precision that tells a late writer from a removal that never ran.
 * @param ms the age in milliseconds
 */
function ago(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m${String(Math.floor(seconds % 60)).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}m`;
}

/**
 * Removes a run root one entry at a time, past anything inside it that goes by itself meanwhile. Refuses anything `requirePrivate` refuses.
 * @param runRoot the run root to remove
 * @param base the directory the runs live in
 * @param unlinkFile how one file is removed
 */
export async function removeRunRoot(runRoot: string, base: string = privateBase(), unlinkFile: typeof unlink = unlink): Promise<void> {
  await removeTree(requirePrivate(runRoot, base), unlinkFile);
}

/**
 * Removes one entry per call, never one recursive `rm` of a tree: a directory with that many children locked the kernel when a single `rmdir` removed it.
 * @param directory the directory to remove, with everything in it
 * @param unlinkFile how one file is removed
 */
async function removeTree(directory: string, unlinkFile: typeof unlink): Promise<void> {
  const listing = await readdir(directory, { withFileTypes: true });
  for (const entry of listing) {
    const path = join(directory, entry.name);
    await unlessGone(entry.isDirectory() ? removeTree(path, unlinkFile) : unlinkFile(path));
  }
  await rmdir(directory);
}

async function unlessGone(removal: Promise<void>): Promise<void> {
  try {
    await removal;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

function isLeakFatal(environment: NodeJS.ProcessEnv): boolean {
  return environment[LEAK_POLICY_ENV] !== "report";
}

/**
 * Whatever a test forgets lands in a directory only this run uses, and goes with it. The `run-` name and the base are an interface: a user tmpfiles rule ages `run-*` out of the base after a day, which clears the run of a process killed before its teardown; change either and that rule stops matching.
 * @param given the base, the moment that names the run and the process that owns it
 * @param given.base the directory the runs live in
 * @param given.now the moment that names the run, in the run's name
 * @param given.pid the process id that names the run
 */
export async function createRunRoot({ base = privateBase(), now = new Date(), pid = process.pid }: RunRootOptions = {}): Promise<string> {
  const root = join(resolve(base), `${runName(now, pid)}-${randomBytes(3).toString("hex")}`);
  await mkdir(root, { recursive: true });
  return root;
}

/**
 * What a run root's name starts with.
 * @param now the moment that names the run
 * @param pid the process that owns it
 */
function runName(now: Date = new Date(), pid: number = process.pid): string {
  return `${RUN_PREFIX}${now.toISOString().replaceAll(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}-${pid}`;
}
