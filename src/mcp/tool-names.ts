// @ts-check
// module: the names of `atomaut mcp`'s tools (A11-467) -- DATA, with no import
//
// THE HOOK REFUSES THEM BY NAME. `ticket:hook` is a process started for every tool call of every run, so it must not import the server's code to
// know what to refuse. This file is the one list both read: the server offers a tool only under a name listed here (`server.test.ts` pins it), and the
// hook refuses every tool of a server registered as `atomaut`, and the tools only this server offers (`OWN_TOOL_NAMES`) under any server name, to every run,
// whatever `tickets.connectors` allows. A generic name (`stop`, `retry`, `ticket`, `search_tickets`) is refused only under `agent-org`: another server's tool of that
// name (a container's `stop`, a help desk's `search_tickets`) stays the connector allow-list's to decide.

/** The name `atomaut mcp` is registered under in the README's `claude mcp add` line: every tool of a server so named is refused to a run as well. */
export const MCP_SERVER_NAME = "atomaut";

/** Every tool the server offers, read tools first. */
export const MCP_TOOL_NAMES = [
  "board_status", "needs_attention", "ticket", "search_tickets", "run_log", "board_log", "errors", "budget", "pane", "config", "doctor",
  "answer_session_ask", "queue", "retry", "respond", "approve", "stop", "remove", "dismiss", "close", "pause", "unpause", "add_decision", "start_anyway", "restart_board",
  "file_ticket", "comment", "set_state", "link", "unlink", "write_tickets",
  "pr", "review", "close_pr", "arm", "repo_file", "pair_code",
  "pane_input", "move_ticket", "rerun_checks", "ask_rebase", "release_repo",
  "filings", "filing_release", "filing_dismiss", "filing_merge",
] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

/** The tools refused under any server name: those no other server is likely to offer under these names. `close`, `review` (HEY-5) and `filings` (HEY-160) are generic names, so they are refused under `atomaut` only, as `stop` and `remove` are. */
export const OWN_TOOL_NAMES: readonly McpToolName[] = ["board_status", "needs_attention", "answer_session_ask", "file_ticket", "write_tickets", "close_pr", "pair_code", "board_log", "restart_board", "repo_file", "pane_input", "move_ticket", "release_repo", "filing_release", "filing_dismiss", "filing_merge", "start_anyway"];

/** Whether `toolName`, as Claude Code names a connector's tool (`mcp__<server>__<tool>`), is this server's: any tool of a server named `atomaut`, or one of {@link OWN_TOOL_NAMES} under any server. PURE. */
export function isBoardMcpTool(toolName: string): boolean {
  const named = /^mcp__(.+?)__(.+)$/.exec(toolName);
  if (named === null) return false;
  const [, server, tool] = named;
  return server === MCP_SERVER_NAME || (OWN_TOOL_NAMES as readonly string[]).includes(tool);
}
