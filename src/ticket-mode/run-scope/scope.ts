// @ts-check
/**
 * A run's pane is moved into a systemd scope of its own (HEY-141), so the board can count what the run takes and freeze it alone. ONLY A REVIEW'S SCOPE HAS A MEMORY CAP (HEY-610): its commands get no
 * scope of their own, so it starts capped and `review-cap/` keeps the cap. No other scope has one (HEY-143): the jobserver shares the host and the pressure guard freezes, and a scope an earlier release capped has its cap lifted.
 * A run that is no review's gets a second scope beside its own for its bare commands, which has a low CPU weight and their memory limit, while its own scope has the highest weight (HEY-676, `bare-scope.ts`).
 * Its own scope also gets a group for bare commands with that limit (HEY-612, `commands-limit.ts`), which they fall back to when there is no bare scope.
 *
 * THE SHELL IS MOVED, THE AGENT COMMAND IS NOT WRAPPED, because herdr's `agent start --kind claude` runs a fixed executable. A process born after the move is born in the scope and inherits
 * its scope and its score. One born before it is moved by itself, each before its children are listed, so no child can slip past between the listing and the move.
 */
import { HERDR_UNIT } from "../../install/herdr/herdr-place.ts";
import { RUNS_SLICE } from "../../install/service/service-memory.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { isReviewScope, REVIEW_BASE_BYTES } from "../review-cap/review-scope.ts";
import { AGENT_WEIGHT, BARE_PROPERTIES, hasBareScope, makeBareScope, weighsAsAgent } from "./bare-scope.ts";
import { AGENT_GROUP, makeCommandsGroup, scopeCgroupOf, unitNameOfCgroup } from "./commands-limit.ts";
import { bareScopeName, isBareScope } from "./end-left-scopes/scope-names.ts";
import type { Move, PidTake, ReadOnce, RunShell, ScopeSeams, ScopeStop } from "./scope.types.ts";

/** The variable a pane's shell carries with its run's unit name, which `atomaut budget run` names a heavy command's scope after. */
export const RUN_UNIT_ENV = "ATOMAUT_RUN_UNIT";

/** A pane's processes, a run's among them, are killed before the board's services (100) and before any other user process (200). */
export const PANE_OOM_SCORE = 500;

const USEC_PER_SEC = 1_000_000;

const MOVE_TRY_MS = 50;
const MOVE_TRIES = 40;

/** What `busctl` says when the pid it was given names no process any more. */
const NO_SUCH_PROCESS = "No such process";

/** What {@link scopeShell} says of a shell that had ended before the manager was asked for its scope: nothing went wrong, so the log says it as info (HEY-465). */
export const PROCESS_ENDED_FIRST = "run scope not made (its process ended first); there is nothing to put in a scope";

const MANAGER = ["--user", "call", "org.freedesktop.systemd1", "/org/freedesktop/systemd1", "org.freedesktop.systemd1.Manager"] as const;

/** systemd's `infinity` for a limit: the largest 64-bit number, written out because a JavaScript number cannot hold it. */
const NO_LIMIT = "18446744073709551615";

/** The unit name of the run `runId`. A `-` in the id is written `_`, so the id stays one part of a scope name that `-` separates. PURE. */
export const runUnitName = (runId: string): string => `agent-org-run-${runId.replaceAll(/[^A-Za-z0-9_.]/g, "_")}`;

/**
 * Put the shell `run` names, and what already runs under it, into a scope of its own, and raise their OOM score, over `seams`. A shell that is in a run's scope gets no second one. A scope that cannot be made
 * never stops the run: the score is still raised. Returns the sentence that says what is wrong with the run's scope, or null.
 */
export async function scopeShell(seams: ScopeSeams, run: RunShell): Promise<string | null> {
  const from = cgroupOf(seams, run.shellPid);
  if (from !== null && isRunScope(scopeCgroupOf(from))) return finishScope(seams, from, run);
  return fillScope({ seams, scope: `${run.unit}-${run.at}.scope`, isLeft: (cgroup) => cgroup === from }, run);
}

