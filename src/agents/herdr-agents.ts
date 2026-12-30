// @ts-check
/**
 * What herdr lists: every workspace and its status, each agent's session id, and which persistent seats are absent.
 * It stays out of ./lib/, whose listing agent-org-outward-edges.test.ts pins exactly.
 */
import { defaultRun, defaultRunAsync } from "../herdr-agents/herdr-runner.ts";
import { ORG_SESSION } from "../herdr-agents/org-session.ts";
import { markPaneless, markPanelessAsync, sayPaneless } from "../herdr-agents/paneless-marking.ts";
import type { ListedAgent } from "../herdr-agents/paneless-marking.types.ts";
import { sayOnStderr } from "../herdr-agents/stderr-line.ts";
import type { AgentsAndPanes, HerdrRun, HerdrRunAsync, LabelAndStatus, ReadAgentsAsyncOptions, ReadAgentSessionsOptions, ReadAgentsOptions } from "./herdr-agents.types.ts";
export { firstLine, herdrReason, herdrRefusal, herdrStartRefusal, herdrStartRefusalReason, REFUSAL_EXCERPT } from "../herdr-agents/herdr-refusals.ts";
export { herdrAnswer, herdrRun, herdrRunAsync, herdrRunQuietlyAsync, programFailure } from "../herdr-agents/herdr-runner.ts";
export type { ListedAgent } from "../herdr-agents/paneless-marking.types.ts";

/**
 * Every workspace herdr knows, as `{ label, status }`, or `null` when herdr could not be asked.
 *
 * `null` and `[]` are different answers and must stay different: `[]` is "herdr answered, and the org has no workspaces", which is a real and reportable state;
 * `null` is "herdr did not answer", which must never read as an empty org. That would report every order as undeliverable and, worse, read as quiet.
 *
 * A closed workspace's label is absent from herdr's list, not listed with a closed status.
 *
 * An entry whose pane herdr no longer has is still LISTED, in status `unknown`, and marked `paneless: true` (see {@link markPaneless}). Presence decides "a seat exists",
 * so dropping it here would read a live seat as absent and start a second one.
 *
 * @param options the session to list, and where the paneless line goes
 * @param options.run the herdr call, the real one unless a test hands it another
 * @param options.session the herdr session to list
 * @param options.say takes the one line {@link sayPaneless} writes; the default is stderr
 * @returns the listed workspaces, or null when herdr did not answer
 */
export function readAgents({ run = defaultRun, session = ORG_SESSION, say = sayOnStderr }: ReadAgentsOptions = {}): ListedAgent[] | null {
  const raw = listingAnswer(run, session);
  const listing = raw === null ? null : parseListing(raw);
  if (listing === null) return null;
  const { agents, panes } = listing;
  if (agents.some((a) => a.status === "unknown")) markPaneless({ agents, panes, run, session });
  sayPaneless(agents.filter((a) => a.paneless === true), say);
  return agents;
}

/**
 * {@link readAgents} without holding the loop: the same answers (`null` and `[]` kept distinct, `paneless` marked, the paneless line said once per change), over an async runner.
 * The parsing and the marking rule are the synchronous form's own; only the awaited calls are written twice. The pane reads go one after another, as they do there.
 *
 * @param options the session to list, and where the paneless line goes
 * @param options.run the herdr call, the real one unless a test hands it another
 * @param options.session the herdr session to list
 * @param options.say takes the one line {@link sayPaneless} writes; the default is stderr
 * @returns the listed workspaces, or null when herdr did not answer
 */
export async function readAgentsAsync({ run = defaultRunAsync, session = ORG_SESSION, say = sayOnStderr }: ReadAgentsAsyncOptions = {}): Promise<ListedAgent[] | null> {
  const raw = await listingAnswerAsync(run, session);
  const listing = raw === null ? null : parseListing(raw);
  if (listing === null) return null;
  const { agents, panes } = listing;
  if (agents.some((a) => a.status === "unknown")) await markPanelessAsync({ agents, panes, run, session });
  sayPaneless(agents.filter((a) => a.paneless === true), say);
  return agents;
}

/**
 * The arguments of the one listing call.
 *
 * @param session the herdr session to list
 */
const listArguments = (session: string) => ["--session", session, "workspace", "list"];

