/** `search_tickets`: the tracker's tickets, with whether each has a run on the board. */
import { runStatus } from "../../ticket-mode/board-view/pull-status-and-notes/status-and-holds.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import { entryOf, readQueue, readSearch } from "../board/board-reads.ts";
import type { FoundTicket, QueueRead } from "../board/board-reads.types.ts";
import { detailText, fitLines, oneLine } from "../cap.ts";
import type { TrimmableList } from "../cap.types.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { DETAIL_SCHEMA, isDetailWanted, objectSchema, optionalText, textArgument } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import { readTool } from "./read-tool.ts";
import type { ReadDependencies } from "./read-tool.types.ts";
import type { TicketFilters } from "./search-tool.types.ts";
import { settled } from "./settled-reads.ts";

const FOUND_TICKETS: TrimmableList = { path: [], drop: "back", get: () => "search_tickets with a narrower query, or with the state, project or assignee filters" };

/** The state `search_tickets` is asked with that keeps every ticket, closed ones included (A11-476). */
const ANY_STATE = "any";

export function searchTicketsTool(dependencies: ReadDependencies): Tool {
  return readTool(dependencies, { name: "search_tickets", title: "Search tickets", inputSchema: objectSchema({ query: { type: "string", description: "words to search the tracker's tickets for" },
      state: { type: "string", description: "\"any\" to include closed tickets (completed, canceled, duplicate) in every state; another value, such as \"Done\", includes closed tickets and keeps those whose state contains it; left out, open tickets only" },
      project: { type: "string", description: "keep tickets whose project contains this" },
      assignee: { type: "string", description: "keep tickets whose assignee's name contains this" }, detail: DETAIL_SCHEMA }, ["query"]),
      description: "Search the workspace's tickets through the board (the board's /api/search): open ones only, unless state is given (state: \"any\" includes closed ones, to check whether work was already done). Answers each ticket's state and whether it has a run on the board. "
        + "With detail: true the answer is the list of tickets, or `{ items, omitted }` when it is trimmed to fit." }, searchTickets);
}

/**
 * `search_tickets(query, filters?)`: the board's search, narrowed by the filters, with whether each ticket has a run on the board. With no state it reads open tickets only; `state: "any"` reads closed ones too and
 * keeps every state; any other state reads closed ones too and keeps the tickets in that state, so a closed state such as Done can be named (A11-476).
 * @param dependencies the board and the clock
 * @param commandArguments the tool's arguments
 */
async function searchTickets(dependencies: ReadDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  const query = textArgument(commandArguments, "query");
  const state = optionalText(commandArguments, "state");
  const filters = { state: state?.trim().toLowerCase() === ANY_STATE ? undefined : state, project: optionalText(commandArguments, "project"), assignee: optionalText(commandArguments, "assignee") };
  const [found, queue] = await Promise.all([state === undefined ? readSearch(dependencies.board, query) : openThenClosed(dependencies.board, query), settled(readQueue(dependencies.board))]);
  const shown = found.filter((each) => isMatchingFilters(each, filters));
  if (isDetailWanted(commandArguments)) return { text: detailText(shown, [FOUND_TICKETS], "search_tickets with a narrower query") };
  const head = `${shown.length} ticket${shown.length === 1 ? "" : "s"} match "${oneLine(query, 60)}"${shown.length < found.length ? ` (${found.length - shown.length} more filtered out)` : ""}:`;
  return { text: fitLines(head, shown.map((each) => `- ${each.key} [${each.status}] ${oneLine(each.title, 90)} (${each.taken ? `taken: ${each.taken}` : onBoardWords(queue.value, each.key)})`)) };
}

/**
 * What the board says of a found ticket's `key`: its run's status, or that it has no run, or that the board was not read. PURE.
 * @param queue the queue as the board holds it, or null when it was not read
 * @param key the ticket's key
 */
function onBoardWords(queue: QueueRead | null, key: string): string {
  if (queue === null) return "board unread";
  const entry = entryOf(queue, key);
  return entry === undefined ? "not on the board" : `on the board: ${runStatus(entry, queue.entries)}`;
}

/**
 * Whether a found ticket passes the filters: each named filter matches, case ignored, as a part of the field. PURE.
 * @param found the ticket found by the search
 * @param filters the filters the search is narrowed by
 */
function isMatchingFilters(found: FoundTicket, filters: TicketFilters): boolean {
  return (isIncludedCaseless(found.status, filters.state) || isIncludedCaseless(found.statusType ?? null, filters.state)) && isIncludedCaseless(found.project, filters.project) && isIncludedCaseless(found.assignee?.name ?? null, filters.assignee);
}

/**
 * Whether `field` contains `wanted`, case ignored; a filter that is not named matches everything. PURE.
 * @param field the field of a found ticket, or null or undefined when it has none
 * @param wanted the text the filter names, or undefined when it names none
 */
const isIncludedCaseless = (field: string | null, wanted: string | undefined): boolean => wanted === undefined || (field ?? "").toLowerCase().includes(wanted.toLowerCase());

/**
 * The open matches, then the closed search's matches that are not among them (A11-476). The closed search is a bounded first page that closed tickets can fill, so it alone could crowd out the open
 * tickets a named state such as Todo keeps: the open search is read too, as it always was.
 * @param board the board to search through
 * @param query the words to search for
 */
async function openThenClosed(board: BoardClient, query: string): Promise<readonly FoundTicket[]> {
  const [open, closed] = await Promise.all([readSearch(board, query), readSearch(board, query, { closed: true })]);
  const seen = new Set(open.map(({ key }) => key));
  return [...open, ...closed.filter(({ key }) => !seen.has(key))];
}
