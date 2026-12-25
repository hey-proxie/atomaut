// @ts-check
/**
 * A run's pane is moved into a systemd scope of its own (HEY-141), so the board can count what the run takes and freeze it alone. NO SCOPE HAS A MEMORY CAP (HEY-143): the jobserver shares the host and the
 * pressure guard freezes, and a scope an earlier release capped has its cap lifted.
 *
 * THE SHELL IS MOVED, THE AGENT COMMAND IS NOT WRAPPED, because herdr's `agent start --kind claude` runs a fixed executable. A process born after the move is born in the scope and inherits
 * its scope and its score. One born before it is moved by itself, each before its children are listed, so no child can slip past between the listing and the move.
 */
import { HERDR_UNIT } from "../../install/herdr/herdr-place.ts";
import { RUNS_SLICE } from "../../install/service/service-memory.ts";
import type { UnitSeams } from "../ticket-process/machine.ts";

/** The variable a pane's shell carries with its run's unit name, which `atomaut budget run` names a heavy command's scope after. */
export const RUN_UNIT_ENV = "ATOMAUT_RUN_UNIT";

/** A pane's processes, a run's among them, are killed before the board's services (100) and before any other user process (200). */
const PANE_OOM_SCORE = 500;

const MOVE_TRY_MS = 50;
const MOVE_TRIES = 40;

const MANAGER = ["--user", "call", "org.freedesktop.systemd1", "/org/freedesktop/systemd1", "org.freedesktop.systemd1.Manager"] as const;

/** systemd's `infinity` for a memory limit: the largest 64-bit number, written out because a JavaScript number cannot hold it. */
const NO_LIMIT = "18446744073709551615";

/** The unit name of the run `runId`. A `-` in the id is written `_`, so the id stays one part of a scope name that `-` separates. PURE. */
export const runUnitName = (runId: string): string => `agent-org-run-${runId.replace(/[^A-Za-z0-9_.]/g, "_")}`;

/** What scoping a run reads and does on the machine. `live.ts` gives the machine's own; a test gives fakes. */
export type ScopeSeams = Readonly<{
  /** `busctl` with `args`; rejects with what it said. */
  busctl: (args: readonly string[]) => Promise<void>;
  /** A file's text; throws when it cannot be read. */
  read: (path: string) => string;
  /** A directory's entries; throws when it cannot be read. */
  list: (path: string) => readonly string[];
  write: (path: string, text: string) => void;
  wait: (ms: number) => Promise<void>;
  /** The run scopes in the runs' slice now, each with how many processes it holds; rejects with what it said. A host that has no such read ends no left scope (HEY-244). */
  scopes?: () => Promise<readonly SliceScope[]>;
  /** The units of the tickets' own processes (HEY-261). A host that has no such read stops none. */
  processes?: UnitSeams;
}>;

/** One scope of the runs' slice: its unit name, how many processes it holds, and, where the machine reads them, the herdr sessions their environments name and their command names (HEY-292). */
export type SliceScope = Readonly<{ name: string; processes: number; sessions?: readonly string[]; commands?: readonly string[] }>;

/** The run to put in a scope: its unit, when that is done (which makes the scope's name its own) and its pane's shell. */
export type RunShell = Readonly<{ unit: string; at: number; shellPid: number }>;

/** A scope being filled: its name, and whether a cgroup is one its processes are moved out of. */
type Move = Readonly<{ seams: ScopeSeams; scope: string; isLeft: (cgroup: string | null) => boolean }>;

/**
 * Put the shell `run` names, and what already runs under it, into a scope of its own, and raise their OOM score, over `seams`. A shell that is in a run's scope gets no second one. A scope that cannot be made
 * never stops the run: the score is still raised. Returns the sentence that says what is wrong with the run's scope, or null.
 */
export async function scopeShell(seams: ScopeSeams, run: RunShell): Promise<string | null> {
  const from = cgroupOf(seams, run.shellPid);
  if (from !== null && isRunScope(from)) return finishScope(seams, from, run.shellPid);
  return fillScope({ seams, scope: `${run.unit}-${run.at}.scope`, isLeft: (cgroup) => cgroup === from }, run.shellPid);
}

/**
 * The shell `shellPid` is in the run's scope of `cgroup` already. An earlier release may have capped that scope, so its caps are lifted, over `seams`. A scoping that was cut short (the instance stopped, or the
 * shell moved late) left processes in herdr's cgroup: they are moved into the scope.
 */
