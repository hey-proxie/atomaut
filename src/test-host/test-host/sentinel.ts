/**
 * The sentinel: fingerprints the live host's files and the named checkout's before a run, and names those that changed. Like `test-host.ts`, it imports nothing that reaches `project-config.ts`.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { DECLARATION_IN_SETTINGS, SETTINGS_FOLDER, settingsRootsIn } from "../../lib/state-files/settings-root.ts";
import type { ChangedFiles } from "../test-host.types.ts";
import { namedTreeIn } from "../test-host-project-tree.ts";
import { TEST_HOST_LAID_ENV, TICKET_HOST_ENV } from "./run-variables.ts";

/**
 * Watch the live host and the named checkout `env` leads to. Returns what names the files that differ now, each once.
 * @param environment the environment the run is watched under
 */
export async function watchRun(environment: NodeJS.ProcessEnv): Promise<ChangedFiles> {
  const live = await watchLiveHost(environment);
  const named = watchNamedTree(environment);
  return () => [...new Set([...live(), ...named()])];
}

/** Say each of `paths`, the watched files that changed, and fail this process when there is one. */
export function failOn(paths: readonly string[]): void {
  if (paths.length === 0) return;
  console.error(paths.map(changedLine).join("\n"));
  process.exitCode = 1;
}

/**
 * Fingerprint the files of the live host `env` leads to: the host file the tool would read (`ATOMAUT_HOST`, or when unset its fallbacks under
 * `home`), the one a ticket run is given, and each one's project declarations. Returns what names the files that differ now. The host a run laid is
 * not live and is not watched. With `ATOMAUT_HOST` unset the instance's host file is watched too: the launcher may export `<home>/host.json`
 * while the fallbacks answer with the file a `host:install` unit names. `install/paths.ts` is imported here and not above: it reaches the plugin
 * registry, which a worker that is already laid must not load ahead of its test file.
 * @param environment the environment whose live host is watched
 */
export async function watchLiveHost(environment: NodeJS.ProcessEnv, home: string = homedir()): Promise<ChangedFiles> {
  const { hostFilePath, instanceHostFilePath } = await import("../../install/paths.ts");
  const instance = environment.ATOMAUT_HOST ? undefined : instanceHostFilePath(environment, home);
  const hosts = [hostFilePath(environment, home), instance, environment[TICKET_HOST_ENV]].filter((host): host is string => Boolean(host) && host !== environment[TEST_HOST_LAID_ENV]);
  return watchFiles(new Set(hosts.flatMap((host) => [host, ...declarationsOf(host)])));
}

/**
 * Fingerprint the declarations of the checkout `env` names on purpose, which may be a live project's own. The run is given a clone, so a change here
 * came past it. Returns what names the files that differ now.
 * @param environment the environment that names the checkout to watch
 */
export function watchNamedTree(environment: NodeJS.ProcessEnv): ChangedFiles {
  const tree = namedTreeIn(environment);
  return watchFiles(tree === null ? [] : [join(tree, DECLARATION_IN_SETTINGS), join(tree, SETTINGS_FOLDER, "host.json")]);
}

/** Fingerprint `paths` as they are now, and return what names those that differ when it is called. */
function watchFiles(paths: Iterable<string>): ChangedFiles {
  const before = [...paths].map((path) => ({ path, was: fingerprintOf(path) }));
  return () => before.filter(({ path, was }) => fingerprintOf(path) !== was).map(({ path }) => path);
}

/** The `project.json` of every project `hostFile` names. A file that cannot be read names none. */
function declarationsOf(hostFile: string): string[] {
  try {
    return settingsRootsIn(readFileSync(hostFile, "utf8")).map(({ root }) => join(root, DECLARATION_IN_SETTINGS));
  } catch {
    return [];
  }
}

/** The contents of `path` as one comparable word, read through any symlink. A file that is not there, or cannot be read, is a state of its own. */
function fingerprintOf(path: string): string {
  try {
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? "absent" : "unreadable";
  }
}

/** What the run says of a watched file at `path` that changed. It does not say the run wrote it: the board, an update and a person write these files too. */
export function changedLine(path: string): string {
  return `${path} changed while the tests ran, and no test may write it: it is a file of this machine's live host, or of the checkout the run was named. `
    + "Something else may have written it (the board, `doctor --fix`, an update, a person): compare it with what it should hold before you undo anything.";
}
