// @ts-check
/**
 * The board ends the run scopes a finished run left (HEY-244). herdr ends a closed workspace's pane, and what a run detached from it stays: on 2026-12-21 a finished run's `check:changed` loop held both suite slots for eight hours, and
 * the scopes of HEY-237 and HEY-226 still held processes whose worktree was deleted. Reparenting to `systemd --user` does not move a process out of its scope, so the scope names all of them, and stopping it ends them.
 *
 * ONE PASS, in the minute `keepRunsCapped` already runs, so it covers every way a run ends, a crash and a board restart included. THE ORDER OF A PASS: the scopes are listed FIRST, then each open pane's shell and its cgroup are read,
 * then it decides. A run started during the pass is then not in the list. WHEN IN DOUBT NOTHING IS STOPPED: a pane list, a shell or a cgroup that cannot be read stops the whole pass. A pane herdr says it does not have closed after it was listed: it is no open pane, and the pass goes on.
 *
 * THE BOARD'S OWN SCOPES are those of a ticket or batch it has a run folder for, and those of a reviewer, a new-ticket or verifier run or the publish run (HEY-292, no run folder) that this instance saw hold an open pane's shell, or
 * whose processes name its herdr session in `HERDR_SESSION` and no other. No other kind is judged by the session: this repository's host tests make scopes from inside a worker's pane, which names it too. A scope of the second group
 * is stopped only when the previous completed pass found it left as well, since no queue entry says a reviewer is live and one incomplete pane listing must not end a review.
 *
 * One of the board's scopes is LEFT when
 * - for a run's own scope (`<unit>-<time>.scope`), no open pane's shell is in it;
 * - for a command's scope (`<unit>-cmd-<time><pid>.scope`, made by `atomaut budget run`), no scope of its unit has an open pane's shell, or the command's time is before the time in the name of the one that has (it belongs to an
 *   earlier run of the ticket).
 * A unit with an open pane whose shell is in no run scope yet (the scope is being made, or was refused) is not left: its pane's environment names it (`ATOMAUT_RUN_UNIT`). A parked run keeps its pane, so it is spared with no rule of its own.
 * A starting or running new-ticket or publish run counts as live. A run the queue holds as live or parked is spared whatever the panes show (herdr may list no pane while it restores them): its own scopes are never left, and its command scopes only when they are older than the scope its pane's shell is in.
 *
 * FIRST OF EACH PASS, the failed scopes of commands are cleared (`forget-failed-scopes.ts`, HEY-467).
 *
 * WHAT LIVES ON AFTER A PANE CLOSES: a ticket's declared process (`atomaut process start`), which runs in a `.service` unit of its own that the listing of run scopes never returns, until its ticket ends or its limit passes; the scopes
 * of a run the queue holds as live or parked (but for its command scopes older than the run's current one); a unit whose open pane's shell is in no scope yet; and a scope that cannot be shown to be this board's. A reviewer has no
 * declared process, so a finished reviewer's scope is ended whole.
 *
 * A REVIEWER THE BOARD HAS JUST CLOSED OR REPLACED does not wait for this pass (`end-reviewer-scopes.ts`, HEY-559).
 */
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { present } from "../../lib/present.ts";
import { isParked } from "../board-view/crashed-blockers.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { HERDR_CALL_MS } from "../pool/pool-herdr.ts";
import { batchDirectory } from "../pool/pool-paths.ts";
import { log, messageOf, publishPlace, writerPlace } from "../pool/pool-state.ts";
import { isLive } from "../queue/queue-entries-and-outcomes.ts";
import { isPaneGone, shellOf } from "./cap-pane.ts";
import { unitNameOfCgroup } from "./commands-limit.ts";
import type { Board, ListScopes, Memory, OpenPanes, PaneShell, PhasedRun, ScopeName } from "./end-left-scopes.types.ts";
import { endScope } from "./end-scope.ts";
import { forgetFailedScopes } from "./forget-failed-scopes.ts";
import { cgroupOf, paneIdsOf, RUN_UNIT_ENV, runUnitName } from "./scope.ts";
import type { ScopeSeams, SliceScope } from "./scope.types.ts";

