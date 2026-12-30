import { NOTE_JOIN, since } from "../../runs/runs-model.ts";

export const SHORT_HEAD = 7;

/**
 * How long ago an event was: "just now" inside the first minute, then "5 min ago".
 * @param at when the event happened, in milliseconds
 * @param now the time now, in milliseconds
 */
export const agoOf = (at: number, now: number): string => (now - at < 60_000 ? "just now" : `${since(at, now)} ago`);

export const joined = (...parts: readonly (string | null)[]): string => parts.filter((part): part is string => part !== null && part !== "").join(NOTE_JOIN);

/**
 * The model and effort a run was given, "sonnet/high", and after a comma how its plan was made ("plan first", "unattended plan"), as the boards' Queued and Started rows say it.
 * @param model the model the run was given, or empty when none
 * @param effort the effort the run was given, or empty when none
 * @param plan how the run's plan was made, or null when it is not said
 */
export function choiceOf(model: string, effort: string, plan: string | null): string | null {
  if (model === "") return plan;
  const choice = effort === "" ? model : `${model}/${effort}`;
  return plan === null ? choice : `${choice}, ${plan}`;
}