/**
 * The shell of `run` is in the run's scope of `cgroup` already. An earlier release may have capped that scope, so its caps are lifted, over `seams`; a review's keeps its cap. A scoping that was cut short (the instance stopped, or the
 * shell moved late) left processes in herdr's cgroup: they are moved into the scope. A scope an earlier release made gets its groups here, and one with a bare scope that has gone gets another.
 */
async function finishScope(seams: ScopeSeams, cgroup: string, { shellPid, session }: RunShell): Promise<string | null> {
  const move = { seams, scope: unitNameOfCgroup(cgroup), isLeft: (at: string | null) => at?.endsWith(`/${HERDR_UNIT.systemd}`) === true };
  const stillCapped = isReviewScope(move.scope) ? null : await liftCaps(move);
  const uncapped = await holdCommands(move, scopeCgroupOf(cgroup));
  const stayed = await takeInto(uncapped === null ? intoAgentGroup(move) : move, shellPid);
  const own = scopeCgroupOf(cgroup);
  const unbared = weighsAsAgent(seams, own) && !hasBareScope(seams, own) ? await holdBare(move, session) : null;
  return stillCapped ?? stayed ?? uncapped ?? unbared;
}

/** Make the bare scope of the run whose scope `move` names: every run's but a review's. Returns what says that it could not be made, or null: a run that is gone needs none. */
async function holdBare({ seams, scope }: Move, session: string): Promise<string | null> {
  const bare = isReviewScope(scope) ? null : bareScopeName(scope);
  if (bare === null) return null;
  try {
    await makeBareScope({ seams, scope: bare, session, start: startScope });
    return null;
  } catch (error) {
    if (await isScopeGone(seams, scope)) return null;
    return `the run's bare commands have no scope of their own (${reasonOf(error)})`;
  }
}

/** Lift, over the `seams` of the move, the memory caps of its `scope`. Returns why one may still stand, or null: none stands on a scope that is gone. */
async function liftCaps({ seams, scope }: Move): Promise<string | null> {
  try {
    await seams.busctl(liftCapsArguments(scope));
    return null;
  } catch (error) {
    if (await isScopeGone(seams, scope)) return null;
    return `a memory cap of an earlier release may still be on the run's scope (${reasonOf(error)})`;
  }
}

/** The `SetUnitProperties` call that takes the memory and swap limits off `scope` until the next boot. PURE. */
export function liftCapsArguments(scope: string): string[] {
  return [...MANAGER, "SetUnitProperties", "sba(sv)", scope, "true", "2", "MemoryMax", "t", NO_LIMIT, "MemorySwapMax", "t", NO_LIMIT];
}

/** The `SetUnitProperties` call that holds `scope` to `capBytes` of memory and no swap until the next boot (HEY-610). PURE. */
export function capScopeArguments(scope: string, capBytes: number): string[] {
  return [...MANAGER, "SetUnitProperties", "sba(sv)", scope, "true", "2", "MemoryMax", "t", String(capBytes), "MemorySwapMax", "t", "0"];
}

/** The `SetUnitProperties` call that holds `scope` to `cores` cores of CPU time until the next boot, or takes its limit off for null (HEY-477). PURE. */
export function cpuQuotaArguments(scope: string, cores: number | null): string[] {
  const perSecond = cores === null ? NO_LIMIT : String(cores * USEC_PER_SEC);
  return [...MANAGER, "SetUnitProperties", "sba(sv)", scope, "true", "1", "CPUQuotaPerSecUSec", "t", perSecond];
}

/** Whether the `scope` of a move over `seams` gets a group for its commands: every run's but a review's, on a host whose seams make one. */
const hasGroups = ({ seams, scope }: Move): boolean => !isReviewScope(scope) && seams.makeGroup !== undefined;

