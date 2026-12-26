/** What a refused prompt says of the text: herdr is only waiting for the agent and typed nothing, or the prompt failed. */
export type PromptRefusal = "waiting" | "failed";

/** What the error of a refused herdr call may carry of what herdr said. */
export type ThrownRefusal = { stderr?: unknown; stdout?: unknown; message?: unknown };
