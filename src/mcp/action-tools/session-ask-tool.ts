/** `answer_session_ask`: post what the person's session saw back to the run waiting on it. */
import type { RunAtAnswer } from "../../ticket-mode/session-asks/session-answers.types.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import { readAsks } from "../board/board-reads.ts";
import { oneLine } from "../cap.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { KEY_SCHEMA, keyArgument, objectSchema, optionalText, textArgument } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import { actionTool, CHANGES, refused } from "./action-tool.ts";
import type { ActionDependencies } from "./action-tool.types.ts";
import type { ListedAsk } from "./session-ask-tool.types.ts";

export function answerSessionAskTool(dependencies: ActionDependencies): Tool {
  return actionTool({ name: "answer_session_ask", title: "Answer a session ask", annotations: CHANGES,
    inputSchema: objectSchema({ key: KEY_SCHEMA, result: { type: "string", description: "what the session saw when it ran the ask" }, ask: { type: "string", description: "the ask field of the item in needs_attention with detail: true; needed only when the run has more than one" } }, ["key", "result"]),
    description: "Post the result of something only the person's session can do (a session ask needs_attention lists) back to the run waiting on it. The board refuses an ask the run is not waiting on." }, (toolArguments) => answerSessionAsk(dependencies, toolArguments));
}

/**
 * `answer_session_ask(key, result, ask?)`: post what the session saw for the run's ask; the ask defaults to the one the board lists for the key.
 * @param dependencies the board the tools call
 * @param toolArguments the call's arguments
 */
async function answerSessionAsk(dependencies: ActionDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const key = keyArgument(toolArguments);
  const result = textArgument(toolArguments, "result");
  const named = optionalText(toolArguments, "ask");
  const chosen = named === undefined ? await onlyListedAsk(dependencies.board, key) : { ask: named };
  if ("text" in chosen) return chosen;
  const { ask, run } = (await dependencies.board.send(`/api/session-asks/${encodeURIComponent(key)}/answer`, { ask: chosen.ask, result })) as ListedAsk;
  return { text: `answered ${key}'s session ask "${oneLine(ask, 120)}": ${run === undefined ? "the board wakes the run with the result" : RUN_AT_ANSWER[run]}` };
}

/** What the answer's reply says of the run, by the board's `run`. A board older than HEY-405 sends none. */
const RUN_AT_ANSWER: Readonly<Record<RunAtAnswer, string>> = {
  waiting: "the run is waiting now, and the board wakes it with the result",
  "at-work": "the run is at work now, so the board tells it the result with its next wake after it stops",
  told: "the run was already told this result",
};

/** The one session ask the board lists for `key`, or the refusal when `board` lists none or several. */
async function onlyListedAsk(board: BoardClient, key: string): Promise<ListedAsk | ToolAnswer> {
  const { asks } = await readAsks(board);
  const listed = asks.filter((each) => each.key === key);
  if (listed.length === 0) return refused(`refused: the board lists no session ask for ${key}: needs_attention lists the open ones`);
  if (listed.length > 1) return refused(`refused: ${key} has ${listed.length} session asks, so name the one you answer as ask: ${listed.map((each) => JSON.stringify(each.ask)).join(" or ")}`);
  return { ask: listed[0].ask };
}
