// @ts-check

/** The name `atomaut mcp` is registered under in the README's `claude mcp add` line: every tool of a server so named is refused to a run as well. */
export const MCP_SERVER_NAME = "atomaut";

/**
 * Every tool the server offers, read tools first.
 * The hook, a process started for every tool call, reads this list instead of importing the server's code, and the server offers a tool only under a name listed here.
 * A generic name such as `stop` is refused only under `agent-org`, so another server's tool of that name stays the connector allow-list's to decide.
 */
export const MCP_TOOL_NAMES = [
  "check_in", "board_status", "needs_attention", "ticket", "search_tickets", "run_log", "board_log", "errors", "monitoring", "retro", "budget", "pane", "config", "doctor",
  "answer_session_ask", "queue", "retry", "respond", "approve", "stop", "remove", "dismiss", "close", "pause", "unpause", "add_decision", "start_anyway", "restart_board", "set_max",
  "file_ticket", "comment", "set_state", "link", "unlink", "write_tickets", "check_now", "record_check", "check_here",
  "pr", "review", "close_pr", "arm", "disarm", "hold_pr", "release_pr", "repo_file", "pair_code", "follow_pr",
  "pane_input", "move_ticket", "rerun_checks", "ask_rebase", "release_repo",
  "filings", "filing_release", "filing_dismiss", "filing_merge", "filing_reopen",
] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

/**
 * The tools refused under any server name: those no other server is likely to offer under these names. `close`, `review` (HEY-5) and `filings` (HEY-160) are generic names, so they are refused under `atomaut` only, as `stop` and `remove` are.
 * They are refused to every run under any server name, whatever `tickets.connectors` allows.
 */
export const OWN_TOOL_NAMES: readonly McpToolName[] = ["board_status", "needs_attention", "check_in", "answer_session_ask", "file_ticket", "write_tickets", "close_pr", "pair_code", "board_log", "restart_board", "set_max", "repo_file", "pane_input", "move_ticket", "release_repo", "follow_pr", "filing_release", "filing_dismiss", "filing_merge", "filing_reopen", "start_anyway", "check_now", "record_check", "check_here", "hold_pr", "release_pr"];

/** Whether `toolName`, as Claude Code names a connector's tool (`mcp__<server>__<tool>`), is this server's: any tool of a server named `atomaut`, or one of {@link OWN_TOOL_NAMES} under any server. PURE. */
export function isBoardMcpTool(toolName: string): boolean {
  const named = /^mcp__(.+?)__(.+)$/.exec(toolName);
  if (named === null) return false;
  const [, server, tool] = named;
  return server === MCP_SERVER_NAME || (OWN_TOOL_NAMES as readonly string[]).includes(tool);
}
