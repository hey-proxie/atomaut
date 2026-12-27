// @ts-check
/** module: `atomaut mcp`'s `record_check` (HEY-491): the result of an After-merge check a person ran by hand, sent to the board's own close route. A run never calls it: it is this server's, so the ticket hook refuses it under any server name. */
import { EVIDENCE_CHARS } from "../../ticket-mode/after-merge/checks.ts";
import { actionTool, CHANGES } from "../action-tools.ts";
import { CONFIRM_SCHEMA, confirmRefusal, objectSchema, optionalText, textArgument } from "../tool-arguments.ts";
import { checkArgument, CHECK_ID_SCHEMA } from "./check-now-tool.ts";
import type { CheckAnswer } from "../../ticket-mode/after-merge/route.types.ts";
import type { ActionDependencies } from "../action-tools.types.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import type { PersonResult, RecordCheckBody } from "./record-check-tool.types.ts";

const RESULTS: readonly PersonResult[] = ["passed", "failed"];

/** The tool, over `dependencies`. */
export function recordCheckTools(dependencies: ActionDependencies): Tool[] {
  return [actionTool({ name: "record_check", title: "Record an After-merge check's result", annotations: CHANGES,
    inputSchema: objectSchema({ id: CHECK_ID_SCHEMA, result: { type: "string", enum: RESULTS, description: "what the check showed" },
      evidence: { type: "string", description: `one line, at most ${EVIDENCE_CHARS} characters, saying what was seen` }, who: { type: "string", description: "who ran the check, recorded on it and in the board's log" }, confirm: CONFIRM_SCHEMA }, ["id", "result", "evidence", "confirm"]),
    description: "Record the result of an After-merge check that a person ran by hand: a person's check, or a parked agent check that no verifier run will take. The board closes it as its page does. "
      + `Evidence is required, one line of at most ${EVIDENCE_CHARS} characters. The board refuses a closed check, a board check, a ticket check and an agent's check a verifier run can take. Needs confirm: true.` }, (arguments_) => recordResult(dependencies.board, arguments_))];
}

/** `record_check(id, result, evidence, who?, confirm)`: the `board` closes the check; `arguments_` are the call's. */
async function recordResult(board: BoardClient, arguments_: Arguments): Promise<ToolAnswer> {
  const { id, path } = checkArgument(arguments_);
  const result = resultArgument(arguments_);
  const evidence = textArgument(arguments_, "evidence");
  const unconfirmed = confirmRefusal(arguments_, `recording the result of the After-merge check ${id}`);
  if (unconfirmed !== null) return unconfirmed;
  const who = optionalText(arguments_, "who");
  const body: RecordCheckBody = { result, evidence, by: "person", ...(who === undefined ? {} : { who }) };
  return { text: answerWords(await board.send(path, body) as CheckAnswer) };
}

/** The `result` the call's `arguments_` name. THROWS for any other word. */
function resultArgument(arguments_: Arguments): PersonResult {
  const result = RESULTS.find((each) => each === arguments_.result);
  if (result === undefined) throw new Error("result must be passed or failed");
  return result;
}

/** The route's answer in words: the closed `check`, and for a failed one the `followUpText` of the follow-up it still waits for. PURE. */
function answerWords({ check, followUpText }: CheckAnswer): string {
  const closed = `${check.id} is ${check.state}, closed by a person: ${check.result}`;
  return followUpText === null ? closed : `${closed}\nIt stays on the board's page until its follow-up is decided there. The follow-up's text:\n${followUpText}`;
}
