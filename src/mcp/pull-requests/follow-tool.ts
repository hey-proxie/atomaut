// @ts-check
/**
 * `atomaut mcp`'s follow_pr: hand the board a pull request that no run of it opened, so the board starts the reviewer on each green head and `needs_attention` lists what waits on a person.
 *
 * The board keeps what is followed and looks at it on its own sweeps (`ticket-mode/followed-pulls/`); this tool only starts, ends and lists. A refusal is the route's own sentence. It is the person's: the ticket hook refuses it to every run
 * under any server name (`tool-names.ts`).
 */
import { followedWords } from "../../ticket-mode/followed-pulls/words.ts";
import { actionTool } from "../action-tools/action-tool.ts";
import type { ActionDependencies } from "../action-tools/action-tool.types.ts";
import { CONCISE_BYTES, fitLines, oneLine } from "../cap.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { CONFIRM_SCHEMA, confirmRefusal, objectSchema, optionalFlag, optionalText } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { FollowAnswer, FollowedPullsAnswer } from "./follow-tool.types.ts";
import { PULL_SCHEMA, REVIEW_CALL_MS } from "./pull-tools.ts";

/** A following starts reviewers on the code host's pull request, and stops nothing. */
const WRITES_HOST = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const;

/**
 * The follow_pr tool.
 * @param dependencies the board it follows through
 */
export function followTools(dependencies: ActionDependencies): Tool[] {
  return [
    actionTool({ name: "follow_pr", title: "Follow a pull request through review", annotations: WRITES_HOST,
      inputSchema: objectSchema({ pull: { ...PULL_SCHEMA, description: `${PULL_SCHEMA.description}; left out, the answer lists what is followed` },
        stop: { type: "boolean", description: "true ends the following; a reviewer at work goes on" }, confirm: { ...CONFIRM_SCHEMA, description: "must be true with pull: a following starts reviewers, so it is never done on a default" } }),
      description: "Hand the board a pull request that no ticket run opened, and it sees it through review: its reviewer starts once a head's required checks are green, as `review` does and with its refusals, and again for each new head, never twice for one, except that a head with requested changes is reviewed again, with no new commit, once for each edit of the pull request body. "
        + "needs_attention lists it under needs you while its checks are red, it conflicts with its base, or its review asks for changes; one that only waits is not listed. A head the merge queue throws out for failed checks is listed with the failed job and its first failing test, or the error it ended on when it names none, and queued again once, under watching; a second removal of it is yours, and a removal by a person is never undone. It ends by itself when the pull request is merged or closed, or with stop: true. "
        + "While it is followed the board files no ticket for it: you push the fixes. Refused for a pull request of a run of the board, which the board follows already, and for a repository outside the board's organisation. "
        + "With no pull it lists what is followed and how each stands. Needs confirm: true with pull." }, (commandArguments) => followPull(dependencies, commandArguments)),
  ];
}

/**
 * `follow_pr(pull?, stop?, confirm)`: the following started or ended, or, with no `pull`, the list.
 * @param dependencies the board
 * @param commandArguments the call's arguments
 */
async function followPull(dependencies: ActionDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  const pull = optionalText(commandArguments, "pull")?.trim();
  const isStop = optionalFlag(commandArguments, "stop") === true;
  if (pull === undefined && !isStop) return listFollowed(dependencies);
  if (pull === undefined || pull === "") throw new Error("pull must name the pull request");
  const unconfirmed = confirmRefusal(commandArguments, `${isStop ? "ending the following of" : "following"} ${oneLine(pull, 80)}`);
  if (unconfirmed !== null) return unconfirmed;
  const { said } = (await dependencies.board.send("/api/pulls/follow", { pull, ...(isStop && { stop: isStop }), confirm: true }, { timeoutMs: REVIEW_CALL_MS })) as FollowAnswer;
  return { text: said };
}

/**
 * The followed pull requests, one line each.
 * @param dependencies the board
 */
async function listFollowed(dependencies: ActionDependencies): Promise<ToolAnswer> {
  const { pulls } = (await dependencies.board.read("/api/pulls/followed")) as FollowedPullsAnswer;
  if (pulls.length === 0) return { text: "no pull request is followed" };
  return { text: fitLines(`${pulls.length} followed:`, pulls.map((pull) => oneLine(followedWords(pull))), { limit: CONCISE_BYTES }) };
}
