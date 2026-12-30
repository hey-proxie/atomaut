// @ts-check
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { memoryEnvironment } from "../ticket-mode/memory-folder/environment.ts";
import { ensureMemoryBase } from "../ticket-mode/memory-folder/place.ts";
import { requirePrivate } from "./private-temporary.ts";
import type { PrivateTemporary, SessionMemory } from "./session-temporary.types.ts";

/** The variable that points a process's temporary files at a directory. */
export const TMPDIR_ENV = "TMPDIR";

/** Where Node keeps V8's compile cache. */
export const COMPILE_CACHE_ENV = "NODE_COMPILE_CACHE";

/** The name of a compile cache's directory, the shared one under `~/.cache` and a session's own under its `TMPDIR`. */
export const COMPILE_CACHE_DIR_NAME = "node-compile-cache";

/**
 * The variables that point a session at its private directory `dir`: its temporary files, and its compile cache (HEY-320). A run's paths are its own, so what it adds to a shared cache is read by nobody
 * after it: its cache goes with its directory, and costs it one slow first start a command. PURE.
 * @param directory the session's directory, which its temporary directory is in
 */
export const sessionTemporaryEnvironment = (directory: string): Record<string, string> => ({ [TMPDIR_ENV]: directory, [COMPILE_CACHE_ENV]: join(directory, COMPILE_CACHE_DIR_NAME) });

/** The prefix of a session's directory under the base: `run-` for `requirePrivate`, `t-` to tell it from a test run's `run-<stamp>-<pid>`. The whole `run-t-` start is an interface, since the user's tmpfiles rule excludes it and ages out every other `run-` directory after a day. */
export const RUN_TMP_PREFIX = "run-t-";

/** The directory name of a session: its label, with anything outside `[A-Za-z0-9_.-]` replaced, so no label can name a path outside the base. PURE.
 * A session's label is its ticket key or, for a reviewer, its seat, and a session started again under its label is given the directory it had.
 * @param label the session's label
 */
export const runTemporaryName = (label: string): string => `${RUN_TMP_PREFIX}${label.replaceAll(/[^A-Za-z0-9_.-]/g, "_")}`;

/**
 * A session's private `TMPDIR` under `base`. PURE.
 * @param base the directory the sessions' directories are kept in
 * @param label the session's label
 */
export const runTemporaryDirectory = (base: string, label: string): string => join(base, runTemporaryName(label));

/**
 * The environment that gives the session `label` its private `TMPDIR` under `base`, made before the session's shell exists, and with `memory` its memory folder for browser profiles (HEY-487). `{ env: {} }` for no `base` (a caller that gives sessions none, as every test does) and, with
 * the reason, for a directory that could not be made.
 * Every pane goes through `openPaneAsync` (`herdr-agents/open-pane.ts`) to get this, so a kind of session added later has a `TMPDIR` without remembering to ask.
 * @param base the directory the sessions' directories are kept in
 * @param label the session's label
 * @param memory the memory folders' place and the `NODE_OPTIONS` the session already has, for a session that gets one
 */
export function privateTemporaryEnvironment(base: string | undefined, label: string, memory?: SessionMemory): PrivateTemporary {
  if (base === undefined) return { env: {} };
  const directory = runTemporaryDirectory(base, label);
  const refusal = makeRunTemporary(base, directory);
  if (refusal !== null) return { env: {}, refusal };
  const environment = sessionTemporaryEnvironment(directory);
  if (memory === undefined) return { env: environment };
  const memoryRefusal = makeMemoryFolder(memory.place.base, runTemporaryName(label));
  if (memoryRefusal !== null) return { env: environment, memoryRefusal };
  return { env: sessionEnvironment(directory, label, memory) };
}

/**
 * The variables of the session `label` whose private `TMPDIR` is `directory`, with those of its memory folder when `memory` says where. PURE.
 * @param directory the session's directory
 * @param label the session's label, which names its memory folder
 * @param memory the memory folders' place and the `NODE_OPTIONS` the session already has
 */
export function sessionEnvironment(directory: string, label: string, memory?: SessionMemory): Record<string, string> {
  const environment = sessionTemporaryEnvironment(directory);
  return memory === undefined ? environment : { ...environment, ...memoryEnvironment({ place: memory.place, name: runTemporaryName(label), temporaryDirectory: directory, nodeOptions: memory.nodeOptions }) };
}

/**
 * Make the memory folder `name` under `base`, or say why it could not be made. The base is held to its mode and owner each time, since a reboot empties `/dev/shm` and anyone may write there.
 * @param base the base of the memory folders
 * @param name the folder's name
 */
export function makeMemoryFolder(base: string, name: string): string | null {
  return memoryBaseRefusal(base) ?? makeRunTemporary(base, join(base, name));
}

function memoryBaseRefusal(base: string): string | null {
  try {
    ensureMemoryBase(base);
    return null;
  } catch (error) {
    return Error.isError(error) ? error.message.split("\n", 1)[0] : String(error);
  }
}

/** Make a session's directory, or say why it could not be made. A session whose directory cannot be made is started without a `TMPDIR` and not refused: the shared `/tmp` is the old behaviour, and a stopped session is worse.
 * @param base the directory the sessions' directories are kept in
 * @param directory the session's directory to make
 */
export function makeRunTemporary(base: string, directory: string): string | null {
  try {
    mkdirSync(requirePrivate(directory, base), { recursive: true });
    return null;
  } catch (error) {
    return Error.isError(error) ? error.message.split("\n", 1)[0] : String(error);
  }
}
