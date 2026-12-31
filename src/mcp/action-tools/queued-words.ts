/** What `queue` says the board recorded for each key. */
import { pullNumberOf } from "../../ticket-mode/board-view/steps/plan-steps/card-lines.ts";
import type { QueuedChoice } from "../../ticket-mode/queue/person-actions/queue-rechoose.types.ts";
import { phaseOf } from "./run-phase.ts";

/** The sentences for `choices`, as the board recorded them: the keys it added together (each group ends with `plannedNote`), then one for each key already on the board, which says whether its model changed, changes from its next round, stayed, or, for a finished run, which step it queued or why it queued none, and says when a ticket the board had filled is now a person's (HEY-632). `answer` is the board's queue, which says each run's phase. PURE. */
export function queuedWords(choices: readonly QueuedChoice[], plannedNote: string, answer: unknown): string {
  const said = (each: QueuedChoice): string => `${each.model} at ${each.effort} effort`;
  const added = choices.filter(({ outcome }) => outcome === "queued");
  const groups = [...new Set(added.map(said))].map((words) => `queued ${added.filter((each) => said(each) === words).map(({ key }) => key).join(", ")} on ${words}${plannedNote}`);
  return [...groups, ...choices.flatMap((each) => queuedAgainWords(each, phaseOf(answer, each.key)).map((words) => `${words}${each.takenOver === true ? TAKEN_OVER : ""}`))].join("; ");
}

/** What follows the sentence of a ticket the board had filled and a person's request took over. */
const TAKEN_OVER = "; the board had queued it, and it is now a person's ticket: it no longer waits its turn among the tickets the board queued";

/**
 * The model and effort a run was on before the request, or nothing when the run was not on one. PURE.
 * @param from the run's choice before the request
 */
const previousRunWords = (from: QueuedChoice["from"]): string => (from === undefined ? "" : `${from.model} at ${from.effort} effort`);

/** The sentence for one key that was already on the board, or none for a key `choice` says was added. `phase` is its run's phase after the request: "already queued" is said only of a run that is queued (HEY-106). PURE. */
function queuedAgainWords(choice: QueuedChoice, phase = "queued"): string[] {
  const { key, outcome, model, effort, from, step, why = "its run is finished; queue starts no finished run", remains } = choice;
  const was = previousRunWords(from);
  if (outcome === "changed") return [`${key} was queued on ${was}; now ${model} at ${effort}`];
  if (outcome === "next-round") return [`${key}'s current round is on ${was}; ${model} at ${effort} applies from its next round`];
  if (outcome === "next-step" && step === undefined && remains !== undefined) return [`${key}: ${remainsQueuedWords(choice)}`];
  if (outcome === "next-step") return [`${key}: ${step === undefined ? "the step that remains" : `step ${step.step} of ${step.of}`} queued on ${model} at ${effort} effort`];
  if (outcome === "finished") return [`${key} is finished, not queued: ${why}`];
  if (outcome !== "unchanged") return [];
  return [`${key} is already ${phase} on ${model} at ${effort} effort${choice.takenOver === true ? "" : "; nothing changed"}`];
}

/** What the run `choice` queued for what remains of a merged partial run says, with no step to name (HEY-225): the model and effort, the pull requests that merged, and the words of what remains. PURE. */
function remainsQueuedWords(choice: QueuedChoice): string {
  const { model, effort, merged = [], remains } = choice;
  return `what remains queued on ${model} at ${effort} effort${merged.length === 0 ? "" : ` (after ${merged.map(pullNumberOf).join(", ")})`}: ${remains}`;
}
