/**
 * HEY-487: the preload every Node process of a session loads through NODE_OPTIONS (ADR 0037). It makes browser profiles, and the folders a test runner's processes make, in the session's memory folder
 * under /dev/shm instead of the drive, and leaves everything else where it was asked for. Each failure of the memory path means the drive: it never throws in place of mkdtemp and never makes the memory folder.
 *
 * THIS FILE RUNS ONLY AS ITS INSTALLED COPY: `installPreload` strips its types and writes it as CommonJS, which whatever Node a repository runs can load. So it has `require` and `module.exports`, `import type` alone,
 * no import outside Node and no new syntax or method. A Node with no `fs.statfsSync` (before 18.15) keeps to the drive.
 *
 * @module
 */
import type { Call, Fs, Given, InstallOptions, MadeCallback, Make, ModuleApi, MovedCall, NodePath, Place, Plan, RoomReads } from "./preload.types.ts";

const fs: Fs = require("fs");
const path: NodePath = require("path");
const moduleApi: ModuleApi = require("module");

/** The names Playwright gives a browser's profile. */
const BROWSER_PROFILES = ["playwright_chromiumdev_profile-", "playwright_firefoxdev_profile-", "playwright_webkitdev_profile-"];

/** A test runner sets one of these in its processes, and their children inherit it: what is made there is a test's, and small (git fixtures). */
const TEST_RUNNER_MARKS = ["VITEST", "RSTEST", "JEST_WORKER_ID", "NODE_TEST_CONTEXT", "TEST_WORKER_INDEX"];

/** Playwright's folder of videos and traces, which is large: it stays on the drive under a test runner too. */
const TEST_ARTIFACTS = "playwright-artifacts-";

/** The file the board writes in a memory folder that is over its share. */
const FULL_MARKER = ".full";

const FREE_SHARE_NEEDED = 0.25;
const AVAILABLE_NEEDED = 4 * 1024 * 1024 * 1024;

/** What is read of the memory folder and the host before a folder is made. */
const liveReads: RoomReads = {
  isFolder: (folder: string) => fs.statSync(folder).isDirectory(),
  freeShare: (folder: string) => {
    const stats = fs.statfsSync(folder);
    return stats.bavail / stats.blocks;
  },
  availableBytes: () => Number(/^MemAvailable:\s+(\d+) kB/m.exec(fs.readFileSync("/proc/meminfo", "utf8"))![1]) * 1024,
  isFull: (folder: string) => fs.existsSync(path.join(folder, FULL_MARKER)),
};

/** Wraps this process's fs. ES modules see the wrappers only after the sync. */
function loadIntoSession() {
  try {
    install(fs, { environment: process.env, say: (line: string) => process.stderr.write(`${line}\n`) });
    if (moduleApi.syncBuiltinESMExports) moduleApi.syncBuiltinESMExports();
  } catch (error) {
    process.stderr.write(`atomaut: folders stay on the drive: ${(error as Error).message}\n`);
  }
}

/**
 * Wraps the mkdtemp functions of `target` (node:fs, or a stand-in for it). `options` holds the session's `environment`, the `reads` of the host, and `say`, which is given the one sentence a process says when
 * a folder it would have moved stays on the drive.
 * @param target the fs whose functions are wrapped
 * @param options the environment, the reads and where the sentence goes
 * @param options.environment the session's variables
 * @param options.reads what is read of the host
 * @param options.say where the sentence goes
 */
function install(target: Fs, { environment, reads = liveReads, say }: InstallOptions): void {
  const place = { environment, reads, fellBack: onceOnly((prefix: unknown, reason: string) => say(`atomaut: ${prefix} is on the drive, not in memory: ${reason}`)) };
  wrapForms(target, ["mkdtemp"], { wrapper: wrapCallback, place });
  wrapForms(target, ["mkdtempSync", "mkdtempDisposableSync"], { wrapper: wrapSync, place });
  if (target.promises) wrapForms(target.promises, ["mkdtemp", "mkdtempDisposable"], { wrapper: wrapPromise, place });
}

