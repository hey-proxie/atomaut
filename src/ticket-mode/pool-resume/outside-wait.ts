/**
 * A declared wait that neither a boot nor a herdr restart ends (HEY-357, HEY-398): a list of events the board reads for the worker (`waits`), never a `waitingOn` string, which the run's own shell held and the restart killed.
 */
import { deadlineOf } from "../wait-on/wait-note.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { readPaneEnvironment } from "./lost-environment.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { BootedRun } from "./outside-wait.types.ts";
import { lostKeys, runEnvironmentOf } from "../run-environment/run-environment.ts";

/** How long after a restart a pane's environment that cannot be read is asked for again before a run waiting outside the host is taken to have kept it: its Claude may still be starting. */
const UNREAD_ENVIRONMENT_MS = 5 * 60_000;

/**
 * What a boot or a herdr restart answers for the run of `run`: `waits` when it is on a wait outside the host, still inside its `until` of the clock of `context` and not yet woken, and its pane kept the environment; null when it is to be
 * prompted, one that lost its environment included, so it is started again with it and its wait kept, or its pull request would be refused later; `not-yet` while its environment cannot be read.
 */
export async function outsideWaitAnswer(context: PoolContext, run: BootedRun): Promise<"waits" | "not-yet" | null> {
  const { entry, place, owedAt } = run;
  if (!isOnOutsideWait(context, entry)) return null;
  const held = await readPaneEnvironment(context, place);
  if (held === null) return context.now() - (owedAt ?? context.now()) < UNREAD_ENVIRONMENT_MS ? "not-yet" : "waits";
  return lostKeys(runEnvironmentOf(context, entry), held).length === 0 ? "waits" : null;
}

function isOnOutsideWait(context: PoolContext, entry: Entry): boolean {
  const note = entry.working;
  return note?.waits !== undefined && note.woke === undefined && context.now() < deadlineOf(note);
}