/** A run scope's name: its unit and the time (ms) it was made. */
const RUN_SCOPE = /^(agent-org-run-[^-]+)-(\d+)\.scope$/;
/** A command scope's name: its unit and what `atomaut budget run` made it of, the time in ms (13 digits) and then its pid. `atomaut break-check` names the scope of each of its runs the same way, and marks it. */
const COMMAND_SCOPE = /^(agent-org-run-[^-]+)-cmd-(\d{13})\d*(?:-break-check)?\.scope$/;

/** The units of the board's runs that have no run folder: a reviewer's, a new-ticket or verifier run's and the publish run's (their herdr names start `reviewer-`, `t-writer-` and `t-publish-`). */
const FOLDERLESS_UNIT = /^agent-org-run-(reviewer_|t_writer_|t_publish_)/;

const memories = new WeakMap<PoolContext, Memory>();

/**
 * Stop each left scope of the runs' slice. A pool given no `runScopes`, or seams with no `scopes` read, does nothing. It never throws: what is not read is logged once and nothing is stopped, and a stop that is refused is logged once for the scope.
 * @param context the board
 */
export async function endLeftScopes(context: PoolContext): Promise<void> {
  const seams = context.deps.runScopes;
  if (seams?.scopes === undefined) return;
  await passSafely(context, seams, seams.scopes);
}

/**
 * One pass of `endLeftScopes`: it never throws, and a pass that fails says so once and stops nothing.
 * @param context the board
 * @param seams what the machine is read and called through
 * @param listScopes the read of the runs' slice
 */
async function passSafely(context: PoolContext, seams: ScopeSeams, listScopes: ListScopes): Promise<void> {
  try {
    await passOver(context, seams, listScopes);
  } catch (error: unknown) {
    sayOnce(context, "pass", `the scopes of finished runs were not checked (${messageOf(error)}); nothing was stopped`);
  }
}

/**
 * One pass: list the scopes with `listScopes` FIRST, read the open panes, then stop each left scope that is due, as the header says. THROWS when a read fails, before anything is stopped.
 * @param context the board
 * @param seams what the machine is read and called through
 * @param listScopes the read of the runs' slice
 */
async function passOver(context: PoolContext, seams: ScopeSeams, listScopes: ListScopes): Promise<void> {
  const scopes = await clearFailedAndListRest(context, seams, listScopes);
  const panes = await openPanes(context, seams);
  const memory = memoryOf(context);
  memory.seen = seenNow(memory.seen, scopes, panes);
  const board = boardOf(context);
  const left = leftScopes(scopes, panes, board);
  const due = dueOf(left, board, memory.leftLast);
  memory.leftLast = new Set(left.map(({ name }) => name));
  for (const scope of due) await stopLeft(context, seams, scope);
}

/**
 * The scopes of `listScopes` that did not end failed. The failed ones are cleared first, not stopped (`forget-failed-scopes.ts`, HEY-467).
 * @param context the board
 * @param seams what the machine is read and called through
 * @param listScopes the read of the runs' slice
 */
async function clearFailedAndListRest(context: PoolContext, seams: ScopeSeams, listScopes: ListScopes): Promise<SliceScope[]> {
  const listed = await listScopes();
  const failed = listed.flatMap(({ name, failed: failure }) => (failure === undefined ? [] : { name, ...failure }));
  await forgetFailedScopes(context, seams, { failed, units: boardOf(context).units, say: (subject, line) => sayOnce(context, subject, line) });
  return listed.filter((scope) => scope.failed === undefined);
}

/**
 * The memory of the passes of `context`.
 * @param context the board
 */
function memoryOf(context: PoolContext): Memory {
  const memory = memories.get(context) ?? { said: new Set<string>(), seen: new Set<string>(), leftLast: new Set<string>() };
  memories.set(context, memory);
  return memory;
}

