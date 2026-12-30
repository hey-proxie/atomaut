// @ts-check
/** module: `atomaut mcp`'s `start_anyway` (HEY-297): the card's Start anyway, with the person's reason recorded in the ticket's Decisions */
import { actionTool, CHANGES } from "../action-tools/action-tool.ts";
import type { ActionDependencies } from "../action-tools/action-tool.types.ts";
import { phaseAfter } from "../action-tools/run-phase.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { CONFIRM_SCHEMA, confirmRefusal, KEY_SCHEMA, keyArgument, objectSchema, optionalText, textArgument, WHO_SCHEMA } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { StartAnywayAnswer, StartAnywayBody } from "./start-anyway-tool.types.ts";

/** The tool, over `dependencies`. */
export function startAnywayTools(dependencies: ActionDependencies): Tool[] {
  return [actionTool({ name: "start_anyway", title: "Start anyway", annotations: CHANGES,
    inputSchema: objectSchema({ key: KEY_SCHEMA, reason: { type: "string", description: "why the person starts it now, recorded in the ticket's Decisions" }, who: WHO_SCHEMA, confirm: CONFIRM_SCHEMA }, ["key", "reason", "confirm"]),
    description: "Start a queued run that waits on files another run holds, as the card's Start anyway does, and record the reason in the ticket's Decisions first. A clash is then settled by the rebase. "
      + "The board refuses a run that nothing overlaps, or that waits on a ticket or its plan, and records nothing: its answer says what holds the run, and for a ticket the unlink call that ends the wait. Needs confirm: true." }, (arguments_) => startAnyway(dependencies.board, arguments_))];
}

/** `start_anyway(key, reason, who?, confirm)`: the `board` records the reason and starts the run, and answers which run it was started past; `arguments_` are the call's. */
async function startAnyway(board: BoardClient, arguments_: Arguments): Promise<ToolAnswer> {
  const key = keyArgument(arguments_);
  const unconfirmed = confirmRefusal(arguments_, `starting ${key} beside the run that holds its files`);
  if (unconfirmed !== null) return unconfirmed;
  const answer = (await board.send(`/api/queue/${encodeURIComponent(key)}/start-anyway`, startBody(arguments_))) as StartAnywayAnswer;
  const { heading, past } = answer.startedAnyway;
  const done = past === null ? `nothing holds ${key} any more, so it starts on its own` : `started ${key} anyway, past its overlap with ${past}`;
  return { text: `${done}; the reason is recorded in its Decisions under "${heading}"${phaseAfter(answer, key)}` };
}

/** What the call of `arguments_` sends: the reason, and the name the entry is headed with when the call gives one. THROWS when either is not text. */
function startBody(arguments_: Arguments): StartAnywayBody {
  const who = optionalText(arguments_, "who");
  return { reason: textArgument(arguments_, "reason"), ...(who !== undefined && { who }) };
}
