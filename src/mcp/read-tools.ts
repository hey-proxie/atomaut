// @ts-check
/**
 * `atomaut mcp`'s read tools (A11-467): board_status, needs_attention, ticket, search_tickets and run_log (board_log is `log-tools.ts`'s), a module of `read-tools/` each.
 *
 * CONCISE BY DEFAULT. Each answers a few lines of at most 2 KB (`cap.ts`), the lines an agent acts on; `detail: true` answers the full record the routes gave as JSON of at most 200 KB, trimmed to fit
 * by whole items with an `omitted` note that says how to read the rest (A11-474). `board_status`'s detail leaves the finished runs out unless `finished: true` asks for a page of them. A board that does not answer is an answer to
 * `board_status` ("not answering: <why>"), since whether the board is up is the question it is for; every other tool is refused with the reason.
 */
import type { Tool } from "./protocol.types.ts";
import { boardStatusTool } from "./read-tools/board-status-tool.ts";
import { needsAttentionTool } from "./read-tools/needs-attention-tool.ts";
import type { ReadDependencies } from "./read-tools/read-tool.types.ts";
import { runLogTool } from "./read-tools/run-log-tool.ts";
import { searchTicketsTool } from "./read-tools/search-tool.ts";
import { ticketTool } from "./read-tools/ticket-tool.ts";

/** The read tools, over `dependencies`. */
export function readTools(dependencies: ReadDependencies): Tool[] {
  return [boardStatusTool(dependencies), needsAttentionTool(dependencies), ticketTool(dependencies), searchTicketsTool(dependencies), runLogTool(dependencies)];
}
