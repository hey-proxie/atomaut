/**
 * The pane part of a crash recovery: which pane is resumed, closed or skipped, and the shell command that resumes it. Reads no state of its own.
 */

import type { ResumeAction } from "../crash-recover.types.ts";
import type { HerdrAgent, LaunchProfile, PaneAction, PlanPaneActionsRequest } from "./pane-plan.types.ts";

const SHA_PATTERN = /^[0-9a-f-]{36}$/;
const SEATS = new Set(["ceo", "product-manager", "orchestrator", "liaison"]);

/**
 * The shell command typed into the pane: `claude --resume <id>` plus the org's own launch flags for the role. A pane started again after a crash
 * does not hold the variables the spawn gave the first one, so `ATOMAUT_HOST` goes in front as a shell assignment (#1484); without a `hostPath`
 * the command keeps its old form.
 * @param action the resume action of the pane
 * @param flags the launch flags for the role
 * @param hostPath the host declaration's path, when it is known
 */
export function resumeCommand(action: ResumeAction, flags: string[], hostPath?: string): string {
  const environment = hostPath === undefined ? [] : [`ATOMAUT_HOST=${shellWord(hostPath)}`];
  return [...environment, "claude", "--resume", action.sessionId, ...flags].join(" ");
}

/**
 * A word the shell reads as itself: bare when it has no metacharacters, single-quoted otherwise, so a path with a space still reaches the variable whole.
 * @param text the word to quote
 */
function shellWord(text: string): string {
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", String.raw`'\''`)}'`;
}

/**
 * What to do with every pane whose agent is gone. A seat is resumed with its roster entry (`sessions.json`), a worker with the model and effort of its
 * last traced turn, and a reviewer pane is CLOSED, not resumed: the gate respawns `reviewer-<n>` for a PR that still needs one, and a resumed reviewer
 * would hold a verdict slot for a head that may have moved. Anything else, or a pane with no session id, is skipped BY NAME rather than guessed at.
 * @param request the rows of `herdr agent list`, with the seats and traced launch profiles the plan reads
 * @param request.agents the rows of `herdr agent list`
 * @param request.seatProfiles the launch profile of each seat, by name
 * @param request.traced the launch profile of each worker's last traced turn, by session id
 */
export function planPaneActions({ agents, seatProfiles, traced }: PlanPaneActionsRequest): PaneAction[] {
  return agents.filter((a) => !a.agent).map((agent): PaneAction => paneActionOf(agent, seatProfiles, traced));
}

function paneActionOf(agent: HerdrAgent, seatProfiles: ReadonlyMap<string, LaunchProfile>, traced: ReadonlyMap<string, LaunchProfile>): PaneAction {
  if (agent.name.startsWith("reviewer-")) return { kind: "close", name: agent.name, paneId: agent.pane_id };
  const session = agent.agent_session;
  if (session?.agent !== "claude" || !SHA_PATTERN.test(session.value ?? "")) {
    return { kind: "skip", name: agent.name, why: `no resumable claude session (${session?.agent ?? "none"} ${session?.value ?? ""})`.trim() };
  }
  const sessionId = session.value as string;
  if (SEATS.has(agent.name)) return { kind: "resume", name: agent.name, paneId: agent.pane_id, sessionId, role: "seat", profile: seatProfiles.get(agent.name) ?? {} };
  if (agent.name.startsWith("worker-")) return { kind: "resume", name: agent.name, paneId: agent.pane_id, sessionId, role: "worker", profile: traced.get(sessionId) ?? {} };
  return { kind: "skip", name: agent.name, why: "not a seat, a worker or a reviewer" };
}
