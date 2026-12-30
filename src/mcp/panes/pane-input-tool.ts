// @ts-check
/**
 * `atomaut mcp`'s pane_input (HEY-5): type into a run's terminal, to answer its dialog, message an idle agent or interrupt one.
 *
 * THE PERSON'S, NEVER A RUN'S. It drives a worker as the worker's terminal does, so it is one of the tools the ticket hook refuses to every run under any server name (`tool-names.ts`), the server does not start in a
 * run, and each call needs `confirm: true`. The board types, records and redacts (`pool-pane-input.ts`): this server sends exactly one of `text`, `keys` or `choice`, and answers what the board did and the screen after.
 */
import { MAX_PANE_KEYS, MAX_PANE_TEXT, PANE_KEYS } from "../../ticket-mode/pane-screen/pane-input-limits.ts";
import type { PaneTyped } from "../../ticket-mode/pane-screen/pool-pane-input.types.ts";
import { actionTool, DESTROYS } from "../action-tools/action-tool.ts";
import type { ActionDependencies } from "../action-tools/action-tool.types.ts";
import { newestLines } from "../cap.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { CONFIRM_SCHEMA, confirmRefusal, KEY_SCHEMA, keyArgument, objectSchema } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";

/** The three things that can be typed: a call names exactly one. */
const INPUTS = ["text", "keys", "choice"] as const;

/**
 * The pane_input tool.
 *
 * @param dependencies the board it types through
 */
export function paneInputTools(dependencies: ActionDependencies): Tool[] {
  return [
    actionTool({ name: "pane_input", title: "Type into a pane", annotations: DESTROYS, inputSchema: objectSchema({ key: KEY_SCHEMA,
      text: { type: "string", maxLength: MAX_PANE_TEXT, description: "one line, typed into the agent's prompt and submitted, such as continue or an instruction" },
      keys: { type: "array", items: { type: "string", enum: PANE_KEYS }, minItems: 1, maxItems: MAX_PANE_KEYS, description: "keys to press in order; [\"esc\"] interrupts a working agent" },
      choice: { type: ["string", "integer"], description: "one choice of the dialog the pane shows, by all its words or its first ones, such as \"Yes, I accept\", or by the number it is drawn with: the board moves to it and presses enter" },
      confirm: CONFIRM_SCHEMA }, ["key", "confirm"]),
    description: "For the person's own session only: type into the terminal of a run's agent, as they would in the run's terminal. Give exactly one of text, keys or choice. Use it to answer a dialog the pane shows (choice), "
      + "to message an agent idle at its prompt (text, such as \"continue\"; refused while the pane shows a dialog), or to interrupt one (keys: [\"esc\"]). Read the pane first with `pane`. The board records what was typed in its log and the run's, "
      + "with matches of the instance's leak patterns redacted, and answers the screen two seconds later. If the board does not answer, read the pane before you type again: it may have been typed. Needs confirm: true." }, (commandArguments) => paneInput(dependencies, commandArguments)),
  ];
}

/**
 * `pane_input(key, text | keys | choice, confirm)`: the board types it into the pane of the run of `key`.
 *
 * @param dependencies the board
 * @param commandArguments the call's arguments
 */
async function paneInput(dependencies: ActionDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  const key = keyArgument(commandArguments);
  const given = INPUTS.filter((name) => commandArguments[name] !== undefined);
  if (given.length !== 1) return { text: `refused: give exactly one of ${INPUTS.join(", ")}`, isError: true };
  const unconfirmed = confirmRefusal(commandArguments, `typing into ${key}'s pane`);
  if (unconfirmed !== null) return unconfirmed;
  const [name] = given;
  const typed = (await dependencies.board.send(`/api/queue/${encodeURIComponent(key)}/input`, { [name]: commandArguments[name] })) as PaneTyped;
  return { text: answerOf(typed) };
}

/**
 * What was typed, into which ticket's pane, and the screen after, its newest lines kept within the concise limit. PURE.
 *
 * @param typed the board's answer
 */
function answerOf(typed: PaneTyped): string {
  const { key, pane, sent, screen } = typed;
  const head = `typed ${sent} into ${key}'s pane ${pane}`;
  if (screen === null) return `${head}; the board could not read the screen after: read it with pane`;
  return newestLines(`${head}; the screen after:`, screen.trimEnd().split("\n"), { leftOut: (count) => `(${count} older lines left out: read the pane with pane)` });
}