async function finishScope(seams: ScopeSeams, cgroup: string, shellPid: number): Promise<string | null> {
  const move = { seams, scope: cgroup.slice(cgroup.lastIndexOf("/") + 1), isLeft: (at: string | null) => at?.endsWith(`/${HERDR_UNIT.systemd}`) === true };
  const stillCapped = await liftCaps(move);
  const stayed = await takeInto(move, shellPid);
  return stillCapped ?? stayed;
}

/** Lift, over the `seams` of the move, the memory caps of its `scope`. Returns why one may still stand, or null. */
async function liftCaps({ seams, scope }: Move): Promise<string | null> {
  try {
    await seams.busctl(liftCapsArguments(scope));
    return null;
  } catch (err) {
    return `a memory cap of an earlier release may still be on the run's scope (${reasonOf(err)})`;
  }
}

/** The `SetUnitProperties` call that takes the memory and swap limits off `scope` until the next boot. PURE. */
export function liftCapsArguments(scope: string): string[] {
  return [...MANAGER, "SetUnitProperties", "sba(sv)", scope, "true", "2", "MemoryMax", "t", NO_LIMIT, "MemorySwapMax", "t", NO_LIMIT];
}

/** Make `move`'s scope around `shellPid` and take what runs under the shell with it. Returns what stayed out of a scope, or null. */
async function fillScope(move: Move, shellPid: number): Promise<string | null> {
  const refused = await makeScope(move, shellPid);
  if (refused !== null) {
    await raiseTree(move.seams, shellPid);
    return `run scope not made (${refused}); the run is not in a scope`;
  }
  raiseScore(move.seams, shellPid);
  return takeInto(move, shellPid);
}

/** Move what runs under `shellPid` into the scope of `move`. Returns what stayed out of it, or null. */
async function takeInto(move: Move, shellPid: number): Promise<string | null> {
  const stayed = await takeDescendants(move.seams, shellPid, (pid) => moveOne(move, pid));
  return stayed === null ? null : `a process of the run stayed outside its run scope (${stayed}), so it is not in a scope`;
}

/** Raise the score, through `seams`, of the shell `shellPid` and of all that runs under it to a pane's. */
export async function raiseTree(seams: ScopeSeams, shellPid: number): Promise<void> {
  raiseScore(seams, shellPid);
  await takeDescendants(seams, shellPid, async () => null);
}

/** Make the scope of `move` around the shell `pid`. Returns why it could not, or null. */
async function makeScope(move: Move, pid: number): Promise<string | null> {
  try {
    await startScope(move, pid);
    return null;
  } catch (err) {
    return reasonOf(err);
  }
}

/** Ask the manager, over the `seams` of the move, for its `scope` around `pid`, and wait until it has moved it: the agent must start inside the scope. THROWS when the call is refused or the shell does not move. */
async function startScope({ seams, scope }: Move, pid: number): Promise<void> {
  await seams.busctl(startScopeArgs(scope, pid));
  await untilMoved(seams, pid, scope);
}

/**
 * The `StartTransientUnit` call that makes `scope` around `pid`, with no memory limit. `OOMPolicy=continue` keeps the scope when the kernel kills one of its processes, so the agent sees its command fail.
 * `PartOf` herdr's unit keeps what stopping herdr did before a pane left its cgroup: every process of its panes ends with it. Without `Delegate` the manager refuses to attach the processes
 * that already run under the shell ("Process migration not available on non-delegated units", measured on systemd 259). PURE.
 */
export function startScopeArgs(scope: string, pid: number): string[] {
  const properties = scopeProperties(pid);
  return [...MANAGER, "StartTransientUnit", "ssa(sv)a(sa(sv))", scope, "fail", String(properties.length), ...properties.flat(), "0"];
}

/** A run scope's properties, each as `busctl` takes it: its name, its type and its value. It starts around `pid`. PURE. */
function scopeProperties(pid: number): readonly (readonly string[])[] {
  return [
    ["PIDs", "au", "1", String(pid)],
    ["Slice", "s", RUNS_SLICE],
    ["OOMPolicy", "s", "continue"],
    ["PartOf", "as", "1", HERDR_UNIT.systemd],
    ["Delegate", "b", "true"],
    ["CollectMode", "s", "inactive-or-failed"],
  ];
}

/** The call returns before the manager has moved `pid` into `scope`, so wait until `seams` reads it there. THROWS when it does not move. */
async function untilMoved(seams: ScopeSeams, pid: number, scope: string): Promise<void> {
  for (let attempt = 0; attempt < MOVE_TRIES; attempt++) {
    if (cgroupOf(seams, pid)?.endsWith(`/${scope}`) === true) return;
    await seams.wait(MOVE_TRY_MS);
  }
  throw new Error(`the shell did not move into ${scope}`);
}

