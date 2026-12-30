/**
 * HEY-487: the preload every Node process of a session loads through NODE_OPTIONS (ADR 0037). It makes browser profiles, and the folders a test runner's processes make, in the session's memory folder
 * under /dev/shm instead of the drive, and leaves everything else where it was asked for. Each failure of the memory path means the drive: it never throws in place of mkdtemp and never makes the memory folder.
 *
 * HEY-494: a program that did not make the folder finds it by listing TMPDIR, so a folder made in memory has a symbolic link of its name there. A link that cannot be made is a failure of the memory path too.
 *
 * THIS FILE AND THOSE OF `preload/` RUN ONLY AS INSTALLED COPIES: `installPreload` strips their types and writes them as CommonJS, which whatever Node a repository runs can load. So they have `require` and
 * `module.exports`, `import type` alone, nothing required but Node's modules and each other (by the installed name, `.cjs`), and no new syntax or method. A Node with no `fs.statfsSync` (before 18.15) keeps to the drive.
 *
 * @module
 */
import type { ActLater, Call, FolderPlan, Fs, Given, InstallOptions, Links, MadeAnswers, MadeCallback, Make, ModuleApi, MovedCall, Place } from "./preload.types.ts";

const fs: Fs = require("fs");
const moduleApi: ModuleApi = require("module");
const { liveReads, movedFor, movedPrefix, roomRefusal }: FolderPlan = require("./preload/folder-plan.cjs");
const { asPromised, failureOf, linkedLater, linkedNow }: Links = require("./preload/links.cjs");

/** Read as the preload loads: a program's fake timers replace `process.nextTick`, and must not hold back a callback of ours. */
const { nextTick } = process;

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
 * Wraps the mkdtemp functions of `target` (node:fs, or a stand-in for it). `options` holds the session's `environment`, the `reads` of the host, the `links` calls, and `say`, which is given the one sentence a
 * process says when a folder it would have moved stays on the drive.
 * @param target the fs whose functions are wrapped
 * @param options the environment, the reads, the link calls and where the sentence goes
 * @param options.environment the session's variables
 * @param options.reads what is read of the host
 * @param options.say where the sentence goes
 * @param options.links what makes and removes a link: node:fs, whose functions are looked up at each call
 */
function install(target: Fs, { environment, reads = liveReads, links = fs, say }: InstallOptions): void {
  const place = { environment, reads, links, fellBack: onceOnly((prefix: unknown, reason: string) => say(`atomaut: ${prefix} is on the drive, not in memory: ${reason}`)) };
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
 * The callback of a folder asked for in memory: it links the folder under TMPDIR, and asks again on the drive when memory or the link failed.
 * @param call the function wrapped, where a fall back is said, and what was asked for
 * @param call.original the function wrapped
 * @param call.place the session's variables, the host's reads and where a fall back is said
 * @param call.prefix what the caller asked for
 * @param call.rest the caller's other arguments
 */
function driveOnError({ original, place, prefix, rest }: Call): MadeCallback {
  const callback = rest.at(-1) as MadeCallback;
  const onDrive = (error: Error) => {
    place.fellBack(prefix, error.message);
    original(prefix, ...rest);
  };
  return (error: Error | null, made?: string) => {
    if (error) return onDrive(error);
    const link = () => linkedLater(place.environment, asPromised(place.links), made);
    void answerLinked(link, { onLinked: () => callback(null, made), onFailed: onDrive });
  };
}

/**
 * Answers a callback form once `link` has ended. The answer is given on a tick of its own, so what the caller's callback throws is no rejection of ours.
 * @param link makes the folder's link
 * @param answers what is called then
 * @param answers.onLinked the link is made
 * @param answers.onFailed it cannot be
 */
async function answerLinked(link: ActLater, { onLinked, onFailed }: MadeAnswers): Promise<void> {
  const failed = await failureOf(link);
  nextTick(failed === null ? onLinked : () => onFailed(failed));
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
 * Makes the folder in memory at once and links it under TMPDIR, else makes it on the drive.
 * @param call the function wrapped, where a fall back is said, and what was asked for
 * @param call.original the function wrapped
 * @param call.place the session's variables, the host's reads and where a fall back is said
 * @param call.prefix what the caller asked for
 * @param call.moved the same in memory
 * @param call.rest the caller's other arguments
 */
function makeNow({ original, place, prefix, moved, rest }: MovedCall): unknown {
  try {
    return linkedNow(place, original(moved, ...rest));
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
    return await linkedLater(place.environment, place.links.promises, await original(moved, ...rest));
  } catch (error) {
    place.fellBack(prefix, (error as Error).message);
    return original(prefix, ...rest);
  }
}

module.exports = { install, movedPrefix, roomRefusal };

if (process.env.ATOMAUT_MEMORY_FOLDER && process.env.ATOMAUT_SESSION_TMPDIR) loadIntoSession();