/** The run scopes seen in a pane: those of `before` still among the listed `scopes`, and those the open `panes` show now. PURE. */
function seenNow(before: ReadonlySet<string>, scopes: readonly SliceScope[], panes: OpenPanes): Set<string> {
  const stillListed = scopes.map(({ name }) => name).filter((name) => before.has(name));
  return new Set([...stillListed, ...panes.scopes]);
}

/** The scopes of `left` to stop now: those of a run `board` has a folder for, and those the previous completed pass found left too (`leftLast`). PURE. */
function dueOf(left: readonly SliceScope[], board: Board, leftLast: ReadonlySet<string>): SliceScope[] {
  return left.filter(({ name }) => board.units.has(present(nameOf(name), "the unit of a left scope").unit) || leftLast.has(name));
}

/**
 * Read every open pane's shell and its cgroup; a pane that closed since it was listed is not open. THROWS when the panes cannot be listed or an open one's shell cannot be read: the pass then stops nothing.
 * @param context the board
 * @param seams what the machine is read and called through
 */
export async function openPanes(context: PoolContext, seams: ScopeSeams): Promise<OpenPanes> {
  const listed = await context.herdrCall(["--session", context.settings.herdrSession, "pane", "list"], HERDR_CALL_MS);
  const shells: PaneShell[] = [];
  for (const pane of paneIdsOf(listed)) {
    try {
      shells.push(await paneShell(context, seams, pane));
    } catch (error) {
      shells.push(closedPane(error));
    }
  }
  return { scopes: new Set(shells.flatMap(({ scope }) => (scope === null ? [] : [scope]))), unscopedUnits: new Set(shells.flatMap(({ units }) => units)) };
}

/**
 * What a pane that closed after the listing shows, which is nothing. THROWS `error` when it says anything but that herdr has no such pane. PURE.
 * @param error what reading the pane's shell said
 */
function closedPane(error: unknown): PaneShell {
  if (!isPaneGone(error)) throw error;
  return { scope: null, units: [] };
}

/**
 * The shell of `pane` and where it is. THROWS when herdr names no shell for it or its cgroup cannot be read.
 * @param context the board
 * @param seams what the machine is read through
 * @param pane the pane herdr lists
 */
async function paneShell(context: PoolContext, seams: ScopeSeams, pane: string): Promise<PaneShell> {
  const shellPid = await shellOf(context, pane);
  const cgroup = cgroupOf(seams, shellPid);
  if (cgroup === null) throw new Error(`the cgroup of pane ${pane}'s shell (${shellPid}) cannot be read`);
  const name = unitNameOfCgroup(cgroup);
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

/**
 * The board of `context`: the units of its run folders (a ticket's or a batch's) and of its live and parked runs, named as `runUnitName` names them, its herdr session and the scopes its passes saw in a pane.
 * @param context the board
 */
export function boardOf(context: PoolContext): Board {
  const tickets = join(context.settings.stateDir, "tickets");
  const folders = [...foldersIn(tickets), ...foldersIn(dirname(batchDirectory(context.settings, "x")))];
  return { units: new Set(folders.map(runUnitName)), live: new Set(liveRuns(context).map(runUnitName)), session: context.settings.herdrSession, seen: memoryOf(context).seen };
}

/**
 * Whether a run entry is under way: starting or running.
 * @param run the run entry, whose phase is read
 */
const isUnderWay = (run: PhasedRun): boolean => run.phase === "starting" || run.phase === "running";

/**
 * What the units of the live runs of `context` are named after: each live or parked ticket or batch, and each starting or running new-ticket and publish run.
 * @param context the board
 */
function liveRuns(context: PoolContext): string[] {
  const { entries, writers = [], publish } = context.store.get();
  return [
    ...entries.filter((entry) => isLive(entry) || isParked(entry)).map((entry) => entry.batch ?? entry.ticket.key),
    ...writers.filter(isUnderWay).map((run) => writerPlace(context, run).name),
    ...(publish !== undefined && isUnderWay(publish) ? [publishPlace(context, publish).name] : []),
  ];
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
  if (command !== null) return { unit: command[1], time: Number(command[2]), command: true };
  const run = RUN_SCOPE.exec(name);
  return run === null ? null : { unit: run[1], time: Number(run[2]), command: false };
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
    if (parsed === null || !isBoards(scope, parsed.unit, board) || panes.unscopedUnits.has(parsed.unit)) return false;
    if (!parsed.command) return !board.live.has(parsed.unit) && !panes.scopes.has(scope.name);
    const since = current.get(parsed.unit);
    return since === undefined ? !board.live.has(parsed.unit) : parsed.time < since;
  });
}

