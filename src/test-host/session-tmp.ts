// @ts-check
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { requirePrivate } from "./private-tmp.ts";

/** The variable that points a process's temporary files at a directory. */
export const TMPDIR_ENV = "TMPDIR";

/** Where Node keeps V8's compile cache. */
export const COMPILE_CACHE_ENV = "NODE_COMPILE_CACHE";

/** The name of a compile cache's directory, the shared one under `~/.cache` and a session's own under its `TMPDIR`. */
export const COMPILE_CACHE_DIR_NAME = "node-compile-cache";

/**
 * The variables that point a session at its private directory `dir`: its temporary files, and its compile cache (HEY-320). A run's paths are its own, so what it adds to a shared cache is read by nobody
 * after it: its cache goes with its directory, and costs it one slow first start a command. PURE.
 */
export const sessionTemporaryEnvironment = (dir: string): Record<string, string> => ({ [TMPDIR_ENV]: dir, [COMPILE_CACHE_ENV]: join(dir, COMPILE_CACHE_DIR_NAME) });

/** The prefix of a session's directory under the base: `run-` for `requirePrivate` and the tmpfiles backstop, `t-` to tell it from a test run's `run-<stamp>-<pid>`. The `run-` start is an interface, since the user's tmpfiles rule ages out `run-` directories after a day. */
export const RUN_TMP_PREFIX = "run-t-";

/** The directory name of a session: its label, with anything outside `[A-Za-z0-9_.-]` replaced, so no label can name a path outside the base. PURE.
 * A session's label is its ticket key or, for a reviewer, its seat, and a session started again under its label is given the directory it had.
 * @param label the session's label
 */
export const runTemporaryName = (label: string): string => `${RUN_TMP_PREFIX}${label.replace(/[^A-Za-z0-9_.-]/g, "_")}`;

/**
 * A session's private `TMPDIR` under `base`. PURE.
 * @param base the directory the sessions' directories are kept in
 * @param label the session's label
 */
export const runTmpDir = (base: string, label: string): string => join(base, runTemporaryName(label));

/** What {@link privateTmpEnv} answers: the variable to start the session with, or why it starts without one. */
export type PrivateTmp = Readonly<{ env: Record<string, string>; refusal?: undefined }> | Readonly<{ env: Record<string, never>; refusal: string }>;

/**
 * The environment that gives the session `label` its private `TMPDIR` under `base`, made before the session's shell exists. `{ env: {} }` for no `base` (a caller that gives sessions none, as every test does) and, with
 * the reason, for a directory that could not be made.
 * Every pane goes through `openPane` (`herdr-agents.ts`) to get this, so a kind of session added later has a `TMPDIR` without remembering to ask.
 */
export function privateTmpEnv(base: string | undefined, label: string): PrivateTmp {
  if (base === undefined) return { env: {} };
  const dir = runTmpDir(base, label);
  const refusal = makeRunTemporary(base, dir);
  return refusal === null ? { env: sessionTemporaryEnvironment(dir) } : { env: {}, refusal };
}

/** Make a session's directory, or say why it could not be made. A session whose directory cannot be made is started without a `TMPDIR` and not refused: the shared `/tmp` is the old behaviour, and a stopped session is worse.
 * @param base the directory the sessions' directories are kept in
 * @param dir the session's directory to make
 */
export function makeRunTemporary(base: string, dir: string): string | null {
  try {
    mkdirSync(requirePrivate(dir, base), { recursive: true });
    return null;
  } catch (err) {
    return err instanceof Error ? err.message.split("\n")[0]! : String(err);
  }
}