/** `say`, the first time it is called only. */
function onceOnly(say: Place["fellBack"]): Place["fellBack"] {
  let isSaid = false;
  return (prefix: unknown, reason: string) => {
    if (!isSaid) say(prefix, reason);
    isSaid = true;
  };
}

/**
 * Puts each of the functions of `owner` named in `names`, where it has it, behind a wrapper.
 * @param owner fs or fs.promises
 * @param names the functions' names
 * @param how how they are wrapped
 * @param how.wrapper makes the function that takes its place
 * @param how.place what the wrapper is given
 */
function wrapForms(owner: object, names: readonly string[], { wrapper, place }: Given): void {
  const present = names.filter((name) => typeof Reflect.get(owner, name) === "function");
  for (const name of present) Reflect.set(owner, name, wrapper(Reflect.get(owner, name) as Make, place));
}

/**
 * The callback form.
 * @param original the function wrapped
 * @param place the session's variables, the host's reads and where a fall back is said
 */
function wrapCallback(original: Make, place: Place): Make {
  return (prefix: unknown, ...rest: unknown[]) => {
    const [callback] = rest.slice(-1);
    const moved = typeof callback === "function" ? movedFor(place, prefix) : null;
    if (moved === null) return original(prefix, ...rest);
    return original(moved, ...rest.slice(0, -1), driveOnError({ original, place, prefix, rest }));
  };
}

/**
 * The callback of a folder asked for in memory: it asks again on the drive when memory failed.
 * @param call the function wrapped, where a fall back is said, and what was asked for
 * @param call.original the function wrapped
 * @param call.place the session's variables, the host's reads and where a fall back is said
 * @param call.prefix what the caller asked for
 * @param call.rest the caller's other arguments
 */
function driveOnError({ original, place, prefix, rest }: Call): MadeCallback {
  const callback = rest.at(-1) as MadeCallback;
  return (error: Error | null, made?: string) => {
    if (!error) return callback(null, made);
    place.fellBack(prefix, (error as Error).message);
    return original(prefix, ...rest);
  };
}

/**
 * A form that returns or throws at once: mkdtempSync and mkdtempDisposableSync.
 * @param original the function wrapped
 * @param place the session's variables, the host's reads and where a fall back is said
 */
function wrapSync(original: Make, place: Place): Make {
  return (prefix: unknown, ...rest: unknown[]) => {
    const moved = movedFor(place, prefix);
    return moved === null ? original(prefix, ...rest) : makeNow({ original, place, prefix, moved, rest });
  };
}

/**
 * Makes the folder in memory at once, else on the drive.
 * @param call the function wrapped, where a fall back is said, and what was asked for
 * @param call.original the function wrapped
 * @param call.place the session's variables, the host's reads and where a fall back is said
 * @param call.prefix what the caller asked for
 * @param call.moved the same in memory
 * @param call.rest the caller's other arguments
 */
function makeNow({ original, place, prefix, moved, rest }: MovedCall): unknown {
  try {
    return original(moved, ...rest);
  } catch (error) {
    place.fellBack(prefix, (error as Error).message);
    return original(prefix, ...rest);
  }
}

/**
 * A form that returns a promise: promises.mkdtemp and promises.mkdtempDisposable.
 * @param original the function wrapped
 * @param place the session's variables, the host's reads and where a fall back is said
 */
function wrapPromise(original: Make, place: Place): Make {
  return async (prefix: unknown, ...rest: unknown[]) => {
    const moved = movedFor(place, prefix);
    return moved === null ? original(prefix, ...rest) : makeLater({ original, place, prefix, moved, rest });
  };
}

/**
 * {@link makeNow} for a form that returns a promise.
 * @param call the function wrapped, where a fall back is said, and what was asked for
 * @param call.original the function wrapped
 * @param call.place the session's variables, the host's reads and where a fall back is said
 * @param call.prefix what the caller asked for
 * @param call.moved the same in memory
 * @param call.rest the caller's other arguments
 */
