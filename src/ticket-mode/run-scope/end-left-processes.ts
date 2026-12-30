// @ts-check
/**
 * The board ends the processes a finished run left outside every scope it still holds (HEY-246, the same family as HEY-244). On 2026-12-21 sixteen readings, three hours old, with their working directory deleted and `systemd --user`
 * as their parent, got A11-791 frozen for sixteen minutes: a run from before the host move had left them, and no scope of any run named them. `end-left-scopes.ts` ends scopes; this ends what is found by its working directory.
 *
 * ONE PASS, after the scopes', in the minute `keepRunsCapped` already runs. A process is looked at when it is the board user's own and its working directory is under `<worktreeRoot>/<name>`, `<name>` being a ticket or a batch (the
 * `writer` and `publish` folders are left out). A process whose directory is deleted is told by the ` (deleted)` suffix of `/proc/<pid>/cwd`.
 * - A FINISHED RUN (neither live nor parked in the queue): a process with its directory deleted is ended whatever its cgroup, even when this board has no folder for the run. One whose directory is still there is ended only when it is an
 *   orphan with no controlling terminal, in a run scope or herdr's unit: a person's shell or editor in a kept worktree is left alone.
 * - A LIVE OR PARKED RUN: only a process whose directory is deleted, that is in no scope of that run, and that started before the run's current scope was made: what an earlier run of the ticket left.
 * - NEVER ended: the instance and its ancestors, any process in a scope that holds an open pane's shell, and any in the unit of a ticket process, which `ticket-process/pass.ts` stops (HEY-261).
 * - WHEN IN DOUBT NOTHING IS ENDED: panes or a queue that cannot be read stop the pass. A process must be seen on two passes in a row, by pid and start time, before SIGTERM; SIGKILL follows after {@link KILL_AFTER_MS} when the same pid and
 *   start time still live.
 */
import { HERDR_UNIT } from "../../install/herdr/herdr-place.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { RUN_SCOPE } from "../host-memory/reading.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { TICKET_UNIT } from "../ticket-process/record.ts";
import { endLeftBrowsers } from "./end-left-browsers.ts";
import type { Memory, Pass, PlacedPath, Placing, ProcessSeams, ProcInfo, RunStrays, SparedWorld, Stray, StrayKnown, StrayWorld } from "./end-left-processes.types.ts";
import { boardOf, currentScopeTimes } from "./end-left-scopes.ts";
import { openPanes } from "./end-left-scopes/open-panes.ts";
import { runUnitName } from "./scope.ts";
import type { ScopeSeams } from "./scope.types.ts";

/** How long a process that got SIGTERM has to end before it gets SIGKILL. */
export const KILL_AFTER_MS = 10_000;

/** The folders of the worktree root that belong to no ticket or batch. */
const NOT_A_RUN = new Set(["writer", "publish"]);

const DELETED = " (deleted)";

const memoryOf = new WeakMap<PoolContext, Memory>();

const saidBy = new WeakMap<PoolContext, Set<string>>();

/**
 * End the processes finished runs left in their worktrees, then stop the browser scopes runs left (`end-left-browsers.ts`). A pool given no `strayProcesses` does nothing. It never throws: a pass that cannot read the panes, the queue or the processes says so once and ends nothing.
 * @param context the board
 */
export async function endLeftProcesses(context: PoolContext): Promise<void> {
  const { strayProcesses: seams, runScopes } = context.deps;
  if (seams === undefined || runScopes === undefined) return;
  const passed = await attemptAsync(() => passOver({ context, seams }, runScopes));
  if (!passed.ok) sayOnce(context, `the processes of finished runs were not checked (${messageOf(passed.error)}); nothing was ended`);
  await endLeftBrowsers(context, (line) => sayOnce(context, line));
}

/**
 * One pass of `pass`, with the panes read through `scopes`: read the panes, the queue and the processes, then end what was a stray on this pass and the one before. THROWS when a read fails, before anything is ended.
 * @param pass the board and the machine
 * @param scopes the manager's seams, which read the panes
 */
async function passOver(pass: Pass, scopes: ScopeSeams): Promise<void> {
  const { context, seams } = pass;
  const world = { root: context.settings.worktreeRoot, live: boardOf(context).live, panes: await openPanes(context, scopes), ownPid: seams.ownPid };
  const procs = await seams.list();
  await endSeenTwice(pass, procs, strays(procs, world));
}

/**
 * End each of `found` that the last pass saw too, remember the others for the next, and say, for each run, how many were ended.
 * @param pass the board and the machine
 * @param procs all that live: the board user's processes
 * @param found the strays this pass saw
 */
async function endSeenTwice(pass: Pass, procs: readonly ProcInfo[], found: readonly Stray[]): Promise<void> {
  const { context, seams } = pass;
  const memory = memoryOf.get(context) ?? { seen: new Set<string>(), told: new Set<string>() };
  memoryOf.set(context, memory);
  const present = new Set(procs.map(keyOf));
  memory.told = new Set([...memory.told].filter((key) => present.has(key)));
  const ending = found.filter(({ proc }) => memory.seen.has(keyOf(proc)) && !memory.told.has(keyOf(proc)));
  memory.seen = new Set(found.map(({ proc }) => keyOf(proc)));
  for (const { proc } of ending) memory.told.add(keyOf(proc));
  for (const [run, group] of byRun(ending)) await endRun(seams, { run, group });
}

