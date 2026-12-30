/** How an agent is started by name: herdr's rule for a name, the one function that makes one, and the `agent start` arguments. */
import { derivedName, HERDR_AGENT_RULE } from "../derived-name.ts";
import type { AgentStartOptions } from "./agent-start.types.ts";
import { ORG_SESSION } from "./org-session.ts";

/** herdr 0.9.3's rule for an agent's name: a lowercase letter, then up to 31 lowercase letters, digits, `-` or `_`. */
export const HERDR_AGENT_NAME = /^[a-z][a-z0-9_-]{0,31}$/;

/**
 * THE ONE `agent start` the tick has: an agent of `kind` named `name` in an existing pane, everything after herdr's `--` reaching the agent.
 * A persistent seat's start ({@link startSeat}) and a spawned engineer's ({@link spawnInvocation}) both go through it, so there is one spelling to
 * keep right. It lives here, beside the listing, so a caller outside the tick (ticket mode) starts an agent with the same spelling, in its own `session`.
 *
 * @param name the agent's label, which is named through {@link herdrAgentName}
 * @param kind the agent's kind
 * @param options the existing pane to start it in, what reaches the agent, and the session it is started in
 * @param options.pane the existing pane to start it in
 * @param options.agentTail what reaches the agent, after herdr's `--`
 * @param options.session the herdr session, the org's by default
 */
export function agentStartArguments(name: string, kind: string, options: AgentStartOptions): string[] {
  const { pane, agentTail, session = ORG_SESSION } = options;
  return ["--session", session, "agent", "start", herdrAgentName(name), "--kind", kind, "--pane", pane, "--", ...agentTail];
}

/**
 * THE ONE FUNCTION THAT MAKES A HERDR AGENT NAME (A11-241). A workspace's LABEL is not limited by herdr and stays the full, human name (`reviewer-announcement-emulator-11`); an agent's NAME is limited to
 * {@link HERDR_AGENT_NAME}, and every `herdr agent <verb> <name>` call addresses the agent by it, so every one of them passes the label through here. PURE and deterministic.
 *
 * A name herdr already accepts comes back unchanged, so no running agent changes name. Anything else is lowercased and its other characters made `-` (and prefixed `x-` if it does not start with a letter). If that is
 * still over 32 characters it becomes `<head><tail>-<hash>`: the head of the name (so the `reviewer-` / `worker-` / `t-` prefix a reader sorts by survives), a trailing `-<number>` when it is short enough to keep,
 * and 8 hex characters (32 bits) of SHA-256 of the ORIGINAL name, so two long names that share a prefix and a number still get two agents. The cleaning is `derivedName`'s (A11-259), shared with the reviewer key.
 *
 * @param full the label to name
 */
export function herdrAgentName(full: string): string {
  return derivedName(full, HERDR_AGENT_RULE);
}
