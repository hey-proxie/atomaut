// @ts-check
/**
 * Put the run in one of the pool's panes in its scope, and raise the other panes' OOM scores (HEY-141): herdr names each pane's shell, and `scope.ts` moves or raises it. This never throws: a run that cannot
 * be put in a scope runs, and the pool's log says so once (a reviewer's start says it for itself too), as it does of a run whose bare commands cannot be held to their limit. Only a review's scope has a memory cap
 * (HEY-610); no other has one (HEY-143), though where its bare commands are does (HEY-612, HEY-676), and the names that say "cap" are older.
 */
import { levelLine } from "../../lib/text/level-line.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { defaultHerdrCall, HERDR_CALL_MS } from "../pool/pool-herdr.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { ScopePane } from "../reviewer-gate/reviewer-start-async.types.ts";
import { shellPidIn } from "../run-environment/pane-process.ts";
import type { CapHost, KeyedPane, Problem, RunPane, ScoperParts, StderrCarrier } from "./cap-pane.types.ts";
import { paneIdsOf } from "./herdr-answers.ts";
import { liveScopeSeams } from "./live.ts";
import { PROCESS_ENDED_FIRST, raiseTree, runUnitName, scopeShell } from "./scope.ts";
import type { ScopeSeams } from "./scope.types.ts";

/** The scopings under way, by herdr session and pane: one for the process, so the pool's sweep and a reviewer's start do not each make a scope for one pane. */
const underWayByPane = new Map<string, Promise<void>>();

/**
 * What a reviewer's board puts a pane in its scope with, before its agent starts (HEY-553): the unit is the one the sweep names for the seat `label`, so the sweep finds the scope made. It never throws.
 * @param parts the herdr session, and what a test gives for how herdr is called, the scope seams and the clock: the machine's otherwise
 * @param parts.herdrSession the session the reviewer's pane is in
 * @param parts.herdrCall how herdr is asked for the pane's shell
 * @param parts.runScopes the run scope seams
 * @param parts.now the clock the scope's name is stamped with
 */
export function paneScoper({ herdrSession, herdrCall = defaultHerdrCall, runScopes = liveScopeSeams(), now = Date.now }: ScoperParts): ScopePane {
  const host = { herdrCall, now, settings: { herdrSession }, deps: { runScopes } };
  return (label, pane) => capPane({ ...host, capSaid: new Set() }, { label, unit: runUnitName(label), pane });
}

/**
 * Put the run in the pane `run` of the herdr `context` names in its scope. A `context` given no `runScopes` makes none. A pane is taken by one caller at a time, and a second one waits for it: a start and the sweep
 * would otherwise both find the shell in herdr's cgroup and each make a scope.
 * @param context the pool, or the reviewer's board, whose pane is capped
 */
export async function capPane(context: CapHost, run: RunPane): Promise<void> {
  const seams = context.deps.runScopes;
  if (seams === undefined) return;
  const key = `${context.settings.herdrSession} ${run.pane}`;
  const underWay = underWayByPane.get(key);
  if (underWay !== undefined) return underWay;
  const capping = capAndClearing(context, seams, { run, key });
  underWayByPane.set(key, capping);
  return capping;
}

async function capAndClearing(context: CapHost, seams: ScopeSeams, { run, key }: KeyedPane): Promise<void> {
  try {
    await capAndSay(context, seams, run);
  } finally {
    underWayByPane.delete(key);
  }
}

/**
 * Put the run in the pane `run` of the herdr `context` names in its scope over `seams`, and say what was wrong.
 * @param context the pool, or the reviewer's board, whose pane is capped
 */
async function capAndSay(context: CapHost, seams: ScopeSeams, run: RunPane): Promise<void> {
  const problem = await capProblem(context, seams, run);
  if (problem !== null) sayOnce(context, run, problem);
}

/**
 * Say `problem` for the pane of `run`, once for each `level` among those `context` has said: `words` is what was wrong, said. The pool tries the pane again every minute, and an info line must not silence a later error.
 * @param context what keeps the said problems
 */
function sayOnce(context: CapHost, run: RunPane, { words, level }: Problem): void {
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
 * What was wrong with the scope of the run in the pane of `run`, in the herdr `context` names, over `seams`, in the words the log says and at their level, or null.
 * @param context what names the herdr and the clock
 */
async function capProblem(context: CapHost, seams: ScopeSeams, run: RunPane): Promise<Problem | null> {
  try {
    const words = await scopeShell(seams, { unit: run.unit, at: context.now(), shellPid: await shellOf(context, run.pane, seams.read), session: context.settings.herdrSession });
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
 * The pid of the shell of `pane`, as the herdr `context` names it, asked once while that shell lives (`pane-process.ts`). THROWS when it names none.
 * @param context what names the herdr that names the shell
 * @param pane the pane whose shell is named
 * @param read reads the `stat` that says a kept shell still lives
 */
export async function shellOf(context: CapHost, pane: string, read: ScopeSeams["read"]): Promise<number> {
  const shellPid = await shellPidIn({ herdrCall: context.herdrCall, herdrSession: context.settings.herdrSession, pane, read });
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
  const shellPid = await shellOrNull(context, pane, seams);
  if (shellPid !== null) await raiseTree(seams, shellPid);
}

/**
 * The pid of the shell of a pane, or null when herdr names none.
 * @param context the pool whose herdr names the shell
 * @param pane the pane whose shell is named
 * @param seams what the machine is read through
 */
async function shellOrNull(context: PoolContext, pane: string, seams: ScopeSeams): Promise<number | null> {
  try {
    return await shellOf(context, pane, seams.read);
  } catch {
    return null;
  }
}
