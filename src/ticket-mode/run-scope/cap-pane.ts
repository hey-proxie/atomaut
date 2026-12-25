// @ts-check
/**
 * Put the run in one of the pool's panes in its scope, and raise the other panes' OOM scores (HEY-141): herdr names each pane's shell, and `scope.ts` moves or raises it. This never throws: a run that cannot
 * be put in a scope runs, and the log says so once. No scope has a memory cap (HEY-143); the names that say "cap" are older.
 */
import { levelLine } from "../../lib/level-line.ts";
import { HERDR_CALL_MS } from "../pool/pool-herdr.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { paneIdsOf, raiseTree, scopeShell, shellPidOf } from "./scope.ts";
import type { ScopeSeams } from "./scope.types.ts";
import type { RunPane } from "./cap-pane.types.ts";
import type { StderrCarrier } from "./cap-pane.types.ts";
/**
 * Put the run in the pane `run` of the pool `ctx` in its scope. A pool given no `runScopes` makes none. A pane is taken by one caller at a time, and a second one waits for it: a start and the sweep would
 * otherwise both find the shell in herdr's cgroup and each make a scope.
 * @param context the pool whose pane is capped
 */
export async function capPane(context: PoolContext, run: RunPane): Promise<void> {
  const seams = context.deps.runScopes;
  if (seams === undefined) return;
  const underWay = context.capping.get(run.pane);
  if (underWay !== undefined) return underWay;
  const capping = capAndClearing(context, seams, run);
  context.capping.set(run.pane, capping);
  return capping;
}

async function capAndClearing(context: PoolContext, seams: ScopeSeams, run: RunPane): Promise<void> {
  try {
    await capAndSay(context, seams, run);
  } finally {
    context.capping.delete(run.pane);
  }
}

/**
 * Put the run in the pane `run` of the pool `ctx` in its scope over `seams`, and say what was wrong.
 * @param context the pool whose pane is capped
 */
async function capAndSay(context: PoolContext, seams: ScopeSeams, run: RunPane): Promise<void> {
  const problem = await capProblem(context, seams, run);
  if (problem !== null) sayOnce(context, run, problem);
}

/**
 * Say `problem` for the pane of `run`, once while the instance of `ctx` runs: the pane is tried again every minute.
 * @param context the pool whose said problems are kept
 */
function sayOnce(context: PoolContext, run: RunPane, problem: string): void {
  if (context.capSaid.has(run.pane)) return;
  context.capSaid.add(run.pane);
  log(`${run.label}: ${problem}`);
}

/**
 * Raise every pane of the board's session in `ctx` to a run's OOM score. herdr gives a pane its own score, which is the board's, so a reviewer's, the liaison's or a person's pane would be killed after any run.
 * A pane that closed since it was listed is left. THROWS when herdr lists no panes.
 * @param context the pool whose board session's panes are raised
 */
export async function raisePanes(context: PoolContext): Promise<void> {
  const seams = context.deps.runScopes;
  if (seams === undefined) return;
  const listed = await context.herdrCall(["--session", context.settings.herdrSession, "pane", "list"], HERDR_CALL_MS);
  for (const pane of paneIdsOf(listed)) await raisePane(context, seams, pane);
}

/**
 * What was wrong with the scope of the run in the pane of `run`, in the pool `ctx`, over `seams`, in the words the log says, or null.
 * @param context the pool whose pane is capped
 */
async function capProblem(context: PoolContext, seams: ScopeSeams, run: RunPane): Promise<string | null> {
  try {
    const problem = await scopeShell(seams, { unit: run.unit, at: context.now(), shellPid: await shellOf(context, run.pane) });
    return problem === null ? null : levelLine(problem, "error");
  } catch (error) {
    return notMadeLine(error);
  }
}

/**
 * What the log says when no scope was made because of `err`. A pane that closed first leaves nothing to put in a scope, so that is info, without herdr's own words (HEY-364). PURE.
 * @param error what was thrown when no scope was made
 */
function notMadeLine(error: unknown): string {
  return isPaneGone(error)
    ? levelLine("run scope not made (its pane closed first); there is nothing to put in a scope", "info")
    : levelLine(`run scope not made (${messageOf(error)}); the run is not in a scope`, "error");
}

/**
 * Whether `err` is herdr saying it has no such pane. PURE.
 * @param error what was thrown
 */
const isPaneGone = (error: unknown): boolean => `${(error as StderrCarrier | null)?.stderr ?? ""}${messageOf(error)}`.includes("pane_not_found");

/**
 * The pid of the shell of `pane`, as the herdr of `ctx` names it. THROWS when it names none.
 * @param context the pool whose herdr names the shell
 */
export async function shellOf(context: PoolContext, pane: string): Promise<number> {
  const info = await context.herdrCall(["--session", context.settings.herdrSession, "pane", "process-info", "--pane", pane], HERDR_CALL_MS);
  const shellPid = shellPidOf(info);
  if (shellPid === null) throw new Error("herdr names no shell for the pane");
  return shellPid;
}

/**
 * Raise the shell tree of a pane to a run's OOM score; a pane whose shell is unknown is left.
 * @param context the pool whose herdr names the shell
 * @param seams the run scope seams, which raise the tree
 * @param pane the pane whose shell tree is raised
 */
async function raisePane(context: PoolContext, seams: ScopeSeams, pane: string): Promise<void> {
  const shellPid = await shellOrNull(context, pane);
  if (shellPid !== null) await raiseTree(seams, shellPid);
}

/**
 * The pid of the shell of a pane, or null when herdr names none.
 * @param context the pool whose herdr names the shell
 * @param pane the pane whose shell is named
 */
async function shellOrNull(context: PoolContext, pane: string): Promise<number | null> {
  try {
    return await shellOf(context, pane);
  } catch {
    return null;
  }
}
