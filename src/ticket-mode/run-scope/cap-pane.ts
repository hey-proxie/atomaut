// @ts-check
/** Cap the run in one of the pool's panes (HEY-141): herdr names the pane's shell, and `scope.ts` moves it. Never throws: a run that cannot be capped runs, and the log says so. */
import { HERDR_CALL_MS } from "../pool-herdr.ts";
import { type PoolContext } from "../pool-context.ts";
import { log, messageOf } from "../pool-state.ts";
import { capShell, shellPidOf, type ScopeSeams } from "./scope.ts";

/** A run's pane: what the log calls the run, the unit its scope is named after, and the pane. */
export type CappedPane = Readonly<{ label: string; unit: string; pane: string }>;

/** Cap the run in the pane `capped` of the pool `ctx`. A pool given no `runScopes` caps nothing. */
export async function capPane(ctx: PoolContext, capped: CappedPane): Promise<void> {
  const seams = ctx.deps.runScopes;
  if (seams === undefined) return;
  const problem = await capProblem(ctx, seams, capped);
  if (problem !== null) log(`${capped.label}: ${problem}`);
}

/** What kept the run in the pane of `capped`, in the pool `ctx`, from being capped over `seams`, in the words the log says, or null. */
async function capProblem(ctx: PoolContext, seams: ScopeSeams, capped: CappedPane): Promise<string | null> {
  try {
    return await capShell(seams, { unit: capped.unit, at: ctx.now(), shellPid: await shellOf(ctx, capped.pane) });
  } catch (err) {
    return `memory scope not made (${messageOf(err)}); the run is not capped`;
  }
}

/** The pid of the shell of `pane`, as the herdr of `ctx` names it. THROWS when it names none. */
async function shellOf(ctx: PoolContext, pane: string): Promise<number> {
  const info = await ctx.herdrCall(["--session", ctx.settings.herdrSession, "pane", "process-info", "--pane", pane], HERDR_CALL_MS);
  const shellPid = shellPidOf(info);
  if (shellPid === null) throw new Error("herdr names no shell for the pane");
  return shellPid;
}
