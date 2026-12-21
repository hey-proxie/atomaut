// @ts-check
/**
 * The board ends the run scopes a finished run left (HEY-244). herdr ends a closed workspace's pane, and what a run detached from it stays: on 2026-12-21 a finished run's `check:changed` loop held both suite slots for eight hours, and
 * the scopes of HEY-237 and HEY-226 still held processes whose worktree was deleted. Reparenting to `systemd --user` does not move a process out of its scope, so the scope names all of them, and stopping it ends them.
 *
 * ONE PASS, in the minute `keepRunsCapped` already runs, so it covers every way a run ends, a crash and a board restart included. THE ORDER OF A PASS: the scopes are listed FIRST, then each open pane's shell and its cgroup are read,
 * then it decides. A run started during the pass is then not in the list. WHEN IN DOUBT NOTHING IS STOPPED: a pane list, a shell or a cgroup that cannot be read stops the whole pass.
 *
 * A scope is LEFT when its unit belongs to a ticket or batch this board has a run folder for, and
 * - for a run's own scope (`<unit>-<time>.scope`), no open pane's shell is in it;
 * - for a command's scope (`<unit>-cmd-<time><pid>.scope`, made by `atomaut budget run`), no scope of its unit has an open pane's shell, or the command's time is before the time in the name of the one that has (it belongs to an
 *   earlier run of the ticket).
 * A unit with an open pane whose shell is in no run scope yet (the scope is being made, or was refused) is not left: its pane's environment names it (`ATOMAUT_RUN_UNIT`). A parked run keeps its pane, so it is spared with no rule of its own.
 * A run the queue holds as live or parked is spared whatever the panes show (herdr may list no pane while it restores them): its own scopes are never left, and its command scopes only when they are older than the scope its pane's shell is in.
 */
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { HERDR_CALL_MS } from "../pool-herdr.ts";
import type { PoolContext } from "../pool-context.ts";
import { log, messageOf } from "../pool-state.ts";
import { batchDir } from "../pool-paths.ts";
import { isParked } from "../board-view/pull-status-and-notes.ts";
import { isLive } from "../queue/queue-entries-and-outcomes.ts";
import { shellOf } from "./cap-pane.ts";
import { cgroupOf, paneIdsOf, RUN_UNIT_ENV, runUnitName, stopScope, type ScopeSeams, type SliceScope } from "./scope.ts";

/** A run scope's name: its unit and the time (ms) it was made. */
const RUN_SCOPE = /^(agent-org-run-[^-]+)-(\d+)\.scope$/;
/** A command scope's name: its unit and what `atomaut budget run` made it of, the time in ms (13 digits) and then its pid. */
const COMMAND_SCOPE = /^(agent-org-run-[^-]+)-cmd-(\d{13})\d*\.scope$/;

/** What the name of a scope of the runs' slice says: its unit, the time in it, and whether it is a command's. */
export type ScopeName = Readonly<{ unit: string; time: number; command: boolean }>;

/** Which scopes' names have a refusal said already, for each board: a refused stop is said once for each scope and tried again at the next pass. */
const refusedBy = new WeakMap<PoolContext, Set<string>>();

/**
 * Stop each left scope of the runs' slice. A pool given no `runScopes`, or seams with no `scopes` read, does nothing. It never throws: what is not read is logged once and nothing is stopped, and a stop that is refused is logged once for the scope.
 * @param ctx the board
 */
export async function endLeftScopes(ctx: PoolContext): Promise<void> {
  const seams = ctx.deps.runScopes;
  if (seams?.scopes === undefined) return;
  await passOver(ctx, seams, seams.scopes).catch((err: unknown) => sayOnce(ctx, "pass", `the scopes of finished runs were not checked (${messageOf(err)}); nothing was stopped`));
}

/**
 * One pass: list the scopes with `listScopes` FIRST, read the open panes, then stop each left scope. THROWS when a read fails, before anything is stopped.
 * @param ctx the board
 * @param seams what the machine is read and called through
 * @param listScopes the read of the runs' slice
 */
async function passOver(ctx: PoolContext, seams: ScopeSeams, listScopes: () => Promise<readonly SliceScope[]>): Promise<void> {
  const scopes = await listScopes();
  const panes = await openPanes(ctx, seams);
  for (const scope of leftScopes(scopes, panes, boardOf(ctx))) await stopLeft(ctx, seams, scope);
}

/** What the open panes show: the run scopes their shells are in, and the units their environments name that are in no run scope. */
export type OpenPanes = Readonly<{ scopes: ReadonlySet<string>; unscopedUnits: ReadonlySet<string> }>;

/**
 * Read every open pane's shell and its cgroup. THROWS when the panes cannot be listed or one shell cannot be read: the pass then stops nothing.
 * @param ctx the board
 * @param seams what the machine is read and called through
 */
export async function openPanes(ctx: PoolContext, seams: ScopeSeams): Promise<OpenPanes> {
  const listed = await ctx.herdrCall(["--session", ctx.settings.herdrSession, "pane", "list"], HERDR_CALL_MS);
  const shells: PaneShell[] = [];
  for (const pane of paneIdsOf(listed)) shells.push(await paneShell(ctx, seams, pane));
  return { scopes: new Set(shells.flatMap(({ scope }) => (scope === null ? [] : [scope]))), unscopedUnits: new Set(shells.flatMap(({ units }) => units)) };
}

/** What one open pane's shell shows: the run scope it is in, or else the units its environment names. */
type PaneShell = Readonly<{ scope: string | null; units: readonly string[] }>;

