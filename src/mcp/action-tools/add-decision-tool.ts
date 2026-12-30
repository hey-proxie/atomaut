/** `add_decision`: record a person's decision in the ticket. */
import type { DecisionWritten } from "../../ticket-mode/decisions/decision-route.types.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { KEY_SCHEMA, keyArgument, objectSchema, optionalText, textArgument } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import { actionTool,CHANGES } from "./action-tool.ts";
import type { ActionDependencies } from "./action-tool.types.ts";

export function addDecisionTool(dependencies: ActionDependencies): Tool {
  return actionTool({ name: "add_decision", title: "Record a decision", annotations: CHANGES,
    inputSchema: objectSchema({ key: KEY_SCHEMA, text: { type: "string", description: "the person's decision, as they gave it (at most 4000 characters)" },
      who: { type: "string", description: "the name the entry is headed with; the tracker's name for the key's person when left out" } }, ["key", "text"]),
    description: "Append a person's decision to the ticket's Decisions section through the board's tracker, so it is recorded in the ticket before anything acts on it. Needs no run on the board; "
      + "a run whose pull requests are open is started on a round that answers it. Then retry or respond to act on it. A run with a merged plan step keeps its plan when only a decision is added and starts its next step on it; "
      + "start the text with `Re-plan` (such as `Re-plan: drop step 3`) to have the plan written again." }, (toolArguments) => addDecision(dependencies, toolArguments));
}

/**
 * `add_decision(key, text, who?)`: append a person's decision to the ticket's Decisions through the board's tracker, so it is recorded in the ticket first; the same decision twice in a row is written once.
 * @param dependencies the board the tools call
 * @param toolArguments the call's arguments
 */
async function addDecision(dependencies: ActionDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const key = keyArgument(toolArguments);
  const text = textArgument(toolArguments, "text");
  const who = optionalText(toolArguments, "who");
  const written = (await dependencies.board.send(`/api/queue/${encodeURIComponent(key)}/decision`, { text, ...(who !== undefined && { who }) }, { accepts: true })) as Partial<DecisionWritten>;
  const under = written.heading === undefined ? "" : ` under "${written.heading}"`;
  return { text: written.added === false ? `${key}'s Decisions already end with that decision${under}: nothing was written again` : `recorded the decision in ${key}'s Decisions${under}` };
}