async function makeLater({ original, place, prefix, moved, rest }: MovedCall): Promise<unknown> {
  try {
    return await original(moved, ...rest);
  } catch (error) {
    place.fellBack(prefix, (error as Error).message);
    return original(prefix, ...rest);
  }
}

/**
 * The memory prefix to make `prefix` under, or null for the drive, saying why when it is one that would have been moved.
 * @param place the session's variables, the host's reads and where a fall back is said
 * @param prefix what the caller asked for
 */
function movedFor(place: Place, prefix: unknown): string | null {
  const planned = planFor(prefix, place);
  if (planned.reason !== null) place.fellBack(prefix, planned.reason);
  return planned.moved;
}

/**
 * What to do with one call: the prefix to make in memory (`moved`), or why it stays on the drive (`reason`), or neither for a folder that is none of ours.
 * @param prefix what the caller asked for
 * @param place the session's variables and the host's reads
 */
function planFor(prefix: unknown, place: Place): Plan {
  try {
    return plannedIn(prefix, place);
  } catch (error) {
    return { moved: null, reason: String((error && (error as Error).message) || error) };
  }
}

/**
 * {@link planFor}, which catches what this throws.
 * @param prefix what the caller asked for
 * @param place the session's variables and the host's reads
 * @param place.environment the session's variables
 * @param place.reads what is read of the host
 */
function plannedIn(prefix: unknown, { environment, reads }: Place): Plan {
  const moved = movedPrefix(prefix, environment);
  if (moved === null) return { moved, reason: null };
  const reason = roomRefusal(environment.ATOMAUT_MEMORY_FOLDER!, reads);
  return { moved: reason === null ? moved : null, reason };
}

/**
 * The memory prefix that `prefix` is moved to, or null for one that stays where it is.
 * @param prefix what the caller asked for
 * @param environment the session's variables
 */
function movedPrefix(prefix: unknown, environment: Place["environment"]): string | null {
  const folder = environment.ATOMAUT_MEMORY_FOLDER;
  const temporary = environment.ATOMAUT_SESSION_TMPDIR;
  if (!folder || !temporary || typeof prefix !== "string") return null;
  const cut = prefix.lastIndexOf(path.sep);
  const isInTemporary = cut !== -1 && path.resolve(prefix.slice(0, cut) || path.sep) === path.resolve(temporary);
  const name = prefix.slice(cut + 1);
  return isInTemporary && isThrownAway(name, environment) ? folder + path.sep + name : null;
}

/**
 * Is a folder of this name small and thrown away: a browser's profile, or a test's?
 * @param name the folder's name
 * @param environment the session's variables
 */
function isThrownAway(name: string, environment: Place["environment"]): boolean {
  if (BROWSER_PROFILES.some((start) => name.startsWith(start))) return true;
  return TEST_RUNNER_MARKS.some((mark) => environment[mark] !== undefined) && !name.startsWith(TEST_ARTIFACTS);
}

/**
 * Why the memory folder takes no new folder now, or null when it does.
 * @param folder the session's memory folder
 * @param reads what is read of the host
 */
function roomRefusal(folder: string, reads: RoomReads): string | null {
  if (!isThere(folder, reads)) return "the memory folder is missing";
  if (reads.isFull(folder)) return "this run's memory folder is over its share of 1 GB";
  if (reads.freeShare(folder) < FREE_SHARE_NEEDED) return "the memory filesystem has less than 25% free";
  return reads.availableBytes() < AVAILABLE_NEEDED ? "the host has less than 4 GB of memory available" : null;
}

/**
 * Is the memory folder there? Throws what a read throws for any other reason.
 * @param folder the session's memory folder
 * @param reads what is read of the host
 */
function isThere(folder: string, reads: RoomReads): boolean {
  try {
    return reads.isFolder(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

module.exports = { install, movedPrefix, roomRefusal };

if (process.env.ATOMAUT_MEMORY_FOLDER && process.env.ATOMAUT_SESSION_TMPDIR) loadIntoSession();
