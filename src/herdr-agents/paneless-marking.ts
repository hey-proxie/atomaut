/**
 * The listed agents whose pane herdr no longer has, which are ended rather than live, and the one line that says which labels were treated so.
 * Only a pane read that answers `pane_not_found` marks an agent; any other failure leaves it unmarked.
 */

/** The labels last said through each sink. `readAgents` runs many times in one tick, so the line is said once per change in the set, not per read. */
const panelessSaid = new WeakMap<(line: string) => void, string>();

/**
 * One listed agent as {@link readAgents} reports it. `workspace` is the id herdr gives the workspace, when it gives one: a run caught starting by a restart has none on record, and is found by its label.
 * `paneless` is set only when herdr has shown its pane gone.
 */
export type ListedAgent = { label: string; status: string; workspace?: string; paneless?: boolean; };

/**
 * THE ONE LINE SAYING WHAT WAS TREATED AS ENDED. `say` gets `treated N listed agents with no pane as ended: <labels>` when the set of paneless
 * labels differs from the set last said through that sink, and nothing when it is the same. An empty set clears the memory, so a set that comes back is said again,
 * and nothing is kept between runs. Labels are sorted, so the same set in another listing order is the same set.
 *
 * @param paneless the listed agents whose pane herdr no longer has
 * @param say takes the one line
 */
export function sayPaneless(paneless: ListedAgent[], say: (line: string) => void): void {
  if (paneless.length === 0) { panelessSaid.delete(say); return; }
  const labels = paneless.map((a) => a.label).sort().join(", ");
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
export function markPaneless({ agents, panes, run, session }: { agents: ListedAgent[]; panes: Map<string, string>; run: (args: string[]) => string; session: string }): void {
  for (const agent of agents) {
    const pane = panes.get(agent.label);
    if (agent.status === "unknown" && pane !== undefined && paneNotFound(run, pane, session)) agent.paneless = true;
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
export async function markPanelessAsync({ agents, panes, run, session }: { agents: ListedAgent[]; panes: Map<string, string>; run: (args: string[]) => Promise<string>; session: string }): Promise<void> {
  for (const agent of agents) {
    const pane = panes.get(agent.label);
    if (agent.status === "unknown" && pane !== undefined && await paneNotFoundAsync(run, pane, session)) agent.paneless = true;
  }
}

/**
 * The arguments of the one pane read that tells a pane is gone.
 *
 * @param pane the pane to read
 * @param session the herdr session the pane is in
 */
const paneReadArgs = (pane: string, session: string) => ["--session", session, "pane", "read", pane, "--source", "visible"];

/**
 * Whether `herdr pane read` says the pane does not exist. Anything else (readable, or herdr failing for another reason) is `false`.
 *
 * @param run the herdr call
 * @param pane the pane to read
 * @param session the herdr session the pane is in
 */
function paneNotFound(run: (args: string[]) => string, pane: string, session: string): boolean {
  try {
    run(paneReadArgs(pane, session));
    return false;
  } catch (err) {
    return refusesPane(err);
  }
}

/**
 * {@link paneNotFound} over an async runner.
 *
 * @param run the herdr call
 * @param pane the pane to read
 * @param session the herdr session the pane is in
 */
async function paneNotFoundAsync(run: (args: string[]) => Promise<string>, pane: string, session: string): Promise<boolean> {
  try {
    await run(paneReadArgs(pane, session));
    return false;
  } catch (err) {
    return refusesPane(err);
  }
}

/**
 * Whether a failed `pane read` named `pane_not_found` in its stderr, stdout or message.
 *
 * @param err the thrown failure
 */
const refusesPane = (err: unknown): boolean => `${(err as any)?.stderr ?? ""}${(err as any)?.stdout ?? ""}${(err as any)?.message ?? ""}`.includes("pane_not_found");

