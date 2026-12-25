/**
 * The environment a restored pane lost (A11-279): what the run's Claude process lacks of what the board set at start, read from the pane.
 */
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import { log } from "../pool/pool-state.ts";
import { lostKeys, runEnvironmentOf } from "../run-environment/run-environment.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { agentTargetAsync } from "./agent-pane.ts";

/**
 * A run that is working after a restart and lacks its environment is noted, and started again when its agent first sits at a prompt (`watchIdle`): a working agent is not interrupted.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param place The run's place.
 */
export async function noteLostEnvironment(context: PoolContext, entry: Entry, place: RunPlace): Promise<void> {
  const lost = await lostEnvironment(context, entry, place);
  if (lost.length === 0) return;
  context.envLost.set(place.name, lost);
  log(`${entry.batch ?? entry.ticket.key} is working but its pane lost ${lost.join(", ")}; it is started again with them when its agent first sits at a prompt`);
}

/**
 * The keys of the run's environment that its pane's Claude process lacks or holds with another value, read now. None when the process holds them all, and none when the read fails (no Claude process herdr names, `/proc`
 * refuses it, no pane): a working agent is never started again on a failed read, and the log says it was not checked.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param place The run's place.
 */
export async function lostEnvironment(context: PoolContext, entry: Entry, place: RunPlace): Promise<readonly string[]> {
  const held = await readPaneEnvironment(context, place);
  if (held === null) log(`${entry.batch ?? entry.ticket.key}: the environment of its Claude process could not be read, so it was not checked`);
  return held === null ? [] : lostKeys(runEnvironmentOf(context, entry), held);
}

/** The environment of the Claude process in the pane of the run at `place`, asked through `context`, or null when it cannot be read. */
export async function readPaneEnvironment(context: PoolContext, place: RunPlace) {
  try {
    return await context.paneEnv(await agentTargetAsync(context, place));
  } catch {
    return null;
  }
}
