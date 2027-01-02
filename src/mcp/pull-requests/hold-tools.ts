/**
 * The MCP server's `hold_pr` and `release_pr` (HEY-561): the owner holds a ticket's pull request on purpose, and releases it.
 *
 * THE BOARD'S ROUTES DECIDE AND ACT (`pull-hold-route.ts`); these tools only ask and word the answer. A refusal is the route's own sentence, unchanged. A RUN NEVER REACHES THEM, as it reaches no tool of this server.
 */
import type { HeldOnPurpose, Recorded, Released } from "../../ticket-mode/pull-routes/pull-hold-route.types.ts";
import { actionTool } from "../action-tools/action-tool.ts";
import { oneLine } from "../cap.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { CONFIRM_SCHEMA, confirmRefusal, objectSchema, optionalText, textArgument, WHO_SCHEMA } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { BoardAnswered, HoldAskOfBoard, HoldToolDependencies } from "./hold-tools.types.ts";
import { PULL_SCHEMA } from "./pull-tools.ts";

const WRITES_ON_HOST = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const;

/**
 * The hold and release tools, over `dependencies`.
 * @param dependencies the board the tools call
 */
export const holdTools = (dependencies: HoldToolDependencies): Tool[] => [holdTool(dependencies), releaseTool(dependencies)];

/** `hold_pr` over `dependencies`. */
function holdTool(dependencies: HoldToolDependencies): Tool {
  return actionTool({ name: "hold_pr", title: "Hold a pull request on purpose", annotations: WRITES_ON_HOST,
    inputSchema: objectSchema({ pull: PULL_SCHEMA, why: { type: "string", description: "what it waits for, one line of at most 300 characters; recorded in the ticket's Decisions" }, who: WHO_SCHEMA, confirm: CONFIRM_SCHEMA }, ["pull", "why", "confirm"]),
    description: "Hold a ticket's open pull request until something has happened: it is made a draft with hold:board on, and no reviewer starts for it, until release_pr. Unlike disarm, which stops the merge but not the review. "
      + "Holding a held one replaces the reason. Refused for a pull request of no ticket (use disarm). Needs confirm: true." },
  (toolArguments) => holdPull(dependencies, toolArguments));
}

/** `release_pr` over `dependencies`. */
function releaseTool(dependencies: HoldToolDependencies): Tool {
  return actionTool({ name: "release_pr", title: "Release a held pull request", annotations: WRITES_ON_HOST,
    inputSchema: objectSchema({ pull: PULL_SCHEMA, why: { type: "string", description: "why it is released; recorded in the ticket's Decisions" }, who: WHO_SCHEMA, confirm: CONFIRM_SCHEMA }, ["pull", "confirm"]),
    description: "Release a pull request held on purpose, or held after three removals from the merge queue (which needs why): it is marked ready, the hold ends, the review starts and the arm bot arms it once it is approved and green. The board never merges. Refused for one a person made a draft by hand on GitHub. Needs confirm: true." },
  (toolArguments) => releasePull(dependencies, toolArguments));
}

/** `hold_pr(pull, why, who?, confirm)` with `toolArguments`, over `dependencies`. */
async function holdPull(dependencies: HoldToolDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const why = textArgument(toolArguments, "why").trim();
  const sent = await asked(dependencies, toolArguments, { path: "/api/pulls/hold", doing: "holding", why });
  if ("refused" in sent) return sent.refused;
  const { url, key, reason, replaced, why: recorded } = sent.answer as HeldOnPurpose;
  return { text: `${url} (${key}) is ${replaced ? "still held, now" : "held on purpose,"} waiting for ${reason}: a draft with hold:board, not reviewed until release_pr. ${decisionWords(key, recorded)}` };
}

/** `release_pr(pull, why?, who?, confirm)` with `toolArguments`, over `dependencies`. */
async function releasePull(dependencies: HoldToolDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const sent = await asked(dependencies, toolArguments, { path: "/api/pulls/release", doing: "releasing", why: optionalText(toolArguments, "why") });
  if ("refused" in sent) return sent.refused;
  return { text: releasedText(sent.answer as Released) };
}

/** What the `board` answers the request of `path` with the call's `toolArguments` and `why`, or the refusal of a call without `confirm: true`, which would be `doing` it. */
async function asked({ board }: HoldToolDependencies, toolArguments: Arguments, { path, doing, why }: HoldAskOfBoard): Promise<BoardAnswered> {
  const pull = textArgument(toolArguments, "pull").trim();
  const who = optionalText(toolArguments, "who");
  const refused = confirmRefusal(toolArguments, `${doing} ${oneLine(pull, 80)}`);
  if (refused !== null) return { refused };
  return { answer: await board.send(path, { pull, ...(why !== undefined && { why }), ...(who !== undefined && { who }), confirm: true }, { accepts: true }) };
}

/** What the answer says of the decision `recorded` for the ticket `key`. PURE. */
const decisionWords = (key: string, recorded: Recorded): string =>
  ("heading" in recorded ? `Why is recorded in ${key}'s Decisions under "${recorded.heading}"` : `Why was NOT recorded in ${key}'s Decisions: ${recorded.notRecorded}`);

/** The answer for a release, as the board `answered` it: the holds it `ended`, what `stillHeld` it, and what became of the `comment`, the ask of the `arm` bot and the `review`. A pull request still held is never called released. PURE. */
function releasedText(answered: Released): string {
  const { heading, comment, arm, review } = answered;
  return `${holdsText(answered)} Recorded under "${heading}". Comment: ${comment}. Arm bot: ${arm}. Review: ${review}`;
}

/** What the answer says of the holds of the pull request at `url` of the ticket `key`: those `ended`, what `stillHeld` it and what ends that (`until`). A board before HEY-693 names no `ended`: its release was of a hold on purpose. PURE. */
function holdsText({ url, key, ended = ["its hold on purpose"], stillHeld, until }: Released): string {
  const from = ended.join(" and ") || "its hold on purpose";
  if (stillHeld === null) return `${url} (${key}) is released from ${from} and ready for review; nothing else holds it.`;
  const which = until === undefined ? "" : `, which ${until}`;
  return `Still held: ${stillHeld}${which}. ${url} (${key}): ${ended.length === 0 ? "no hold was ended" : `${from} ended`}.`;
}