/**
 * What herdr answered to the listing call, or `null` when the call failed.
 *
 * @param run the herdr call
 * @param session the herdr session to list
 */
function listingAnswer(run: HerdrRun, session: string): string | null {
  try {
    return run(listArguments(session));
  } catch {
    return null;
  }
}

/**
 * {@link listingAnswer} over an async runner.
 *
 * @param run the herdr call, over an async runner
 * @param session the herdr session to list
 */
async function listingAnswerAsync(run: HerdrRunAsync, session: string): Promise<string | null> {
  try {
    return await run(listArguments(session));
  } catch {
    return null;
  }
}

/**
 * Herdr's `workspace list` answer as the agents it lists and each one's root pane, or `null` when it is not a listing. PURE.
 *
 * @param raw herdr's answer, as text
 */
function parseListing(raw: string): AgentsAndPanes | null {
  try {
    return listingOfWorkspaces(JSON.parse(raw)?.result?.workspaces);
  } catch {
    return null;
  }
}

/**
 * The agents and the root panes of herdr's listed workspaces, or `null` when the workspaces are not a list. PURE.
 *
 * @param workspaces the `result.workspaces` of herdr's answer
 */
function listingOfWorkspaces(workspaces: unknown): AgentsAndPanes | null {
  if (!Array.isArray(workspaces)) return null;
  const agents = workspaces.map((w) => ({ label: String(w.label ?? ""), status: String(w.agent_status ?? "unknown"), ...(typeof w?.workspace_id === "string" && { workspace: w.workspace_id }) }));
  const panes = new Map(workspaces.flatMap((w): [string, string][] => (typeof w?.workspace_id === "string" ? [[String(w.label ?? ""), rootPaneOf(w.workspace_id)]] : [])));
  return { agents, panes };
}

/**
 * A workspace's root pane, by herdr's own naming: every agent's pane is `<workspace>:p1`, and `openPaneAsync` takes the root pane from `workspace create`.
 * A pane named this way that herdr does not have is then `pane_not_found` and marks nothing else, so a convention that ever failed would leave an agent unmarked, never ended.
 *
 * @param workspace the workspace's id
 */
export function rootPaneOf(workspace: string): string {
  return `${workspace}:p1`;
}

/**
 * Each listed agent's CLAUDE SESSION ID by name (`herdr agent list`: `name`, and `agent_session.value`, which is a new id after a restart), or `null`
 * when herdr could not be asked. A name that carries no id is absent from the map: an unknown id is never read as a changed one.
 *
 * @param options the session to list
 * @param options.run the herdr call
 * @param options.session the herdr session to list
 * @returns each agent's session id, by name, or null when herdr did not answer
 */
export function readAgentSessions({ run = defaultRun, session = ORG_SESSION }: ReadAgentSessionsOptions = {}): Map<string, string> | null {
  try {
    return sessionsOfAgents(JSON.parse(run(["--session", session, "agent", "list"]))?.result?.agents);
  } catch {
    return null;
  }
}

/**
 * The session id of each named agent in herdr's listing, or `null` when the agents are not a list.
 *
 * @param agents the `result.agents` of herdr's answer
 */
function sessionsOfAgents(agents: unknown): Map<string, string> | null {
  if (!Array.isArray(agents)) return null;
  return new Map(agents.filter((a) => a?.name && a?.agent_session?.value).map((a) => [String(a.name), String(a.agent_session.value)]));
}

/**
 * THE PERSISTENT SEATS THAT ARE NOT RUNNING: those no workspace in herdr's listing carries the label of. PRESENT MEANS LISTED, IN
 * ANY STATUS (`working`, `blocked`, `unknown`, `idle`), because a second start would be two seats with one name, and a status says
 * what a seat is doing and not whether it exists. A role that is not persistent is never named: it is started for a cause, not for a roster line.
 *
 * `agents` must be a COMPLETE listing: a caller holding `null` or a partial list has no right to call this
 * (a partial list reads every seat as absent).
 *
 * @param seats the persistent roster names
 * @param agents `readAgents`'s answer: the labels decide, the status is carried and ignored
 * @returns the seats that are not listed
 */
export function absentSeats(seats: readonly string[], agents: readonly LabelAndStatus[]): string[] {
  const listed = new Set(agents.map((a) => a.label));
  return seats.filter((seat) => !listed.has(seat));
}
