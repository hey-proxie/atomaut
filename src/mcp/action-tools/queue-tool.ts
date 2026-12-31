/** `queue`: which tickets to queue, and on which model and effort. */
import type { QueuedChoice } from "../../ticket-mode/queue/person-actions/queue-rechoose.types.ts";
import { readConfig } from "../board/board-reads.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { KEY_SCHEMA, keysArgument, objectSchema, optionalFlag, optionalText } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import { actionTool,CHANGES } from "./action-tool.ts";
import type { ActionDependencies } from "./action-tool.types.ts";
import type { ModelAndEffort, NamedModelAndEffort, QueueAnswerChoices } from "./queue-tool.types.ts";
import { queuedWords } from "./queued-words.ts";
import { phaseAfter } from "./run-phase.ts";

export function queueTool(dependencies: ActionDependencies): Tool {
  return actionTool({ name: "queue", title: "Queue tickets", annotations: CHANGES,
    inputSchema: objectSchema({ keys: { type: "array", items: KEY_SCHEMA, minItems: 1 }, model: { type: "string", description: "the model; the person's saved choice when left out" },
      effort: { type: "string", description: "the effort; the person's saved choice when left out" }, plan: { type: "boolean", description: "plan unplanned tickets first, as the page does (default true)" } }, ["keys"]),
    description: "Queue tickets on the board as the page's Queue does, on the person's saved model and effort unless named. A ticket already on the board is queued again on the model and effort named (with neither named it keeps its own): a queued one changes now, a running one from its next round, "
      + "and the answer says which, from what the board recorded. A ticket the board had queued by itself becomes a person's, and waits its turn among the board's own no longer. A finished run whose partial pull requests merged and left a plan step has that step queued, and one with none left is not queued, and the answer says why. The board refuses a ticket another instance holds, and says why." }, (toolArguments) => queueTickets(dependencies, toolArguments));
}

/**
 * `queue(keys, model?, effort?, plan?)`: queue tickets as the page's Queue does, on the person's saved choice unless named; a ticket already on the board is queued again on it, unless neither is named: the saved choice is for new tickets, and one already there keeps its own (A11-543).
 * @param dependencies the board the tools call
 * @param toolArguments the call's arguments
 */
async function queueTickets(dependencies: ActionDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const keys = keysArgument(toolArguments);
  const named = { model: optionalText(toolArguments, "model"), effort: optionalText(toolArguments, "effort") };
  const choice = await choiceFor(dependencies, named);
  const plan = optionalFlag(toolArguments, "plan") ?? true;
  const isKeepExisting = named.model === undefined && named.effort === undefined;
  const queue = await dependencies.board.send("/api/queue", { keys, model: choice.model, effort: choice.effort, plan, ...(isKeepExisting && { keepExisting: isKeepExisting }) }, { accepts: true });
  const choices = queuedChoices(queue);
  if (choices === null) return { text: `the board did not say what it recorded for ${keys.join(", ")}; read ticket(<key>, detail) to check${keys.map((key) => phaseAfter(queue, key)).join("")}` };
  return { text: `${queuedWords(choices, plan ? ", planned first where unplanned" : "", queue)}${choices.map(({ key }) => phaseAfter(queue, key)).join("")}` };
}

/** What the board's `answer` to a queue says it recorded for each key, or null when it says none (an older board): the tool's answer is read from it, never filled in from the request. PURE. */
function queuedChoices(answer: unknown): readonly QueuedChoice[] | null {
  const choices = (answer as QueueAnswerChoices | undefined)?.choices;
  return Array.isArray(choices) && choices.length > 0 ? (choices as readonly QueuedChoice[]) : null;
}

/**
 * The model and effort to queue on: each as named, else the person's saved choice, which is read only when one is not named.
 * @param dependencies the board the tools call
 * @param named the model and effort the call names, each if given
 */
async function choiceFor(dependencies: ActionDependencies, named: NamedModelAndEffort): Promise<ModelAndEffort> {
  if (named.model !== undefined && named.effort !== undefined) return { model: named.model, effort: named.effort };
  const { choice: saved } = await readConfig(dependencies.board);
  return { model: named.model ?? saved.model, effort: named.effort ?? saved.effort };
}
