// @ts-check
/**
 * The board stops the browser scopes a run left (HEY-294). A Chromium that reached the session bus before it was switched off for runs sits in `app-org.chromium.Chromium-<pid>.scope`, which no run's scope names.
 *
 * A SCOPE IS STOPPED ONLY WHEN ALL OF THESE HOLD ON TWO PASSES IN A ROW, for the same main process by pid and start time:
 * - its name is a Chromium's or a Chrome's;
 * - NO LIVING PARENT: the parent of each of its processes is in the same scope, or is init or the user manager;
 * - IT IS THIS BOARD'S: its main process works under the worktree root, or its `--user-data-dir` is under the board's base of the runs' `TMPDIR`s or of their memory folders (HEY-487). A process's environment would not say, since Chromium overwrites it.
 *
 * WHEN A READ FAILS NOTHING IS STOPPED: a leftover costs less than closing a person's browser.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { groupBy } from "../../lib/values/group-by.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { BrowserWorld, LeftBrowser, LineSink, OwnedBrowser } from "./end-left-browsers.types.ts";
import type { ProcInfo } from "./end-left-processes.types.ts";
import { stopScope } from "./scope.ts";
import type { ScopeSeams } from "./scope.types.ts";

const BROWSER_SCOPE = /^app-(?:org\.chromium\.Chromium|com\.google\.Chrome)-(\d+)\.scope$/;

/** `--user-data-dir` in a command line, whose arguments are separated by NULs, or by spaces once a browser rewrote its title. */
const DATA_DIR = /--user-data-dir=(.*?)(?=\0| --|$)/;

const seenBy = new WeakMap<PoolContext, Set<string>>();

/**
 * Stop the browser scopes a run left, over the processes of `context`'s machine. A pool given no `strayProcesses` or `runScopes` does nothing. It never throws.
 * @param context the board
 * @param say where the line of a pass that could not read goes
 */
export async function endLeftBrowsers(context: PoolContext, say: LineSink = log): Promise<void> {
  const { strayProcesses, runScopes } = context.deps;
  if (strayProcesses === undefined || runScopes === undefined) return;
  const passed = await attemptAsync(async () => {
    const world = { root: context.settings.worktreeRoot, tmpBase: context.runTmpBase, memoryBase: context.memory?.base, read: runScopes.read };
    await stopSeenTwice(context, runScopes, leftBrowsers(await strayProcesses.list(), world));
  });
  if (!passed.ok) say(`leftover browser scopes were not checked (${messageOf(passed.error)}); none was stopped`);
}

/**
 * Stop, through `scopes`, each of `found` that the last pass of `context` saw too, and remember all of them for the next.
 * @param context the board
 * @param scopes the manager's seams
 * @param found the browser scopes this pass saw
 */
async function stopSeenTwice(context: PoolContext, scopes: ScopeSeams, found: readonly LeftBrowser[]): Promise<void> {
  const seen = seenBy.get(context) ?? new Set<string>();
  seenBy.set(context, new Set(found.map(({ key }) => key)));
  for (const browser of found) {
    if (seen.has(browser.key)) await stopBrowser(scopes, browser);
  }
}

/** Stop a browser's `scope` through `scopes`, and say so with the `processes` it held and its `run`, or why the manager did not. Nothing is said of a scope that was gone before the stop. */
async function stopBrowser(scopes: ScopeSeams, { scope, processes, run }: LeftBrowser): Promise<void> {
  const stopped = await attemptAsync(() => stopScope(scopes, scope));
  if (stopped.ok && stopped.value === "gone") return;
  const whose = run === null ? "" : ` of ${run}`;
  log(stopped.ok ? `${scope}: stopped a leftover browser${whose}, ${processes} process${processes === 1 ? "" : "es"}` : `${scope}: a leftover browser${whose} was not stopped (${messageOf(stopped.error)})`);
}

/**
 * The browser scopes among `procs` that have no living parent and are the board's, as `world` says. THROWS when a command line it needs cannot be read.
 * @param procs the board user's processes
 * @param world the board's folders, and the read of a command line
 */
function leftBrowsers(procs: readonly ProcInfo[], world: BrowserWorld): LeftBrowser[] {
  const scopes = groupBy(procs.filter(({ group }) => BROWSER_SCOPE.test(group)), ({ group }) => group);
  return [...scopes].map(([scope, held]) => leftBrowserOf(scope, held, world)).filter((browser): browser is LeftBrowser => browser !== null);
}

/**
 * The browser scope `scope`, which `held` makes up, when it is left and the board's; null otherwise. PURE.
 * @param scope the scope's name
 * @param held the processes the scope holds
 * @param world the board's folders, and the read of a command line
 */
function leftBrowserOf(scope: string, held: readonly ProcInfo[], world: BrowserWorld): LeftBrowser | null {
  const pids = new Set(held.map(({ pid }) => pid));
  if (held.some((proc) => !(pids.has(proc.ppid) || proc.orphan))) return null;
  const main = mainOf(scope, held);
  const owned = ownedBy(main, world);
  return owned === null ? null : { scope, key: `${scope}:${main.pid}:${main.started}`, processes: held.length, run: owned.run };
}

/** The main process of `scope` among what it `held`: the one its name has the pid of, else the oldest. PURE. */
function mainOf(scope: string, held: readonly ProcInfo[]): ProcInfo {
  const named = Number(BROWSER_SCOPE.exec(scope)?.[1]);
  return held.find(({ pid }) => pid === named) ?? oldestOf(held);
}

/** The process of `held` that started first; the first of them when two started together. PURE. */
function oldestOf(held: readonly ProcInfo[]): ProcInfo {
  let oldest = held[0]!;
  for (const proc of held) if (proc.started < oldest.started) oldest = proc;
  return oldest;
}

/** The run a path of the browser's `main` process names, under the worktree `root`, the `tmpBase` of the runs' `TMPDIR`s or the `memoryBase` of their memory folders, its command line read with `read`; null when the browser is not the board's. */
function ownedBy(main: ProcInfo, { root, tmpBase, memoryBase, read }: BrowserWorld): OwnedBrowser | null {
  const inTree = under(root, main.cwd);
  if (inTree !== null) return { run: inTree };
  const bases = [tmpBase, memoryBase].filter((base) => base !== undefined);
  if (bases.length === 0) return null;
  const profile = DATA_DIR.exec(read(`/proc/${main.pid}/cmdline`))?.[1] ?? null;
  const inBase = bases.map((base) => under(base, profile)).find((folder) => folder !== null);
  return inBase === undefined ? null : { run: /^run-t-(.+)$/.exec(inBase)?.[1] ?? null };
}

/** The first folder of `path` below `base`; null when it is not below it. PURE. */
function under(base: string, path: string | null): string | null {
  if (path === null || !path.startsWith(`${base}/`) || path.split("/").includes("..")) return null;
  return path.slice(base.length + 1).split(/[/ ]/, 1)[0] || null;
}
