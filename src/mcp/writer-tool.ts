// @ts-check
/**
 * `atomaut mcp`'s tool that hands the ticket writer a request (HEY-161): write_tickets.
 *
 * IT IS THE NEW TICKET DIALOG'S SUBMIT, FOR AN AGENT. It posts the request to the board's `/api/writer`, marked `agent: "mcp"`, so the board holds it as it holds an agent's filing: past `tickets.filing.dailyCap` for the UTC day,
 * or while the tracker is near or at its issue limit, it is refused with the hold's sentence and nothing is queued (`ticket-mode/board-filing/agent-hold.ts`). It answers one line naming the request this call made, not the list.
 * `mode` takes only `quick` and `placement` only `auto`: a grill needs a person's terminal, and placing by hand needs the form's fields, which this tool does not offer.
 *
 * A RUN NEVER CALLS IT: it is this server's, so the ticket hook refuses it under any server name (`tool-names.ts`). A run writes `writer-request.json` in its ticket's folder, and the board hands the request over.
 */
import { WRITER_REQUEST_CHARS } from "../ticket-mode/run-filing/writer-limits.ts";
import { CONFIRM_SCHEMA, confirmRefusal, objectSchema, optionalText, textArgument } from "./tool-arguments.ts";
import type { Args } from "./tool-arguments.types.ts";
import { actionTool } from "./action-tools.ts";
import type { BoardClient } from "./board-client.types.ts";
import { oneLine } from "./cap.ts";
import type { Tool, ToolAnswer } from "./protocol.types.ts";

/** What the tool needs: the board. */
export type WriterToolDeps = Readonly<{ board: BoardClient }>;

/** Who the board is told asked: it marks the request as an agent's, which is counted against the daily cap. */
const AGENT = "mcp";

/** The tool, over `deps`. */
export function writerTools(deps: WriterToolDeps): Tool[] {
  return [
    actionTool({ name: "write_tickets", title: "Hand the ticket writer a request", annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      inputSchema: objectSchema({ request: { type: "string", maxLength: WRITER_REQUEST_CHARS, description: `what to write tickets for, in the person's words, 1 to ${WRITER_REQUEST_CHARS} characters; left out with retry_of` },
        retry_of: { type: "string", description: "the id of a request that failed for good and filed nothing: its whole text is asked again, not counted against the daily cap" },
        mode: { type: "string", enum: ["quick"], description: "only quick: a grill needs a person's terminal" }, placement: { type: "string", enum: ["auto"], description: "only auto: the writer chooses each ticket's project, repository and priority" },
        confirm: CONFIRM_SCHEMA }, ["confirm"]),
      description: "Queue a new-ticket request for the board's ticket writer, as the page's New ticket does, in quick mode with auto placement, and answer the id of the request this call made. Counted against the "
        + "daily cap of agent-filed tickets (tickets.filing.dailyCap) as one ticket, and held while the tracker is near or at its issue limit: either is refused with its sentence and nothing is queued. Refused when three requests are unfinished. Give request, or retry_of for a failed one, which the cap does not count. Needs confirm: true." },
    (args) => writeTickets(deps, args)),
  ];
}

/**
 * `write_tickets(request, mode?, placement?, confirm)`: the request posted to `/api/writer`, and a line naming the id the board gave it.
 * @param deps the board
 * @param args the call's arguments
 */
async function writeTickets(deps: WriterToolDeps, args: Args): Promise<ToolAnswer> {
  const failed = optionalText(args, "retry_of");
  if (failed !== undefined) return askAgain(deps, args, failed);
  const request = textArgument(args, "request");
  const mode = onlyArg(args, "mode", "quick");
  const placement = onlyArg(args, "placement", "auto");
  const unconfirmed = confirmRefusal(args, `asking the ticket writer for tickets for "${oneLine(request, 60)}"`);
  if (unconfirmed !== null) return unconfirmed;
  const queued = (await deps.board.send("/api/writer", { request, mode, placement, agent: AGENT })) as Partial<Readonly<{ id: string }>>;
  if (typeof queued.id !== "string") throw new Error("the board answered no id for the request: it is an older version than this server, so look in the board's new-ticket requests for the one just made");
  return { text: `queued new-ticket request ${queued.id} (${mode}, ${placement} placement): "${oneLine(request, 120)}"` };
}

/**
 * `write_tickets(retry_of, confirm)`: the failed request `failed` asked again by the board, with the text it holds, and a line naming the new request's id.
 * @param deps the board
 * @param args the call's arguments
 * @param failed the failed request's id
 */
async function askAgain(deps: WriterToolDeps, args: Args, failed: string): Promise<ToolAnswer> {
  if (optionalText(args, "request") !== undefined) throw new Error("give request or retry_of, not both: retry_of asks the failed request's own text again");
  const unconfirmed = confirmRefusal(args, `asking new-ticket request ${failed} again`);
  if (unconfirmed !== null) return unconfirmed;
  const queued = (await deps.board.send(`/api/writer/${encodeURIComponent(failed)}/retry`, { agent: AGENT })) as Partial<Readonly<{ id: string }>>;
  if (typeof queued.id !== "string") throw new Error("the board answered no id for the request: look in the board's new-ticket requests for the one just made");
  return { text: `queued new-ticket request ${queued.id}, the text of ${failed} again, not counted against the daily cap` };
}

/**
 * `args[name]` when it is `only` or not given. THROWS a sentence naming the one value allowed otherwise.
 * @param args the call's arguments
 * @param name the argument's name
 * @param only the one value an agent's request takes
 */
function onlyArg(args: Args, name: string, only: string): string {
  const value = optionalText(args, name);
  if (value !== undefined && value !== only) throw new Error(`${name} must be ${only}, the only one an agent's request takes`);
  return only;
}
