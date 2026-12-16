// @ts-check
/**
 * A run's pane is moved into a capped systemd scope of its own, so a run that uses too much memory is killed alone (HEY-141; the ticket's ADR 0001, attached to it)
 *
 * THE SHELL IS MOVED, THE AGENT COMMAND IS NOT WRAPPED, because herdr's `agent start --kind claude` runs a fixed executable. A process born after the move is born in the scope and inherits
 * its cap and its score. One born before it is moved by itself, each before its children are listed, so no child can slip past between the listing and the move.
 */
import { HERDR_UNIT } from "../../install/herdr-place.ts";
import { RUNS_SLICE } from "../../install/service-memory.ts";

/** The variable a pane's shell carries with its run's unit name, which the brief's heavy commands name their own scope after. */
export const RUN_UNIT_ENV = "AGENT_ORG_RUN_UNIT";

/** The part of the host's memory one run may use. */
const RUN_MEMORY_SHARE = 0.6;

/** A pane's processes, a run's among them, are killed before the board's services (100) and before any other user process (200). */
const PANE_OOM_SCORE = 500;

const MOVE_TRY_MS = 50;
const MOVE_TRIES = 40;

const MANAGER = ["--user", "call", "org.freedesktop.systemd1", "/org/freedesktop/systemd1", "org.freedesktop.systemd1.Manager"] as const;

/** The unit name of the run `runId`. A `-` in the id is written `_`, so the id stays one part of a scope name that `-` separates. PURE. */
export const runUnitName = (runId: string): string => `agent-org-run-${runId.replace(/[^A-Za-z0-9_.]/g, "_")}`;

/** What capping a run reads and does on the machine. `live.ts` gives the machine's own; a test gives fakes. */
export type ScopeSeams = Readonly<{
  /** `busctl` with `args`; rejects with what it said. */
  busctl: (args: readonly string[]) => Promise<void>;
  /** A file's text; throws when it cannot be read. */
  read: (path: string) => string;
  /** A directory's entries; throws when it cannot be read. */
  list: (path: string) => readonly string[];
  write: (path: string, text: string) => void;
  totalMemory: () => number;
  wait: (ms: number) => Promise<void>;
}>;

/** The run to cap: its unit, when it is capped (which makes the scope's name its own) and its pane's shell. */
export type RunShell = Readonly<{ unit: string; at: number; shellPid: number }>;

/** A scope being filled: its name, and whether a cgroup is one its processes are moved out of. */
type Move = Readonly<{ seams: ScopeSeams; scope: string; isLeft: (cgroup: string | null) => boolean }>;

/**
 * Put the shell `run` names, and what already runs under it, into a capped scope, and raise their OOM score, over `seams`. A shell that is in a run's scope gets no second one. A scope that cannot be made
 * never stops the run: the score is still raised. Returns the sentence that says what is not capped, or null.
 */
export async function capShell(seams: ScopeSeams, run: RunShell): Promise<string | null> {
  const from = cgroupOf(seams, run.shellPid);
  if (from !== null && isRunScope(from)) return finishScope(seams, from, run.shellPid);
  return fillScope({ seams, scope: `${run.unit}-${run.at}.scope`, isLeft: (cgroup) => cgroup === from }, run.shellPid);
}

/** A capping that was cut short (the instance stopped, or the shell moved late) left processes in herdr's cgroup: move them, over `seams`, into the scope of `cgroup`, which the shell `shellPid` is in. */
async function finishScope(seams: ScopeSeams, cgroup: string, shellPid: number): Promise<string | null> {
  const move = { seams, scope: cgroup.slice(cgroup.lastIndexOf("/") + 1), isLeft: (at: string | null) => at?.endsWith(`/${HERDR_UNIT.systemd}`) === true };
  return takeInto(move, shellPid);
}

/** Make `move`'s scope around `shellPid` and take what runs under the shell with it. Returns what is not capped, or null. */
async function fillScope(move: Move, shellPid: number): Promise<string | null> {
  const refused = await makeScope(move, shellPid);
  if (refused !== null) {
    await raiseTree(move.seams, shellPid);
    return `memory scope not made (${refused}); the run is not capped`;
  }
  raiseScore(move.seams, shellPid);
  return takeInto(move, shellPid);
}

/** Move what runs under `shellPid` into the scope of `move`. Returns what is not capped, or null. */
async function takeInto(move: Move, shellPid: number): Promise<string | null> {
  const stayed = await takeDescendants(move.seams, shellPid, (pid) => moveOne(move, pid));
  return stayed === null ? null : `a process of the run stayed outside its memory scope (${stayed}), so it is not capped`;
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
  await seams.busctl(startScopeArgs(scope, pid, Math.floor(seams.totalMemory() * RUN_MEMORY_SHARE)));
  await untilMoved(seams, pid, scope);
}

/**
 * The `StartTransientUnit` call that makes `scope` around `pid`, capped at `memoryMax` bytes with no swap. `OOMPolicy=continue` kills only the largest process, so the agent sees its command fail.
 * `PartOf` herdr's unit keeps what stopping herdr did before a pane left its cgroup: every process of its panes ends with it. Without `Delegate` the manager refuses to attach the processes
 * that already run under the shell ("Process migration not available on non-delegated units", measured on systemd 259). PURE.
 */
export function startScopeArgs(scope: string, pid: number, memoryMax: number): string[] {
  const properties = scopeProperties(pid, memoryMax);
  return [...MANAGER, "StartTransientUnit", "ssa(sv)a(sa(sv))", scope, "fail", String(properties.length), ...properties.flat(), "0"];
}

/** A run scope's properties, each as `busctl` takes it: its name, its type and its value. It starts around `pid`, capped at `memoryMax` bytes. PURE. */
function scopeProperties(pid: number, memoryMax: number): readonly (readonly string[])[] {
  return [
    ["PIDs", "au", "1", String(pid)],
    ["Slice", "s", RUNS_SLICE],
    ["MemoryMax", "t", String(memoryMax)],
    ["MemorySwapMax", "t", "0"],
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

/** Move `pid` into `move`'s scope when it is still in the cgroup the move empties: one in a scope of its own keeps that scope's cap. Returns why a process that is still there stayed outside, or null. */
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
const cgroupOf = (seams: ScopeSeams, pid: number): string | null => orElse(() => /^0::(.*)$/m.exec(seams.read(`/proc/${pid}/cgroup`))?.[1] ?? null, null);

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
