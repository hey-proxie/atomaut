/**
 * The saved model and effort choice: the rule each part is held to, the route that changes it, and the file it is written to.
 */
import { renameSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { type RunChoice } from "../queue/queue-entries-and-outcomes.ts";
import { EFFORTS, MODELS } from "../settings-view/settings-read.ts";
import type { Json } from "../board-routes/local-http.ts";
import { readChoice, type SavedChoice } from "../read-routes.ts";
import type { Board } from "./board-types.types.ts";

/**
 * A rule that also accepts "", which clears the part: the host file's value is in force again.
 *
 * @param check the rule a non-empty value is held to
 */
const clearable = (check: (value: string) => void) => (value: string) => { if (value !== "") check(value); };

/** Each part of the saved choice, with the rule its value is held to. The writer's parts may be cleared. */
const CHOICE_PARTS: Readonly<Record<keyof SavedChoice, (value: string) => void>> = {
  model: checkModel, effort: checkEffort, planModel: checkModel, planEffort: checkEffort,
  writerModel: clearable(checkModel), writerEffort: clearable(checkEffort),
};

/** What `/api/choice` answers: the choice as saved. */
export type ChoiceView = Readonly<{ choice: SavedChoice }>;

/**
 * The saved choice with the parts the request names changed. Only the part named is changed, so two pages open at once cannot undo each other's other half.
 *
 * @param board the board the choice is saved on
 * @param body the request as the route was sent it
 */
export async function choiceRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { deps } = board;
  const change = validChange(body, ["model", "effort", "planModel", "planEffort", "writerModel", "writerEffort"]);
  if (Object.keys(change).length === 0) throw new Error("name a model or an effort to change");
  const choice = applyChange(readChoice(deps.choicePath), change);
  writeChoice(deps.choicePath, choice);
  const view: ChoiceView = { choice };
  return [200, view];
}

/**
 * A change to a run's model or effort, or to the settings', names only what it changes, and each part is held to the rules queueing uses.
 *
 * @param body the request's body, which names the parts it changes
 * @param parts the parts this change may name: a queued run has no planning choice of its own to change
 */
export function validChange<P extends keyof SavedChoice>(body: Json, parts: readonly P[]): Partial<Pick<SavedChoice, P>> {
  const named = parts.filter((part) => body[part] !== undefined).map((part) => [part, String(body[part])] as const);
  for (const [part, value] of named) CHOICE_PARTS[part](value);
  return Object.fromEntries(named) as Partial<Pick<SavedChoice, P>>;
}

/**
 * The choice with `change` made to it. A writer part changed to "" is cleared, so the file names no value for it again.
 *
 * @param choice the saved choice before the change
 * @param change the parts to change, each with its new value
 */
function applyChange(choice: SavedChoice, change: Partial<SavedChoice>): SavedChoice {
  const { writerModel, writerEffort, ...kept } = { ...choice, ...change };
  return { ...kept, ...(writerModel ? { writerModel } : {}), ...(writerEffort ? { writerEffort } : {}) };
}

/**
 * Written beside the file and renamed over it, so the request thread, which reads it for `/api/config`, never reads half of it.
 *
 * @param path the saved choice's file
 * @param choice the choice to save
 */
function writeChoice(path: string, choice: SavedChoice): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.next`, `${JSON.stringify(choice)}\n`);
  renameSync(`${path}.next`, path);
}

export function validRunChoice(body: Json): RunChoice {
  const model = String(body.model ?? "");
  const effort = String(body.effort ?? "");
  checkModel(model);
  checkEffort(effort);
  return { model, effort };
}

function checkEffort(effort: string): void {
  if (!EFFORTS.includes(effort)) throw new Error(`effort must be one of ${EFFORTS.join(", ")}`);
}

function checkModel(model: string): void {
  if (!MODELS.includes(model)) throw new Error(`model must be one of ${MODELS.join(", ")}`);
}
