import { thrownFields } from "../lib/thrown.ts";
import type { AsyncHerdrRun, HerdrRun, LineSink, ListedAgent, PanelessMarking, PanelessMarkingAsync } from "./paneless-marking.types.ts";
/**
 * The listed agents whose pane herdr no longer has, which are ended rather than live, and the one line that says which labels were treated so.
 * Only a pane read that answers `pane_not_found` marks an agent; any other failure leaves it unmarked.
 */

/** The labels last said through each sink. `readAgents` runs many times in one tick, so the line is said once per change in the set, not per read. */
const panelessSaid = new WeakMap<LineSink, string>();

/**
 * THE ONE LINE SAYING WHAT WAS TREATED AS ENDED. `say` gets `treated N listed agents with no pane as ended: <labels>` when the set of paneless
 * labels differs from the set last said through that sink, and nothing when it is the same. An empty set clears the memory, so a set that comes back is said again,
 * and nothing is kept between runs. Labels are sorted, so the same set in another listing order is the same set.
 *
 * @param paneless the listed agents whose pane herdr no longer has
 * @param say takes the one line
 */
export function sayPaneless(paneless: ListedAgent[], say: LineSink): void {
  if (paneless.length === 0) { panelessSaid.delete(say); return; }
  const labels = paneless.map((a) => a.label).toSorted((x, y) => Number(x > y) - Number(x < y)).join(", ");
  if (panelessSaid.get(say) === labels) return;
  panelessSaid.set(say, labels);
  say(`treated ${paneless.length} listed agents with no pane as ended: ${labels}`);
}

/**
 * A LISTED AGENT WHOSE PANE HERDR NO LONGER HAS IS ENDED, NOT LIVE. Its workspace stays in `workspace list` with status `unknown`, so
 * the status alone cannot tell it from a seat still starting; what can is its pane. `herdr pane read <pane>` answers `pane_not_found` for a pane that is
 * gone, where `pane list` still shows it.
 *
 * ONLY `pane_not_found` MARKS. Every other failure -- herdr not answering, a timeout, an answer that is not JSON -- is UNKNOWN, which is never read as ended:
 * a pane that cannot be read now may be one the org still needs. Only an `unknown` status is looked at, so a working or idle seat costs no call.
 *
 * @param marking the listed agents, the panes, the herdr call and the session
 * @param marking.agents the listed agents, marked in place
 * @param marking.panes each listed agent's root pane, by label
 * @param marking.run the herdr call
 * @param marking.session the herdr session the agents are listed in
 */
export function markPaneless({ agents, panes, run, session }: PanelessMarking): void {
  for (const agent of agents) {
    const pane = panes.get(agent.label);
    if (pane !== undefined && agent.status === "unknown" && isPaneNotFound(run, pane, session)) agent.paneless = true;
  }
}

/**
 * {@link markPaneless} over an async runner: the same agents, the same rule, one read at a time.
 *
 * @param marking the listed agents, the panes, the herdr call and the session
 * @param marking.agents the listed agents, marked in place
 * @param marking.panes each listed agent's root pane, by label
 * @param marking.run the herdr call
 * @param marking.session the herdr session the agents are listed in
 */
export async function markPanelessAsync({ agents, panes, run, session }: PanelessMarkingAsync): Promise<void> {
  for (const agent of agents) {
    const pane = panes.get(agent.label);
    if (pane !== undefined && agent.status === "unknown" && await isPaneNotFoundAsync(run, pane, session)) agent.paneless = true;
  }
}

/**
 * The arguments of the one pane read that tells a pane is gone.
 *
 * @param pane the pane to read
 * @param session the herdr session the pane is in
 */
const paneReadArguments = (pane: string, session: string) => ["--session", session, "pane", "read", pane, "--source", "visible"];

/**
 * Whether `herdr pane read` says the pane does not exist. Anything else (readable, or herdr failing for another reason) is `false`.
 *
 * @param run the herdr call
 * @param pane the pane to read
 * @param session the herdr session the pane is in
 */
function isPaneNotFound(run: HerdrRun, pane: string, session: string): boolean {
  try {
    run(paneReadArguments(pane, session));
    return false;
  } catch (error) {
    return doesRefusePane(error);
  }
}

/**
 * {@link isPaneNotFound} over an async runner.
 *
 * @param run the herdr call
 * @param pane the pane to read
 * @param session the herdr session the pane is in
 */
async function isPaneNotFoundAsync(run: AsyncHerdrRun, pane: string, session: string): Promise<boolean> {
  try {
    await run(paneReadArguments(pane, session));
    return false;
  } catch (error) {
    return doesRefusePane(error);
  }
}

/**
 * Whether a failed `pane read` named `pane_not_found` in its stderr, stdout or message.
 *
 * @param error the thrown failure
 */
const doesRefusePane = (error: unknown): boolean => `${thrownFields(error).stderr ?? ""}${thrownFields(error).stdout ?? ""}${thrownFields(error).message ?? ""}`.includes("pane_not_found");