/** The name of a process `proc` between passes: its pid and start time, which tell it from one that took the pid. PURE. */
const keyOf = (proc: ProcInfo): string => `${proc.pid}:${proc.started}`;

/** `found` by the run each is in. PURE. */
function byRun(found: readonly Stray[]): Map<string, Stray[]> {
  const runs = new Map<string, Stray[]>();
  for (const stray of found) runs.set(stray.run, [...(runs.get(stray.run) ?? []), stray]);
  return runs;
}

/**
 * Send SIGTERM to the strays `group` of `run`, through `seams`, say so once, and send SIGKILL after {@link KILL_AFTER_MS} to those of the same pid and start time that still live.
 * @param seams the machine's process seams
 * @param runStrays the run, and its strays to end
 */
async function endRun(seams: ProcessSeams, runStrays: RunStrays): Promise<void> {
  const { run, group } = runStrays;
  for (const { proc } of group) seams.signal(proc.pid, "SIGTERM");
  const where = group.every(({ deleted }) => deleted) ? "its deleted worktree" : "its worktree";
  log(`${run}: ended ${group.length} process${group.length === 1 ? "" : "es"} left in ${where}`);
  seams.later(KILL_AFTER_MS, async () => {
    for (const { proc } of group) if ((await seams.startOf(proc.pid)) === proc.started) seams.signal(proc.pid, "SIGKILL");
  });
}

/**
 * The processes of `procs` a finished run left, as the header says. PURE.
 * @param procs the board user's processes
 * @param world what the board knows
 */
export function strays(procs: readonly ProcInfo[], world: StrayWorld): Stray[] {
  const spared = ancestry(procs, world.ownPid);
  const current = currentScopeTimes(world.panes);
  return procs.map((proc) => strayOf(proc, world, { spared, current })).filter((stray): stray is Stray => stray !== null);
}

/**
 * The stray `proc` is, or null when it is not one. PURE.
 * @param proc the process
 * @param world what the board knows
 * @param known the pids that are never ended, and the time of each unit's newest run scope
 */
function strayOf(proc: ProcInfo, world: StrayWorld, known: StrayKnown): Stray | null {
  const found = placed(proc);
  if (found === null || !found.path.startsWith(`${world.root}/`) || isNever(proc, { spared: known.spared, panes: world.panes })) return null;
  const run = found.path.slice(world.root.length + 1).split("/", 1)[0];
  const unit = runUnitName(run);
  const placing = { running: world.live.has(unit), unit, since: known.current.get(unit), deleted: found.deleted };
  return !NOT_A_RUN.has(run) && isLeft(proc, placing) ? { proc, run, deleted: found.deleted } : null;
}

/** Whether `proc` is never ended: it is among the `spared` pids, in a scope that holds an open pane's shell, which the `panes` show, or in a ticket process's unit. PURE. */
const isNever = (proc: ProcInfo, { spared, panes }: SparedWorld): boolean => spared.has(proc.pid) || panes.scopes.has(proc.group) || TICKET_UNIT.test(proc.group);

/** The pids that are never ended: the instance's `ownPid` and those of its ancestors among `procs`. PURE. */
function ancestry(procs: readonly ProcInfo[], ownPid: number): Set<number> {
  const parent = new Map(procs.map(({ pid, ppid }) => [pid, ppid]));
  const chain = new Set<number>();
  for (let pid: number | undefined = ownPid; pid !== undefined && pid > 1 && !chain.has(pid); pid = parent.get(pid)) chain.add(pid);
  return chain;
}

/** The working directory of `proc` without its ` (deleted)` suffix, and whether it had one; null for a process whose directory cannot be read. PURE. */
function placed(proc: ProcInfo): PlacedPath | null {
  if (proc.cwd === null) return null;
  const deleted = proc.cwd.endsWith(DELETED);
  return { path: deleted ? proc.cwd.slice(0, -DELETED.length) : proc.cwd, deleted };
}

/** Whether `proc`, placed as `placing` says, is left by its run. PURE. */
function isLeft(proc: ProcInfo, placing: Placing): boolean {
  if (!placing.running) return placing.deleted || isDetachedWorker(proc);
  if (!placing.deleted || placing.since === undefined) return false;
  return RUN_SCOPE.exec(proc.group)?.[1] !== placing.unit && proc.startedMs < placing.since;
}

/** Whether `proc` is a worker's process that outlived its pane: an orphan with no terminal, in a run scope or herdr's unit. A person's shell or editor has a terminal. PURE. */
const isDetachedWorker = (proc: ProcInfo): boolean => proc.orphan && !proc.tty && (RUN_SCOPE.test(proc.group) || proc.group === HERDR_UNIT.systemd);

/**
 * Say `line` once while the instance of `context` runs.
 * @param context the board
 * @param line the line to say
 */
function sayOnce(context: PoolContext, line: string): void {
  if (saidBy.get(context)?.has(line) === true) return;
  saidBy.set(context, (saidBy.get(context) ?? new Set<string>()).add(line));
  log(line);
}