/** Give the scope of `move`, at `cgroup`, its groups. Returns what says that the run's bare commands have no limit, or null: a scope that is gone has none to give. */
async function holdCommands(move: Move, cgroup: string | null): Promise<string | null> {
  return cgroup === null || !hasGroups(move) ? null : uncappedReason(move, cgroup);
}

/** Make the groups of the scope of `move` at `cgroup`. Returns what says that they could not be made, or null. */
async function uncappedReason(move: Move, cgroup: string): Promise<string | null> {
  try {
    await makeCommandsGroup(move.seams, cgroup);
    return null;
  } catch (error) {
    if (await isScopeGone(move.seams, move.scope)) return null;
    return `the run's bare commands have no memory limit (${reasonOf(error)})`;
  }
}

/** `move` with its processes attached to the scope's `agent` group, where the scope has one: a scope with groups holds no process of its own. */
const intoAgentGroup = (move: Move): Move => (hasGroups(move) ? { ...move, group: `/${AGENT_GROUP}` } : move);

/** Make `move`'s scope around `shellPid` and take what runs under the shell with it. Returns what stayed out of a scope, or null. */
async function fillScope(move: Move, { shellPid, session }: RunShell): Promise<string | null> {
  const refused = await makeScope(move, shellPid);
  if (refused !== null) return leftOutside(move.seams, shellPid, refused);
  raiseScore(move.seams, shellPid);
  const stayed = await takeInto(move, shellPid);
  const at = cgroupOf(move.seams, shellPid);
  const uncapped = await holdCommands(move, at === null ? null : scopeCgroupOf(at));
  const unbared = await holdBare(move, session);
  return stayed ?? uncapped ?? unbared;
}

/** Whether the scope was `refused` because the shell `shellPid` had ended. Both must hold: `seams` reads no cgroup for a live shell on a host with no `/proc`, and a live one can be refused for another reason. */
const hasEnded = (seams: ScopeSeams, shellPid: number, refused: string): boolean => refused.includes(NO_SUCH_PROCESS) && cgroupOf(seams, shellPid) === null;

/** Raise the score, through `seams`, of the shell `shellPid` and what runs under it, whose scope was `refused`. Returns what to say of it. */
async function leftOutside(seams: ScopeSeams, shellPid: number, refused: string): Promise<string> {
  if (hasEnded(seams, shellPid, refused)) return PROCESS_ENDED_FIRST;
  await raiseTree(seams, shellPid);
  return `run scope not made (${refused}); the run is not in a scope`;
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
  } catch (error) {
    return reasonOf(error);
  }
}

/** Ask the manager, over the `seams` of the move, for its `scope` around `pid`, and wait until it has moved it: the agent must start inside the scope. THROWS when the call is refused or the shell does not move. */
async function startScope({ seams, scope }: Move, pid: number): Promise<void> {
  await seams.busctl(startScopeArguments(scope, pid));
  await untilMoved(seams, pid, scope);
}

/**
 * The `StartTransientUnit` call that makes `scope` around `pid`, with no memory limit unless it is a review's or a bare scope; a run's own scope that has a bare one gets the highest CPU weight. `OOMPolicy=continue` keeps the scope when the kernel kills one of its processes, so the agent sees its command fail.
 * `PartOf` herdr's unit keeps what stopping herdr did before a pane left its cgroup: every process of its panes ends with it. Without `Delegate` the manager refuses to attach the processes
 * that already run under the shell ("Process migration not available on non-delegated units", measured on systemd 259). PURE.
 */
export function startScopeArguments(scope: string, pid: number): string[] {
  const properties = [...scopeProperties(pid), ...ownProperties(scope)];
  return [...MANAGER, "StartTransientUnit", "ssa(sv)a(sa(sv))", scope, "fail", String(properties.length), ...properties.flat(), "0"];
}

const REVIEW_CAP_PROPERTIES: readonly (readonly string[])[] = [["MemoryMax", "t", String(REVIEW_BASE_BYTES)], ["MemorySwapMax", "t", "0"]];

