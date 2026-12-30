// @ts-check
/**
 * `atomaut mcp`'s `check_here` (HEY-580): the board of this host runs a check another ticket needs seen here, and gives back one text that `answer_session_ask` takes as it stands.
 * A run never calls it: it is this server's, so the ticket hook refuses it under any server name.
 */
import { MAX_HERE_RUNS, MAX_MINUTES } from "../../ticket-mode/check-here/routes.ts";
import { HERE_DEFAULT_MINUTES } from "../../ticket-mode/check-here/settle.ts";
import { RESULT_CHARS } from "../../ticket-mode/check-here/text.ts";
import { actionTool, CHANGES } from "../action-tools/action-tool.ts";
import type { ActionDependencies } from "../action-tools/action-tool.types.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { CONFIRM_SCHEMA, confirmRefusal, keyArgument, objectSchema, optionalPositive, textArgument } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { HereView, StartedHere } from "./check-here.types.ts";
import { readCall, stateWords } from "./words.ts";

const INPUT = objectSchema({
  check: { type: "string", description: "with from: the text of the check, each command and what a pass looks like" },
  from: { type: "string", description: "with check: the ticket that asks, such as HEY-568; a key of another team is fine" },
  minutes: { type: "integer", minimum: 1, maximum: MAX_MINUTES, description: `with check: the time the run is given from its start; ${HERE_DEFAULT_MINUTES} when left out` },
  id: { type: "string", description: "read this call: its state, or its result text" },
  confirm: CONFIRM_SCHEMA,
});

/** The tool, over `dependencies`. */
export function checkHereTools(dependencies: ActionDependencies): Tool[] {
  return [actionTool({ name: "check_here", title: "Run another ticket's check here", annotations: CHANGES, inputSchema: INPUT,
    description: "Run on this host a check that must be seen here, by a verifier run of this host's board. To start one give check, from (the ticket that asks: a label only, so a key of another team is fine) and confirm: true; "
      + `the answer is its id. To read one give id alone (no confirm): its state, or once it has ended its result, one text of at most ${RESULT_CHARS} characters that goes to answer_session_ask unchanged. `
      + `check_in lists the results too. At most ${MAX_HERE_RUNS} such runs are under way at once.` }, (arguments_) => checkHere(dependencies.board, arguments_))];
}

/** `check_here(id)` reads a call of `board`, `check_here(check, from, minutes?, confirm)` starts one, as `arguments_` say; never both. */
function checkHere(board: BoardClient, arguments_: Arguments): Promise<ToolAnswer> {
  if (arguments_.id === undefined) return startCheck(board, arguments_);
  if ([arguments_.check, arguments_.from, arguments_.minutes].some((value) => value !== undefined)) throw new Error("give id to read a call, or check and from to start one, not both");
  return readCheck(board, textArgument(arguments_, "id").trim());
}

/** Ask `board` to run the check `arguments_` name. */
async function startCheck(board: BoardClient, arguments_: Arguments): Promise<ToolAnswer> {
  const from = keyArgument(arguments_, "from");
  const check = textArgument(arguments_, "check");
  const minutes = optionalPositive(arguments_, "minutes");
  const unconfirmed = confirmRefusal(arguments_, `running a check for ${from} on this host`);
  if (unconfirmed !== null) return unconfirmed;
  const body = { check, confirm: true, ...(minutes !== undefined && { minutes }) };
  const { id, waits } = (await board.send(`/api/queue/${from}/check-here`, body)) as StartedHere;
  const state = waits === null ? "has started" : `is queued: it waits for ${waits}`;
  return { text: `check ${id} for ${from} ${state}. Read it with ${readCall(id)}` };
}

/** The call `id` of `board`: its result text alone once it has ended, so that it is handed on unchanged. */
async function readCheck(board: BoardClient, id: string): Promise<ToolAnswer> {
  const call = (await board.read(`/api/checks-here/${encodeURIComponent(id)}`)) as HereView;
  return { text: call.text ?? `check ${id} for ${call.from} is ${stateWords(call)}. Read it again with ${readCall(id)}` };
}
