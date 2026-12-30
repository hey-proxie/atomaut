// @ts-check
/** module: `atomaut mcp`'s `check_now` (HEY-469): an After-merge check that waits for a time is due now. A run never calls it: it is this server's, so the ticket hook refuses it under any server name. */
import { MAX_BOARD_CHECK_RUNS } from "../../ticket-mode/after-merge/verify/check-runs.ts";
import { actionTool, CHANGES } from "../action-tools/action-tool.ts";
import type { ActionDependencies } from "../action-tools/action-tool.types.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { CONFIRM_SCHEMA, confirmRefusal, objectSchema, optionalText, textArgument } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { CheckNowBody, NamedCheck } from "./check-now-tool.types.ts";

const CHECK_ID = /^([A-Za-z0-9_-]+)#([1-9]\d*)$/;

export const CHECK_ID_SCHEMA = { type: "string", description: "the check's id, such as A11-1012#1" } as const;

/** The tool, over `dependencies`. */
export function checkNowTools(dependencies: ActionDependencies): Tool[] {
  return [actionTool({ name: "check_now", title: "Read an After-merge check now", annotations: CHANGES,
    inputSchema: objectSchema({ id: CHECK_ID_SCHEMA, who: { type: "string", description: "who asks, recorded on the check and in the board's log" }, confirm: CONFIRM_SCHEMA }, ["id", "confirm"]),
    description: "Make an open agent After-merge check that waits for its time (postponed by read-again, or waiting for its window) due now. A verifier run takes it at a tracker refresh once a check-run place is free; this starts none itself. "
      + "Its count of reads again stays. The board refuses a closed check, a board check, a person's check and one that waits for no time. Needs confirm: true." }, (arguments_) => callNow(dependencies.board, arguments_))];
}

/** `check_now(id, who?, confirm)`: the `board` makes the check due; `arguments_` are the call's. */
async function callNow(board: BoardClient, arguments_: Arguments): Promise<ToolAnswer> {
  const { id, path } = checkArgument(arguments_);
  const unconfirmed = confirmRefusal(arguments_, `reading the After-merge check ${id} now`);
  if (unconfirmed !== null) return unconfirmed;
  const who = optionalText(arguments_, "who");
  const body: CheckNowBody = { confirm: true, ...(who !== undefined && { who }) };
  await board.send(`${path}/check-now`, body);
  return { text: `${id} is due now; a verifier run takes it at a tracker refresh once a check-run place is free (at most ${MAX_BOARD_CHECK_RUNS} run at once)` };
}

/** The check `arguments_` names as `id`, and the board's route to it. THROWS when it is missing or not a check's id. */
export function checkArgument(arguments_: Arguments): NamedCheck {
  const id = textArgument(arguments_, "id").trim();
  const [, key, place] = CHECK_ID.exec(id) ?? [];
  if (key === undefined) throw new Error("id must be a check's id, such as A11-1012#1");
  return { id, path: `/api/after-merge/${key}/${place}` };
}
