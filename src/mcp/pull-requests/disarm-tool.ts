// @ts-check
/**
 * The MCP server's `disarm` (HEY-368), `arm`'s opposite: takes a pull request out of the merge queue and leaves it held, saying its place and checks before.
 *
 * THE BOARD'S ROUTE DECIDES AND ACTS (`pull-disarm-route.ts`); this tool only asks and words the answer. A refusal is the route's own sentence, unchanged.
 *
 * A RUN NEVER REACHES IT: the server refuses to start under `ATOMAUT_TICKET`, the hook refuses every tool of the `agent-org` server, and the route's path.
 */
import type { AlreadyDisarmed, Disarmed, RecordedWhy } from "../../ticket-mode/pull-routes/pull-disarm-route.types.ts";
import { actionTool } from "../action-tools/action-tool.ts";
import { oneLine } from "../cap.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { CONFIRM_SCHEMA, confirmRefusal, objectSchema, optionalText, textArgument, WHO_SCHEMA } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { DisarmToolDependencies } from "./disarm-tool.types.ts";
import { checksLine, PULL_SCHEMA } from "./pull-tools.ts";

const DISARMS_ON_HOST = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;

const HELD = "Auto-merge is off and hold:board is on until it is armed again with arm";

/**
 * The disarm tool, over `dependencies`.
 * @param dependencies the board the tool calls
 */
export function disarmTools(dependencies: DisarmToolDependencies): Tool[] {
  return [
    actionTool({ name: "disarm", title: "Take a pull request out of the merge queue", annotations: DISARMS_ON_HOST,
      inputSchema: objectSchema({ pull: PULL_SCHEMA, why: { type: "string", description: "why it is taken out; required for a pull request of a run, and recorded in that ticket's Decisions" },
        who: WHO_SCHEMA, confirm: CONFIRM_SCHEMA }, ["pull", "confirm"]),
      description: "Take a pull request out of the merge queue, for example to push a correction to its branch: auto-merge is turned off and the hold:board label put on, so nothing arms it again until arm does. The hold keeps it from merging, not from review. "
        + "Says its place in the queue and the checks at its head before, and when no approval covers its head. Refused for one that is merged, closed, or neither queued nor armed, and, without why, for one that belongs to a run. Needs confirm: true." },
    (toolArguments) => disarmPull(dependencies, toolArguments)),
  ];
}

/**
 * `disarm(pull, why?, who?, confirm)` with `toolArguments`, over `dependencies`.
 * @param dependencies the board the tool calls
 * @param toolArguments the tool arguments: pull, why, who and confirm
 */
async function disarmPull(dependencies: DisarmToolDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const pull = textArgument(toolArguments, "pull").trim();
  const why = optionalText(toolArguments, "why");
  const who = optionalText(toolArguments, "who");
  const unconfirmed = confirmRefusal(toolArguments, `taking ${oneLine(pull, 80)} out of the merge queue`);
  if (unconfirmed !== null) return unconfirmed;
  const answer = (await dependencies.board.send("/api/pulls/disarm", { pull, ...(why !== undefined && { why }), ...(who !== undefined && { who }), confirm: true }, { accepts: true })) as Disarmed | AlreadyDisarmed;
  if ("already" in answer) return { text: `${answer.url} is already out of the merge queue and held by disarm: nothing was changed` };
  return { text: disarmedText(answer, why) };
}

/** The answer for the pull request `disarmed`, taken out for the `reason` given, if any. PURE. */
function disarmedText(disarmed: Disarmed, reason: string | undefined): string {
  const { url, head, checks, why } = disarmed;
  return `${url} at ${head.slice(0, 7)}: ${whereItWas(disarmed)}; ${checksLine(checks)}. ${HELD}${coverageWords(disarmed.approved)}${whyWords(why, reason)}`;
}

/** Where the pull request stood before it was held: `queued` at `place`, only `armed`, or neither. PURE. */
function whereItWas({ queued, armed, place }: Disarmed): string {
  if (queued) return `taken out of the merge queue, where it was ${place === null ? "(place not reported)" : `at place ${place}`}`;
  return armed ? "auto-merge was on and it was not in the merge queue" : "it was neither queued nor armed, and the hold is made again";
}

/** What the answer says of the approval of the head: nothing when one covers it (`approved`). PURE. */
function coverageWords(approved: boolean | null): string {
  if (approved === false) return ". No approval covers this head, so it could not have merged as it is; it is still reviewed while it is held";
  return approved === null ? ". Whether an earlier approval covers this head could not be read" : "";
}

/** What the answer says became of the `reason`, given what the board says of it in `why`. PURE. */
function whyWords(why: RecordedWhy | null, reason: string | undefined): string {
  if (why === null) return reason === undefined ? "" : ". No run owns it, so why was not recorded";
  return "heading" in why ? `. Why is recorded in ${why.key}'s Decisions under "${why.heading}"` : `. Why was NOT recorded in ${why.key}'s Decisions: ${why.notRecorded}`;
}
