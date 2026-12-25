/* eslint-disable-line unicorn/name-replacements -- the file name is kept: its path is stored in spawn-limits.baseline.json and the rstest config, so it changes in one step with them */
// @ts-check
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { requirePrivate } from "./private-tmp.ts";
import type { PrivateTemporary } from "./session-tmp.types.ts";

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

/** The prefix of a session's directory under the base: `run-` for `requirePrivate` and the tmpfiles backstop, `t-` to tell it from a test run's `run-<stamp>-<pid>`. The `run-` start is an interface, since the user's tmpfiles rule ages out `run-` directories after a day. */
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
 * The environment that gives the session `label` its private `TMPDIR` under `base`, made before the session's shell exists. `{ env: {} }` for no `base` (a caller that gives sessions none, as every test does) and, with
 * the reason, for a directory that could not be made.
 * Every pane goes through `openPane` (`herdr-agents.ts`) to get this, so a kind of session added later has a `TMPDIR` without remembering to ask.
 */
export function privateTemporaryEnvironment(base: string | undefined, label: string): PrivateTemporary {
  if (base === undefined) return { env: {} };
  const directory = runTemporaryDirectory(base, label);
  const refusal = makeRunTemporary(base, directory);
  return refusal === null ? { env: sessionTemporaryEnvironment(directory) } : { env: {}, refusal };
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
    return Error.isError(error) ? error.message.split("\n", 1)[0]! : String(error);
  }
}