/**
 * The shell of `pane` and where it is. THROWS when herdr names no shell for it or its cgroup cannot be read.
 * @param ctx the board
 * @param seams what the machine is read through
 * @param pane the pane herdr lists
 */
async function paneShell(ctx: PoolContext, seams: ScopeSeams, pane: string): Promise<PaneShell> {
  const shellPid = await shellOf(ctx, pane);
  const cgroup = cgroupOf(seams, shellPid);
  if (cgroup === null) throw new Error(`the cgroup of pane ${pane}'s shell (${shellPid}) cannot be read`);
  const name = cgroup.slice(cgroup.lastIndexOf("/") + 1);
  return nameOf(name) === null ? { scope: null, units: unitOfEnvironment(seams, shellPid) } : { scope: name, units: [] };
}

/** The unit the environment of the shell `pid`, read through `seams`, names, or none when it names none or cannot be read: a shell the board did not start has no such variable. */
function unitOfEnvironment(seams: ScopeSeams, pid: number): string[] {
  try {
    const entry = seams.read(`/proc/${pid}/environ`).split("\0").find((line) => line.startsWith(`${RUN_UNIT_ENV}=`));
    return entry === undefined ? [] : [entry.slice(RUN_UNIT_ENV.length + 1)];
  } catch {
    return [];
  }
}

/** What the board knows of its runs: the units it has a run folder for, and the units of the runs its queue holds as live or parked. */
export type Board = Readonly<{ units: ReadonlySet<string>; live: ReadonlySet<string> }>;

/** The board of `ctx`: its run folders, a ticket's or a batch's, named as `runUnitName` names their run, and its live and parked runs. */
export function boardOf(ctx: PoolContext): Board {
  const tickets = join(ctx.settings.stateDir, "tickets");
  const running = ctx.store.get().entries.filter((entry) => isLive(entry) || isParked(entry));
  return { units: new Set([...foldersIn(tickets), ...foldersIn(dirname(batchDir(ctx.settings, "x")))].map(runUnitName)), live: new Set(running.map((entry) => runUnitName(entry.batch ?? entry.ticket.key))) };
}

/** The names of the folders in `path`; none when it is not there. */
function foldersIn(path: string): string[] {
  try {
    return readdirSync(path, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

/** The unit and the time in the `name` of a scope of the runs' slice, or null for a name that is neither a run's nor a command's. PURE. */
export function nameOf(name: string): ScopeName | null {
  const command = COMMAND_SCOPE.exec(name);
  if (command !== null) return { unit: command[1]!, time: Number(command[2]), command: true };
  const run = RUN_SCOPE.exec(name);
  return run === null ? null : { unit: run[1]!, time: Number(run[2]), command: false };
}

/**
 * The scopes of `scopes` that a finished run left, as the header says. PURE.
 * @param scopes the scopes of the runs' slice, as listed before the panes were read
 * @param panes what the open panes show
 * @param board what the board knows of its runs
 */
export function leftScopes(scopes: readonly SliceScope[], panes: OpenPanes, board: Board): SliceScope[] {
  const current = currentScopeTimes(panes);
  return scopes.filter((scope) => {
    const parsed = nameOf(scope.name);
    if (parsed === null || !board.units.has(parsed.unit) || panes.unscopedUnits.has(parsed.unit)) return false;
    if (!parsed.command) return !board.live.has(parsed.unit) && !panes.scopes.has(scope.name);
    const since = current.get(parsed.unit);
    return since === undefined ? !board.live.has(parsed.unit) : parsed.time < since;
  });
}

/** The time in the name of the newest run scope an open pane's shell is in (`panes` show them), for each unit. PURE. */
export function currentScopeTimes(panes: OpenPanes): Map<string, number> {
  const current = new Map<string, number>();
  for (const parsed of [...panes.scopes].map(nameOf)) {
    if (parsed !== null && !parsed.command) current.set(parsed.unit, Math.max(parsed.time, current.get(parsed.unit) ?? 0));
  }
  return current;
}

/** Stop the left scope `scope` of the board `ctx` through `seams`, and say so, with the ticket and how many processes it held; a refusal is said once, and the scope is tried again at the next pass. */
async function stopLeft(ctx: PoolContext, seams: ScopeSeams, scope: SliceScope): Promise<void> {
  const label = labelOf(scope.name);
  try {
    await stopScope(seams, scope.name);
    log(`${label}: ended its left scope ${scope.name}, which held ${scope.processes} process${scope.processes === 1 ? "" : "es"}`);
  } catch (err) {
    sayOnce(ctx, scope.name, `${label}: its left scope ${scope.name} (${scope.processes} process${scope.processes === 1 ? "" : "es"}) was not ended (${messageOf(err)}); tried again at the next pass`);
  }
}

/** What the log calls the run whose scope is `name`: its ticket's key, else its unit. PURE. */
function labelOf(name: string): string {
  const unit = nameOf(name)?.unit ?? name;
  return /^agent-org-run-([A-Z][A-Z0-9]*)_(\d+)$/.exec(unit)?.slice(1).join("-") ?? unit;
}

/** Say `line` once for `subject` while the instance of `ctx` runs. */
function sayOnce(ctx: PoolContext, subject: string, line: string): void {
  const said = refusedBy.get(ctx) ?? new Set<string>();
  refusedBy.set(ctx, said);
  if (said.has(subject)) return;
  said.add(subject);
  log(line);
}
