// @ts-check
/** module: `atomaut mcp`'s `check_now` (HEY-469): an After-merge check that waits for a time is due now. A run never calls it: it is this server's, so the ticket hook refuses it under any server name. */
import { MAX_BOARD_CHECK_RUNS } from "../../ticket-mode/after-merge/verify.ts";
import { actionTool, CHANGES } from "../action-tools.ts";
import { CONFIRM_SCHEMA, confirmRefusal, objectSchema, optionalText, textArgument } from "../tool-arguments.ts";
import type { ActionDependencies } from "../action-tools.types.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import type { CheckNowBody } from "./check-now-tool.types.ts";

const CHECK_ID = /^([A-Za-z0-9_-]+)#([1-9]\d*)$/;

/** The tool, over `dependencies`. */
export function checkNowTools(dependencies: ActionDependencies): Tool[] {
  return [actionTool({ name: "check_now", title: "Read an After-merge check now", annotations: CHANGES,
    inputSchema: objectSchema({ id: { type: "string", description: "the check's id, such as A11-1012#1" }, who: { type: "string", description: "who asks, recorded on the check and in the board's log" }, confirm: CONFIRM_SCHEMA }, ["id", "confirm"]),
    description: "Make an open agent After-merge check that waits for its time (postponed by read-again, or waiting for its window) due now. A verifier run takes it at a tracker refresh once a check-run place is free; this starts none itself. "
      + "Its count of reads again stays. The board refuses a closed check, a board check, a person's check and one that waits for no time. Needs confirm: true." }, (arguments_) => callNow(dependencies.board, arguments_))];
}

/** `check_now(id, who?, confirm)`: the `board` makes the check due; `arguments_` are the call's. */
async function callNow(board: BoardClient, arguments_: Arguments): Promise<ToolAnswer> {
  const id = textArgument(arguments_, "id").trim();
  const [, key, place] = CHECK_ID.exec(id) ?? [];
  if (key === undefined) throw new Error("id must be a check's id, such as A11-1012#1");
  const unconfirmed = confirmRefusal(arguments_, `reading the After-merge check ${id} now`);
  if (unconfirmed !== null) return unconfirmed;
  const who = optionalText(arguments_, "who");
  const body: CheckNowBody = { confirm: true, ...(who === undefined ? {} : { who }) };
  await board.send(`/api/after-merge/${key}/${place}/check-now`, body);
  return { text: `${id} is due now; a verifier run takes it at a tracker refresh once a check-run place is free (at most ${MAX_BOARD_CHECK_RUNS} run at once)` };
}
