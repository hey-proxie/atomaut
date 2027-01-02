// @ts-check
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

import { present } from "../../lib/present.ts";
import { COMPILE_CACHE_ENV, runTemporaryDirectory, sessionEnvironment, TMPDIR_ENV } from "../../test-host/session-temporary.ts";
import { MEMORY_FOLDER_ENV, NODE_OPTIONS_ENV, SESSION_TMPDIR_ENV } from "../memory-folder/environment.ts";
import type { HerdrAsync } from "../pool/pool-herdr.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PidTerminals } from "../terminals/index.types.ts";
import { terminalsOf } from "../terminals/terminals-of.ts";
import { TICKET_ENV } from "../worktree-command.ts";
import type { PaneProcReads } from "./pane-process.types.ts";
import type { PaneEnvironment, RunEnvironmentOptions } from "./run-environment.types.ts";
export { TMPDIR_ENV } from "../../test-host/session-temporary.ts";


/**
 * The variables a run's shell carries: its ticket and branch (a batch's run has no one ticket, and none), the host file `ticket:worktree` reads, and its private `TMPDIR` under `runTmpBase` with its compile cache inside it (`run-isolation.ts`), when the pool
 * gives runs one. The directory is named by the run's id alone, so the environment of a re-seated run names the directory it was started with. PURE.
 * Herdr restores a pane's directory and session but not its environment, so a run that lacks these variables is started again with this one, the environment start() passes to `workspace create --env`.
 * @param given the host file the run reads, or none, and the base of the private directory the pool gives runs
 * @param given.hostFile the host file `ticket:worktree` reads, or none
 * @param given.runTmpBase the base directory of each run's private TMPDIR, when the pool gives runs one
 * @param given.memory the memory folders' place, when a run gets a memory folder for its browser profiles (HEY-487)
 * @param given.nodeOptions the `NODE_OPTIONS` the run's pane has without the preload, the board's own unless given
 * @param entry the queue entry of the run: its ticket, and its batch when it is one; a `check_here` run (HEY-580) has a batch name and no ticket
 */
export function runEnvironmentOf({ hostFile, runTmpBase, memory, nodeOptions = process.env[NODE_OPTIONS_ENV] }: RunEnvironmentOptions, entry: Pick<Entry, "batch"> & Partial<Pick<Entry, "ticket">>): Record<string, string> {
  const runId = entry.batch ?? present(entry.ticket, "the ticket of a run that is no batch").key;
  return {
    ...(entry.batch === undefined && { [TICKET_ENV.key]: runId, [TICKET_ENV.branch]: entry.ticket?.branch ?? "" }),
    ...(hostFile && { [TICKET_ENV.host]: hostFile }),
    ...(runTmpBase !== undefined && sessionEnvironment(runTemporaryDirectory(runTmpBase, runId), runId, memory === undefined ? undefined : { place: memory, nodeOptions })),
  };
}
/**
 * {@link paneEnvironmentOn} herdr.
 * @param herdr runs a herdr command with its arguments and timeout, and answers its output
 * @param herdrSession the herdr session the pane is in
 * @param proc reads a process's `environ` by its pid and the `stat` of a kept one, from `/proc` unless a test gives its own
 */
export function livePaneEnvironment(herdr: HerdrAsync, herdrSession: string, proc?: PaneProcReads): PaneEnvironment {
  const terminals = terminalsOf({ herdrCall: herdr, settings: { herdrSession } });
  return paneEnvironmentOn(() => terminals, proc);
}

/**
 * The machine's own read of a pane's environment: herdr names the pane's foreground `claude` process (`pane process-info`, asked once for a process: `pane-process.ts`), and `/proc/<pid>/environ` (the same
 * user's) holds the variables it started with, read each time. Only reads. `proc` holds the seams for `/proc`.
 * @param terminals gives the run's terminals, asked at each read
 * @param proc reads a process's `environ` by its pid and the `stat` of a kept one, from `/proc` unless a test gives its own
 */
export function paneEnvironmentOn(terminals: PidTerminals, proc: PaneProcReads = {}): PaneEnvironment {
  const { environ = (pid: number) => readFileSync(`/proc/${pid}/environ`, "utf8"), file = (path: string) => readFile(path, "utf8") } = proc;
  return async (pane) => {
    try {
      const pid = await terminals().claudePid(pane, file);
      return pid === null ? null : parseEnviron(environ(pid));
    } catch {
      return null;
    }
  };
}

/**
 * The `KEY=value` pairs of a `/proc/<pid>/environ` text, which separates them by NUL. PURE.
 * @param text the `environ` text of a process, its pairs separated by NUL
 */
export function parseEnviron(text: string): Record<string, string> {
  const pairs = text.split("\0").filter((pair) => pair.includes("="));
  return Object.fromEntries(pairs.map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)]));
}

/** The variables a session's private directory brings: an older run has none of them and is healthy. */
const SESSION_DIR_KEYS: ReadonlySet<string> = new Set([TMPDIR_ENV, COMPILE_CACHE_ENV, MEMORY_FOLDER_ENV, SESSION_TMPDIR_ENV, NODE_OPTIONS_ENV]);

/**
 * The keys of `wanted` that `held` lacks or holds with another value, which is how "as the board set it at start" is checked: a pane herdr restored holds none of them. The host file's path is the one key checked
 * for presence alone: it is the board's current `hostFile`, which may have moved since the run started (a re-onboard), and the worker's `ticket:worktree` is healthy with the path it has. The ticket and its branch come
 * from the run's own entry, so a different value there is a wrong run's environment. `TMPDIR` is never a lost key, nor are `NODE_COMPILE_CACHE`, which lies in it, and the memory folder's variables and `NODE_OPTIONS`: a run started before the pool gave runs a private directory has none, and is healthy (its gh wrapper
 * needs the ticket's keys, not a temp directory), so it must not be started again for that alone. A pane herdr restored has lost the ticket's keys too, and its new start carries the `TMPDIR`. PURE.
 */
export const lostKeys = (wanted: Readonly<Record<string, string>>, held: Readonly<Record<string, string>>): string[] =>
  Object.entries(wanted).filter(([key, value]) => !SESSION_DIR_KEYS.has(key) && (held[key] === undefined || (key !== TICKET_ENV.host && held[key] !== value))).map(([key]) => key);
