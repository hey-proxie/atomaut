// @ts-check
/**
 * Put the run in one of the pool's panes in its scope, and raise the other panes' OOM scores (HEY-141): herdr names each pane's shell, and `scope.ts` moves or raises it. This never throws: a run that cannot
 * be put in a scope runs, and the log says so once. No scope has a memory cap (HEY-143); the names that say "cap" are older.
 */
import { levelLine } from "../../lib/text/level-line.ts";
import { HERDR_CALL_MS } from "../pool/pool-herdr.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { paneIdsOf, PROCESS_ENDED_FIRST, raiseTree, scopeShell, shellPidOf } from "./scope.ts";
import type { ScopeSeams } from "./scope.types.ts";
import type { Problem, RunPane, StderrCarrier } from "./cap-pane.types.ts";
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
 * Say `problem` for the pane of `run`, once for each `level` while the instance of `ctx` runs: `words` is what was wrong, said. The pane is tried again every minute, and an info line must not silence a later error.
 * @param context the pool whose said problems are kept
 */
function sayOnce(context: PoolContext, run: RunPane, { words, level }: Problem): void {
  const said = `${run.pane} ${level}`;
  if (context.capSaid.has(said)) return;
  context.capSaid.add(said);
  log(`${run.label}: ${levelLine(words, level)}`);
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
 * What was wrong with the scope of the run in the pane of `run`, in the pool `ctx`, over `seams`, in the words the log says and at their level, or null.
 * @param context the pool whose pane is capped
 */
async function capProblem(context: PoolContext, seams: ScopeSeams, run: RunPane): Promise<Problem | null> {
  try {
    const words = await scopeShell(seams, { unit: run.unit, at: context.now(), shellPid: await shellOf(context, run.pane) });
    return words === null ? null : { words, level: words === PROCESS_ENDED_FIRST ? "info" : "error" };
  } catch (error) {
    return notMade(error);
  }
}

/**
 * What the log says when no scope was made because of `err`. A pane that closed first leaves nothing to put in a scope, so that is info, without herdr's own words (HEY-364). PURE.
 * @param error what was thrown when no scope was made
 */
function notMade(error: unknown): Problem {
  return isPaneGone(error)
    ? { words: "run scope not made (its pane closed first); there is nothing to put in a scope", level: "info" }
    : { words: `run scope not made (${messageOf(error)}); the run is not in a scope`, level: "error" };
}

/**
 * Whether `err` is herdr saying it has no such pane. PURE.
 * @param error what was thrown
 */
export const isPaneGone = (error: unknown): boolean => `${(error as StderrCarrier | null)?.stderr ?? ""}${messageOf(error)}`.includes("pane_not_found");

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
