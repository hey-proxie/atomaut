/** `ticket`: one run as the board holds it, or the ticket as the tracker does. */
import { runOrNone } from "../board/board-reads.ts";
import type { EntryRead } from "../board/board-reads.types.ts";
import { CONCISE_BYTES, detailText, fitLines } from "../cap.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { isForMany, KEYS_SCHEMA, manyTickets } from "../tickets/ticket-keys.ts";
import { conciseTicketText, detailTicketText, noRunLines, readTicketText } from "../tickets/ticket-text.ts";
import { DETAIL_SCHEMA, isDetailWanted, KEY_SCHEMA, keyArgument, objectSchema, optionalFlag } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import { readTool } from "./read-tool.ts";
import type { ReadDependencies } from "./read-tool.types.ts";
import { runLines } from "./run-lines.ts";
import { eventLine, runLogList } from "./run-log-lines.ts";

const LOG_TAIL = 10;

export function ticketTool(dependencies: ReadDependencies): Tool {
  return readTool(dependencies, { name: "ticket", title: "Ticket", inputSchema: objectSchema({ key: KEY_SCHEMA, keys: KEYS_SCHEMA,
      text: { type: "boolean", description: "also the ticket's own text, read from the tracker through the board: its Decisions sections, the rest of its description cut to fit, and its newest 3 comments" },
      detail: DETAIL_SCHEMA }),
      description: "One run on the board: its phase, status, outcome, plan step, card line, blockers, each pull request with its state, review and checks, and the last 10 run-log events. A ticket with no run on the board is "
        + "read from the tracker instead: its title, state and address. text: true adds the ticket's Decisions, description and newest comments (the run-log tail then left out); detail: true gives the whole "
        + "description and every comment as JSON. Give key or keys, not both: keys answers one line a ticket (title, phase, status, outcome, pull requests, or the tracker's state)." }, ticket);
}

/**
 * `ticket(key, text?, detail?)` of `commandArguments`, read from the board of `dependencies`: one run as the board holds it, unchanged when there is one and no `text`. With `text: true`, or for a ticket with no run on the board, the
 * ticket's own text is read from the board's tracker route too (A11-507).
 */
async function ticket(dependencies: ReadDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  if (isForMany(commandArguments)) return manyTickets(dependencies.board, commandArguments);
  const key = keyArgument(commandArguments);
  const isWithText = optionalFlag(commandArguments, "text") === true;
  const run = await runOrNone(dependencies.board, key);
  if (run !== null && !isWithText) return { text: isDetailWanted(commandArguments) ? detailText(run, [runLogList(key, ["runLog"])], `ticket without detail, or run_log with key: "${key}"`) : ticketText(run, dependencies.now()) };
  const read = await readTicketText(dependencies.board, key);
  if (isDetailWanted(commandArguments)) return { text: detailTicketText(run, read, runLogList(key, ["run", "runLog"])) };
  if (!isWithText) return { text: noRunLines(read).join("\n") };
  const head = run === null ? noRunLines(read) : runLines(run, dependencies.now());
  return { text: conciseTicketText({ head, read, now: dependencies.now() }) };
}

/** The concise `read` of one run, its card read at `now`: its lines, then the tail of its run log. PURE. */
function ticketText(read: EntryRead, now: number): string {
  const { runLog } = read;
  const head = [...runLines(read, now), `Run log (last ${Math.min(LOG_TAIL, runLog.length)} of ${runLog.length}):`];
  return fitLines(head.join("\n"), runLog.slice(-LOG_TAIL).map((event) => `  ${eventLine(event)}`), { limit: CONCISE_BYTES, fromEnd: true });
}