/** Whether the scope called `name`, of the unit `unit`, whose processes name `sessions`, is one of the scopes of `board`, as the header says. PURE. */
function isBoards({ name, sessions = [] }: SliceScope, unit: string, board: Board): boolean {
  if (board.units.has(unit)) return true;
  const namesOnlyOwn = sessions.length > 0 && sessions.every((session) => session === board.session);
  return FOLDERLESS_UNIT.test(unit) && (board.seen.has(name) || namesOnlyOwn);
}

/** The time in the name of the newest run scope an open pane's shell is in (`panes` show them), for each unit. PURE. */
export function currentScopeTimes(panes: OpenPanes): Map<string, number> {
  const current = new Map<string, number>();
  for (const scopeName of panes.scopes) {
    const parsed = nameOf(scopeName);
    if (parsed !== null && !parsed.command) current.set(parsed.unit, Math.max(parsed.time, current.get(parsed.unit) ?? 0));
  }
  return current;
}

/**
 * End the left scope `scope` of the board `context` through `seams` (`end-scope.ts`), and say so once, with its run and what it held; a refusal is said once too, and the scope is tried again at the next pass.
 * Nothing is said of a scope that was gone before the stop: the board ended nothing.
 * @param context the board
 * @param seams the manager's seams
 * @param scope the left scope to stop
 */
export async function stopLeft(context: PoolContext, seams: ScopeSeams, scope: SliceScope): Promise<void> {
  const label = labelOf(scope.name);
  const killed = (what: string): void => sayOnce(context, `killed ${scope.name}`, `${label}: its left scope ${scope.name} ${what}`);
  try {
    if (await endScope(seams, scope.name, killed) === "gone") return;
    sayOnce(context, `ended ${scope.name}`, `${label}: ended its left scope ${scope.name}, which held ${heldBy(scope)}`);
  } catch (error) {
    sayOnce(context, scope.name, `${label}: its left scope ${scope.name} (${heldBy(scope)}) was not ended (${messageOf(error)}); tried again at the next pass`);
  }
}

/** How many `processes` a scope held, and their `commands`, the names alone, when they were read: never arguments, which can hold secrets. PURE. */
function heldBy({ processes, commands = [] }: SliceScope): string {
  const count = `${processes} process${processes === 1 ? "" : "es"}`;
  return commands.length === 0 ? count : `${count} (${commands.join(", ")})`;
}

/** What the log calls the run whose scope is `name`: its ticket's key, else its unit without the prefix every unit has. PURE. */
function labelOf(name: string): string {
  const unit = (nameOf(name)?.unit ?? name).slice(runUnitName("").length);
  return /^([A-Z][A-Z0-9]*)_(\d+)$/.exec(unit)?.slice(1).join("-") ?? unit;
}

/**
 * Say `line` once for `subject` while the instance of `context` runs.
 * @param context the board
 * @param subject what the line is about, which says it once
 * @param line the line to say
 */
function sayOnce(context: PoolContext, subject: string, line: string): void {
  const { said } = memoryOf(context);
  if (said.has(subject)) return;
  said.add(subject);
  log(line);
}
