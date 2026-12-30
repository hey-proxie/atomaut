// @ts-check
/** module: `atomaut mcp`'s `record_check` (HEY-491): the result of an After-merge check a person ran by hand, sent to the board's own close route. A run never calls it: it is this server's, so the ticket hook refuses it under any server name. */
import { present } from "../../lib/present.ts";
import { EVIDENCE_CHARS } from "../../ticket-mode/after-merge/checks.ts";
import { dayOf, MAX_PARK_DAYS } from "../../ticket-mode/after-merge/due/park.ts";
import type { CheckAnswer } from "../../ticket-mode/after-merge/route.types.ts";
import { actionTool, CHANGES } from "../action-tools/action-tool.ts";
import type { ActionDependencies } from "../action-tools/action-tool.types.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { CONFIRM_SCHEMA, confirmRefusal, objectSchema, optionalText, textArgument } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import { CHECK_ID_SCHEMA, checkArgument } from "./check-now-tool.ts";
import type { PersonResult, RecordCheckBody } from "./record-check-tool.types.ts";

const RESULTS: readonly PersonResult[] = ["passed", "failed", "later"];

/** The tool, over `dependencies`. */
export function recordCheckTools(dependencies: ActionDependencies): Tool[] {
  return [actionTool({ name: "record_check", title: "Record an After-merge check's result", annotations: CHANGES,
    inputSchema: objectSchema({ id: CHECK_ID_SCHEMA, result: { type: "string", enum: RESULTS, description: "what the check showed, or later to park a person's check until a date" },
      evidence: { type: "string", description: `one line, at most ${EVIDENCE_CHARS} characters, saying what was seen, or, with later, why the check waits` }, until: { type: "string", description: `with later only: the day the check comes back, as YYYY-MM-DD (UTC), at most ${MAX_PARK_DAYS} days on` },
      who: { type: "string", description: "who ran or parked the check, recorded on it and in the board's log" }, confirm: CONFIRM_SCHEMA }, ["id", "result", "evidence", "confirm"]),
    description: "Record the result of an After-merge check that a person ran by hand: a person's check, or a parked agent check that no verifier run will take. The board closes it as its page does. "
      + `The result later parks a person's own check until the date \`until\`, at most ${MAX_PARK_DAYS} days on, with why it waits as evidence: it is listed under Watching and comes back to Needs you on that day. Only a person's check can be parked. `
      + `Evidence is required, one line of at most ${EVIDENCE_CHARS} characters. The board refuses a closed check, a board check, a ticket check and an agent's check a verifier run can take. Needs confirm: true.` }, (arguments_) => recordResult(dependencies.board, arguments_))];
}

/** `record_check(id, result, evidence, until?, who?, confirm)`: the `board` closes or parks the check; `arguments_` are the call's. */
async function recordResult(board: BoardClient, arguments_: Arguments): Promise<ToolAnswer> {
  const { id, path } = checkArgument(arguments_);
  const result = resultArgument(arguments_);
  const evidence = textArgument(arguments_, "evidence");
  const unconfirmed = confirmRefusal(arguments_, `recording the result of the After-merge check ${id}`);
  if (unconfirmed !== null) return unconfirmed;
  const who = optionalText(arguments_, "who");
  const until = optionalText(arguments_, "until");
  const body: RecordCheckBody = { result, evidence, by: "person", ...(who !== undefined && { who }), ...(until !== undefined && { until }) };
  return { text: answerWords(await board.send(path, body) as CheckAnswer) };
}

/** The `result` the call's `arguments_` name. THROWS for any other word. */
function resultArgument(arguments_: Arguments): PersonResult {
  const result = RESULTS.find((each) => each === arguments_.result);
  if (result === undefined) throw new Error("result must be passed, failed or later");
  return result;
}

/** The route's answer in words: the parked or closed `check`, and for a failed one the `followUpText` of the follow-up it still waits for. PURE. */
function answerWords({ check, followUpText }: CheckAnswer): string {
  if (check.state === "open") return `${check.id} is parked until ${dayOf(present(check.dueAt, "the day the parked check comes back"))}: ${present(check.readAgain, "the reason the parked check waits").why}. It is listed under Watching, and comes back to Needs you on that day.`;
  const closed = `${check.id} is ${check.state}, closed by a person: ${check.result}`;
  return followUpText === null ? closed : `${closed}\nIt stays on the board's page until its follow-up is decided there. The follow-up's text:\n${followUpText}`;
}
