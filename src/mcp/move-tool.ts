// @ts-check
/**
 * `atomaut mcp`'s move_ticket (HEY-138, HEY-318): move a ticket of another board's repository to that board, in one call.
 *
 * THE BOARD'S ROUTE DOES THE MOVE (`ticket-mode/repo-holds/move-route.ts`): it files the ticket on the owning board, then comments on it here, records the move in its Decisions, cancels it and takes its run, when it has one, off the board. A refusal is the
 * board's own sentence, unchanged. It is the person's: one of the tools the ticket hook refuses to every run under any server name (`tool-names.ts`).
 */
import { actionTool } from "./action-tools.ts";
import type { ActionDependencies } from "./action-tools.types.ts";
import { CONFIRM_SCHEMA, confirmRefusal, KEY_SCHEMA, keyArgument, objectSchema, optionalText } from "./tool-arguments.ts";
import type { Args } from "./tool-arguments.types.ts";
import type { Tool, ToolAnswer } from "./protocol.ts";

/** A move cancels a ticket and may remove a run here, and files one on another board, which is outside this one. */
const MOVES = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;

/** How long a move may take: the owning board files a ticket, and then this one writes its tracker. */
const MOVE_MS = 90_000;

/** What the route answers once the ticket is filed elsewhere: `failed` names the step that did not finish here, and `byHand` says another call cannot finish it. */
type Moved = Readonly<{ key: string; filed: Readonly<{ key: string; url: string; board: string }>; state?: string; done: readonly string[]; failed?: string; byHand?: true }>;

/**
 * The move_ticket tool.
 *
 * @param dependencies the board it moves through
 */
export function moveTools(dependencies: ActionDependencies): Tool[] {
  return [
    actionTool({ name: "move_ticket", title: "Move a ticket to the board that owns its repository", annotations: MOVES,
      inputSchema: objectSchema({ key: KEY_SCHEMA, repo: { type: "string", description: "the repository the ticket belongs to, as owner/name; when left out, where its run's repository moved, else the one listed repository its title or description names" }, state: { type: "string", description: "the state the ticket is left in here; Canceled when left out" },
        who: { type: "string", description: "the name the Decisions entry is headed with; the tracker's name for the key's person when left out" }, confirm: CONFIRM_SCHEMA }, ["key", "confirm"]),
      description: "Move a ticket whose repository belongs to another board (the connection in connections.json that lists the repository in repos): the ticket is filed there with its text, then commented on, recorded in its "
        + "Decisions and cancelled here, and its run, queued or finished (parked), is taken off the board. A ticket with no run is moved too. Refused for a starting or running run, one with an open pull request or merged plan steps, a closed ticket, "
        + "and a text that names no listed repository or several (give repo). A ticket it blocked here is no longer blocked once cancelled. Needs confirm: true." }, (commandArguments) => moveTicket(dependencies, commandArguments)),
  ];
}

/**
 * `move_ticket(key, repo?, state?, who?, confirm)`: the board's move, answered in one line. A move that filed the ticket and did not finish is an error that names the new ticket.
 *
 * @param dependencies the board
 * @param commandArguments the call's arguments
 */
async function moveTicket(dependencies: ActionDependencies, commandArguments: Args): Promise<ToolAnswer> {
  const key = keyArgument(commandArguments);
  const state = optionalText(commandArguments, "state");
  const who = optionalText(commandArguments, "who");
  const repository = optionalText(commandArguments, "repo");
  const unconfirmed = confirmRefusal(commandArguments, `moving ${key} to another board`);
  if (unconfirmed !== null) return unconfirmed;
  const body = { ...(repository === undefined ? {} : { repo: repository }), ...(state === undefined ? {} : { state }), ...(who === undefined ? {} : { who }), confirm: true };
  const moved = (await dependencies.board.send(`/api/tracker/${encodeURIComponent(key)}/move`, body, { timeoutMs: MOVE_MS, accepts: true })) as Moved;
  return answerOf(key, moved);
}

/**
 * The tool's line for a move the board answered: done, or filed elsewhere and not finished here, which is an error.
 *
 * @param key the ticket's key here
 * @param moved what the route answered
 */
function answerOf(key: string, moved: Moved): ToolAnswer {
  const { filed, failed } = moved;
  if (failed === undefined) return { text: `moved ${key} to ${filed.key} on ${filed.board}: ${filed.url}; ${key} is ${moved.state} and off the queue` };
  const done = moved.done.length === 0 ? "nothing else was done" : `done: ${moved.done.join(", ")}`;
  const again = moved.byHand === true ? "" : " Call move_ticket again to finish it: it files nothing twice";
  return { text: `filed ${filed.key} on ${filed.board}: ${filed.url}, but ${key} is not fully moved (${failed}; ${done}).${again}`, isError: true };
}
