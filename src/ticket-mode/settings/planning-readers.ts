/** The ticket planner's and writer's blocks, and the pattern that names a ticket's plan: each read with its shape, and refused by name when it is not that shape. */
import type { Setting } from "../providers/setting-reads.types.ts";
import type { Planner, Writer } from "./index.types.ts";
import type { RunCandidate } from "./planning-readers.types.ts";
import { TicketSettingsRefusalError } from "./settings-refusal.ts";
import { isObject, refuseUnlessRegularExpression, stateName, word } from "./value-readers.ts";

const PLANNER_SHAPE = "must be { \"run\": \"<the planning worker's instruction, naming {key} or {keys}, and {dir}>\", \"state\": \"<optional: the state a planned ticket moves to>\" }";

/**
 * Whether the planner plans the tickets queued together in one run: its instruction names `{keys}`. One that names only `{key}` plans each alone.
 * @param planner the planner, or null when the board plans none
 */
export const hasPlansInBatches = (planner: Planner | null): boolean => planner?.run.includes("{keys}") === true;

const WRITER_SHAPE = "must be { \"run\": \"<the ticket writer's instruction, naming {request} and {dir}>\", \"model\": \"<optional, opus>\", \"effort\": \"<optional, high>\" }";

export function planPattern(value: unknown): string | null {
  if (value === undefined) return null;
  const shape = String.raw`must be a regular expression that the name of a ticket's uploaded plan matches, such as "-plan-[^/]*\\.md$"`;
  if (typeof value !== "string" || value === "") throw new TicketSettingsRefusalError("tickets.plan", shape);
  refuseUnlessRegularExpression(value, "tickets.plan");
  return value;
}

/**
 * A planner needs the plan pattern, which is how the board knows which tickets already have a plan. This is the `planner` extension point's host key: whether
 * the skill it names is one a plugin provides is checked by `contractRows`, not here, so this reader asks only the shape. Its state is the
 * tracker's `plannedState`, read from its own key.
 * @param value the setting as the host file holds it
 * @param plan the plan pattern, or null when none is set
 * @param state the tracker's `plannedState` setting
 */
export function plannerOf(value: unknown, plan: string | null, state: Setting): Planner | null {
  if (value === undefined) return null;
  if (!isKeysRun(value)) {
    throw new TicketSettingsRefusalError("tickets.planner", PLANNER_SHAPE);
  }
  if (plan === null) throw new TicketSettingsRefusalError("tickets.planner", "needs tickets.plan, which says which tickets have a plan already");
  const planned = stateName(state.value, state.at);
  return Object.freeze({ run: value.run, state: planned });
}

const isKeysRun = (candidate: unknown): candidate is RunCandidate => isObject(candidate) && typeof candidate.run === "string"
  && /\{keys?\}/.test(candidate.run) && candidate.run.includes("{dir}");

/**
 * `tickets.writer`: the ticket writer's instruction names both `{request}` and `{dir}`; its model and effort are one word each. Absent is null. This is the
 * `writer` extension point's host key: the skill it names is checked against a plugin's contract by `contractRows` and the doctor, not here.
 * @param value the setting as the host file holds it
 */
export function writerOf(value: unknown): Writer | null {
  if (value === undefined) return null;
  if (!isRequestRun(value)) {
    throw new TicketSettingsRefusalError("tickets.writer", WRITER_SHAPE);
  }
  return Object.freeze({ run: value.run, model: word(value.model, "tickets.writer.model", "opus"), effort: word(value.effort, "tickets.writer.effort", "high") });
}

const isRequestRun = (candidate: unknown): candidate is RunCandidate => isObject(candidate) && typeof candidate.run === "string"
  && candidate.run.includes("{request}") && candidate.run.includes("{dir}");