/** Raise the score, through `seams`, of every process under `shellPid` and `take` each, a parent before its children are listed. Returns the last reason `take` gave, or null. */
async function takeDescendants(seams: ScopeSeams, shellPid: number, take: (pid: number) => Promise<string | null>): Promise<string | null> {
  const waiting = childrenOf(seams, shellPid);
  let stayed: string | null = null;
  for (let pid = waiting.shift(); pid !== undefined; pid = waiting.shift()) {
    stayed = await take(pid) ?? stayed;
    waiting.push(...childrenAfterScore(seams, pid));
  }
  return stayed;
}

/** Raise the score of `pid` through `seams`, then list its children. */
function childrenAfterScore(seams: ScopeSeams, pid: number): number[] {
  raiseScore(seams, pid);
  return childrenOf(seams, pid);
}

/** Move `pid` into `move`'s scope when it is still in the cgroup the move empties: one in a scope of its own keeps it. Returns why a process that is still there stayed outside, or null. */
async function moveOne(move: Move, pid: number): Promise<string | null> {
  const isOutside = () => move.isLeft(cgroupOf(move.seams, pid));
  return isOutside() ? attach(move, pid).then(() => null, (err: unknown) => (isOutside() ? reasonOf(err) : null)) : null;
}

/** Ask the manager to attach `pid` to the scope of `move`. */
const attach = (move: Move, pid: number): Promise<void> => move.seams.busctl([...MANAGER, "AttachProcessesToUnit", "ssau", move.scope, "", "1", String(pid)]);

/** The processes `seams` reads as `pid`'s children, of any of its threads. */
function childrenOf(seams: ScopeSeams, pid: number): number[] {
  const threads = orElse(() => seams.list(`/proc/${pid}/task`), []);
  return threads.flatMap((thread) => orElse(() => seams.read(`/proc/${pid}/task/${thread}/children`), "").split(/\s+/).filter(Boolean).map(Number));
}

/** Raise the score of `pid` to a pane's through `seams`, and never lower one: a browser's renderer may hold a higher one. */
function raiseScore(seams: ScopeSeams, pid: number): void {
  const path = `/proc/${pid}/oom_score_adj`;
  orElse(() => {
    if (Number(seams.read(path)) < PANE_OOM_SCORE) seams.write(path, String(PANE_OOM_SCORE));
  }, undefined);
}

/** The cgroup `seams` reads `pid` in, or null. */
export const cgroupOf = (seams: ScopeSeams, pid: number): string | null => orElse(() => /^0::(.*)$/m.exec(seams.read(`/proc/${pid}/cgroup`))?.[1] ?? null, null);

/** Stop `scope` through the manager that `seams` call, as stopping a unit does: SIGTERM to what it holds, and SIGKILL after the scope's own timeout. THROWS when the manager refuses. */
export const stopScope = (seams: ScopeSeams, scope: string): Promise<void> => seams.busctl([...MANAGER, "StopUnit", "ss", scope, "replace"]);

/** Whether `cgroup` is a run's scope already. PURE. */
const isRunScope = (cgroup: string): boolean => /\/agent-org-run-[^/]*\.scope$/.test(cgroup);

/** The first line of what `err` says. PURE. */
const reasonOf = (err: unknown): string => (err instanceof Error ? err.message : String(err)).split("\n")[0]!;

/** The pid of the shell herdr's `pane process-info` answer, `processInfo`, names, or null. PURE. */
export function shellPidOf(processInfo: string): number | null {
  const pid = orElse(() => JSON.parse(processInfo)?.result?.process_info?.shell_pid as unknown, null);
  return Number.isInteger(pid) && Number(pid) > 0 ? Number(pid) : null;
}

/** The ids of the panes herdr's `pane list` answer, `paneList`, names. PURE. */
export function paneIdsOf(paneList: string): string[] {
  const panes = orElse(() => JSON.parse(paneList)?.result?.panes as unknown, null);
  return Array.isArray(panes) ? panes.flatMap((pane) => (typeof pane?.pane_id === "string" ? [pane.pane_id] : [])) : [];
}

/** The answer of `read`, or `otherwise` for a process that has ended, a `/proc` that is not there or an answer that does not parse. */
function orElse<T>(read: () => T, otherwise: T): T {
  try {
    return read();
  } catch {
    return otherwise;
  }
}
