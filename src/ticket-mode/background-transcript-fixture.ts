/** @file A worker's background work as a test writes it: the transcript lines Claude Code writes for a shell and an agent, and the pane that counts a shell or nothing (HEY-126). */
const SHELL = "b5005kl0z";
const AGENT = "a73566d90b192c058";

/** The status line of a lone background agent, read on Claude Code 2.1.347 on 2026-12-15: no count at all. */
export const LONE_AGENT_PANE = "❯\n────\n  ⏵⏵ bypass permissions on (shift+tab to cycle) · esc to interrupt · ↓ to manage";
export const ONE_SHELL_PANE = "❯\n────\n  ⏵⏵ bypass permissions on · 1 shell";

/** A transcript line for an assistant's call `id` of the tool `name` with `input`, as Claude Code writes it. */
const call = (id: string, name: string, input: Record<string, unknown>) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
/** A transcript line for the tool result of call `id`, whose text is `text`. */
const result = (id: string, text: string) => JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: text }] } });
/** The notification that background task `id` completed, as a user message carries it. */
const completed = (id: string) => JSON.stringify({ type: "user", message: { role: "user", content: `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n</task-notification>` } });

/** A background shell the worker started. */
export const shellStarted: readonly string[] = [
  call("t1", "Bash", { command: "sleep 600", run_in_background: true }),
  result("t1", `Command running in background with ID: ${SHELL}. Output is being written to: /tmp/tasks/${SHELL}.output. You will be notified when it completes.`),
];
export const shellEnded: readonly string[] = [...shellStarted, completed(SHELL)];
/** A background agent the worker started. */
export const agentStarted: readonly string[] = [
  call("a1", "Agent", { description: "Review the diff", subagent_type: "general-purpose", prompt: "Find every behaviour the diff changes." }),
  result("a1", `Async agent launched successfully. (This tool result is internal metadata.)\nagentId: ${AGENT} (internal ID - do not mention to user.)\nThe agent is working in the background.`),
];
export const agentEnded: readonly string[] = [...agentStarted, completed(AGENT)];
