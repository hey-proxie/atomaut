// @ts-check
/**
 * The board stops the browser scopes a run left (HEY-294). A Chromium that reached the session bus before it was switched off for runs sits in `app-org.chromium.Chromium-<pid>.scope`, which no run's scope names.
 *
 * A SCOPE IS STOPPED ONLY WHEN ALL OF THESE HOLD ON TWO PASSES IN A ROW, for the same main process by pid and start time:
 * - its name is a Chromium's or a Chrome's;
 * - NO LIVING PARENT: the parent of each of its processes is in the same scope, or is init or the user manager;
 * - IT IS THIS BOARD'S: its main process works under the worktree root, or its `--user-data-dir` is under the board's base of the runs' `TMPDIR`s. A process's environment would not say, since Chromium overwrites it.
 *
 * WHEN A READ FAILS NOTHING IS STOPPED: a leftover costs less than closing a person's browser.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { groupBy } from "../../lib/group-by.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { ProcInfo } from "./end-left-processes.ts";
import { type ScopeSeams, stopScope } from "./scope.ts";

const BROWSER_SCOPE = /^app-(?:org\.chromium\.Chromium|com\.google\.Chrome)-(\d+)\.scope$/;

/** `--user-data-dir` in a command line, whose arguments are separated by NULs, or by spaces once a browser rewrote its title. */
const DATA_DIR = /--user-data-dir=(.*?)(?=\0| --|$)/;

/** The folders that say which processes are this board's: its worktree root, and the base of its runs' `TMPDIR`s. */
type BrowserWorld = Readonly<{ root: string; tmpBase: string | undefined; read: (path: string) => string }>;

/** A browser scope to stop: its name, what names it between passes, how many processes it holds, and the run its path names, when one does. */
type LeftBrowser = Readonly<{ scope: string; key: string; processes: number; run: string | null }>;

const seenBy = new WeakMap<PoolContext, Set<string>>();

/**
 * Stop the browser scopes a run left, over the processes of `ctx`'s machine. A pool given no `strayProcesses` or `runScopes` does nothing. It never throws.
 * @param ctx the board
 * @param say where the line of a pass that could not read goes
 */
export async function endLeftBrowsers(ctx: PoolContext, say: (line: string) => void = log): Promise<void> {
  const { strayProcesses, runScopes } = ctx.deps;
  if (strayProcesses === undefined || runScopes === undefined) return;
  const passed = await attemptAsync(async () => {
    const world = { root: ctx.settings.worktreeRoot, tmpBase: ctx.runTmpBase, read: runScopes.read };
    await stopSeenTwice(ctx, runScopes, leftBrowsers(await strayProcesses.list(), world));
  });
  if (!passed.ok) say(`leftover browser scopes were not checked (${messageOf(passed.error)}); none was stopped`);
}

/** Stop, through `scopes`, each of `found` that the last pass of `ctx` saw too, and remember all of them for the next. */
async function stopSeenTwice(ctx: PoolContext, scopes: ScopeSeams, found: readonly LeftBrowser[]): Promise<void> {
  const seen = seenBy.get(ctx) ?? new Set<string>();
  seenBy.set(ctx, new Set(found.map(({ key }) => key)));
  for (const browser of found.filter(({ key }) => seen.has(key))) await stopBrowser(scopes, browser);
}

/** Stop a browser's `scope` through `scopes`, and say so with the `processes` it held and its `run`, or why the manager did not. */
async function stopBrowser(scopes: ScopeSeams, { scope, processes, run }: LeftBrowser): Promise<void> {
  const stopped = await attemptAsync(() => stopScope(scopes, scope));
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
  return [...scopes].flatMap(([scope, held]) => {
    const pids = new Set(held.map(({ pid }) => pid));
    if (!held.every((proc) => pids.has(proc.ppid) || proc.orphan)) return [];
    const main = mainOf(scope, held);
    const owned = ownedBy(main, world);
    return owned === null ? [] : [{ scope, key: `${scope}:${main.pid}:${main.started}`, processes: held.length, run: owned.run }];
  });
}

/** The main process of `scope` among what it `held`: the one its name has the pid of, else the oldest. PURE. */
function mainOf(scope: string, held: readonly ProcInfo[]): ProcInfo {
  const named = Number(BROWSER_SCOPE.exec(scope)?.[1]);
  return held.find(({ pid }) => pid === named) ?? held.reduce((oldest, proc) => (proc.started < oldest.started ? proc : oldest));
}

/** The run a path of the browser's `main` process names, under the worktree `root` or the `tmpBase` of the runs' `TMPDIR`s, its command line read with `read`; null when the browser is not the board's. */
function ownedBy(main: ProcInfo, { root, tmpBase, read }: BrowserWorld): Readonly<{ run: string | null }> | null {
  const inTree = under(root, main.cwd);
  if (inTree !== null) return { run: inTree };
  if (tmpBase === undefined) return null;
  const inTmp = under(tmpBase, DATA_DIR.exec(read(`/proc/${main.pid}/cmdline`))?.[1] ?? null);
  return inTmp === null ? null : { run: /^run-t-(.+)$/.exec(inTmp)?.[1] ?? null };
}

/** The first folder of `path` below `base`; null when it is not below it. PURE. */
function under(base: string, path: string | null): string | null {
  if (path === null || !path.startsWith(`${base}/`) || path.split("/").includes("..")) return null;
  return path.slice(base.length + 1).split(/[/ ]/)[0] || null;
}