/** What `scope` has beside {@link scopeProperties}: a review's its cap, a bare scope its weight and limit, and any other run's its weight. PURE. */
function ownProperties(scope: string): readonly (readonly string[])[] {
  if (isReviewScope(scope)) return REVIEW_CAP_PROPERTIES;
  return isBareScope(scope) ? BARE_PROPERTIES : [["CPUWeight", "t", String(AGENT_WEIGHT)]];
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
async function takeDescendants(seams: ScopeSeams, shellPid: number, take: PidTake): Promise<string | null> {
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
  if (!isOutside(move, pid)) return null;
  return attachOrReason(move, pid);
}

function isOutside(move: Move, pid: number): boolean {
  return move.isLeft(cgroupOf(move.seams, pid));
}

async function attachOrReason(move: Move, pid: number): Promise<string | null> {
  try {
    await attach(move, pid);
    return null;
  } catch (error) {
    return isOutside(move, pid) ? reasonOf(error) : null;
  }
}

/** Ask the manager to attach `pid` to the scope of `move`, or to its group. */
const attach = (move: Move, pid: number): Promise<void> => move.seams.busctl([...MANAGER, "AttachProcessesToUnit", "ssau", move.scope, move.group ?? "", "1", String(pid)]);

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

/** Stop `scope` through the manager that `seams` call, as stopping a unit does: SIGTERM to what it holds, and SIGKILL after the scope's own timeout. A scope that is gone is answered so. THROWS when the manager refuses. */
export async function stopScope(seams: ScopeSeams, scope: string): Promise<ScopeStop> {
  try {
    await seams.busctl([...MANAGER, "StopUnit", "ss", scope, "replace"]);
    return "stopped";
  } catch (error) {
    if (await isScopeGone(seams, scope)) return "gone";
    throw error;
  }
}

/** Send SIGKILL to every process of `scope` through the manager that `seams` call. THROWS when the manager refuses. */
export const killScope = (seams: ScopeSeams, scope: string): Promise<void> => seams.busctl([...MANAGER, "KillUnit", "ssi", scope, "all", "9"]);

/**
 * Whether `scope`, a call on which has just failed, is gone, so that the failure is no refusal (HEY-484): only when the manager that `seams` ask answers that the unit is not loaded, never by the failure's text.
 * False when the manager cannot be asked.
 */
export async function isScopeGone(seams: Pick<ScopeSeams, "isLoaded">, scope: string): Promise<boolean> {
  const loaded = await attemptAsync(() => seams.isLoaded(scope));
  return loaded.ok && !loaded.value;
}

/** Whether `cgroup` is a run's scope already. PURE. */
const isRunScope = (cgroup: string): boolean => /\/agent-org-run-[^/]*\.scope$/.test(cgroup);

/** The first line of what `error` says. PURE. */
const reasonOf = (error: unknown): string => (Error.isError(error) ? error.message : String(error)).split("\n", 1)[0];

/** The pid of the shell herdr's `pane process-info` answer, `processInfo`, names, or null. PURE. */
export function shellPidOf(processInfo: string): number | null {
  const pid = orElse(() => JSON.parse(processInfo)?.result?.process_info?.shell_pid as unknown, null);
  return Number.isSafeInteger(pid) && Number(pid) > 0 ? Number(pid) : null;
}

/** The ids of the panes herdr's `pane list` answer, `paneListAnswer`, names. PURE. */
export function paneIdsOf(paneListAnswer: string): string[] {
  const panes = orElse(() => JSON.parse(paneListAnswer)?.result?.panes as unknown, null);
  return Array.isArray(panes) ? panes.flatMap((pane) => (typeof pane?.pane_id === "string" ? [pane.pane_id] : [])) : [];
}

/** The answer of `read`, or `otherwise` for a process that has ended, a `/proc` that is not there or an answer that does not parse. */
function orElse<T>(read: ReadOnce<T>, otherwise: T): T {
  try {
    return read();
  } catch {
    return otherwise;
  }
}
