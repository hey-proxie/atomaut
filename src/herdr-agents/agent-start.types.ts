import type { SessionOption } from "../agents/herdr-agents.types.ts";

/** The options of {@link agentStartArguments}: the pane it starts in, what reaches the agent, and the session. */
export type AgentStartOptions = SessionOption & { pane: string; agentTail: string[]; };
