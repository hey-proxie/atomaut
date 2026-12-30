// @ts-check
/** An outcome accepted or refused, and the words a refusal names what the file wrote with. */
import type { Checked, CheckedOutcome } from "../outcome.types.ts";
import { type OutcomeKind, REASON_KEYS, STEP_KEY } from "./contract-fields.ts";
import type { OutcomeOfReason } from "./verdicts.types.ts";

/**
 * Whether a value is text with something in it: the shape every named string field must have.
 * @param value the value to test
 */
export const isNonEmpty = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/**
 * Whether a value is a JSON object, not a list, a string or null.
 * @param value the value to test
 */
export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether a value is a plan step's number: a whole number of 1 or more.
 * @param value the value to test
 */
export const isStepNumber = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 1;

/**
 * A refusal, with the problem the Stop hook names and the pool records. PURE.
 * @param problem what the worker must fix, as the Stop hook shows it
 */
export const refuse = (problem: string): Checked => ({ ok: false, problem });

/**
 * An accepted outcome that meets the contract exactly. PURE.
 * @param outcome the outcome the file wrote, read in full
 */
export const accept = (outcome: CheckedOutcome): Checked => ({ ok: true, exact: true, outcome });

/**
 * A `checked` or `needs-human`: a non-empty `reason` the file's contract names, beside the `edit` a kind may carry. PURE.
 * @param kind the kind the file named
 * @param object the fields the file wrote
 * @param outcome builds the outcome from the reason
 */
export function withReason(kind: OutcomeKind, object: Record<string, unknown>, outcome: OutcomeOfReason): Checked {
  const { reason } = object;
  return isNonEmpty(reason) ? accept(outcome(reason)) : refuse(`${kind} needs reason: a string, ${wroteInstead(object, "reason", REASON_KEYS)}`);
}

/**
 * What a file wrote where the contract wants `key`: the value it holds, or the keys it has beyond the contract's (`known`), or that it has none of
 * those. The contract's keys are never named as extra. PURE.
 * @param object the fields the file wrote
 * @param key the field the contract wants
 * @param known the fields the contract names
 */
export function wroteInstead(object: Record<string, unknown>, key: string, known: readonly string[]): string {
  if (Object.hasOwn(object, key)) return `you wrote ${wrote(object[key])}`;
  const extra = Object.keys(object).filter((name) => name !== "kind" && !known.includes(name));
  return extra.length > 0 ? `you wrote ${extra.join(", ")}` : `you wrote no ${key}`;
}

/**
 * What a value is, as a refusal names it: a list, a string, an empty string, or its type. PURE.
 * @param value the value a refusal names
 */
export function wrote(value: unknown): string {
  if (value === undefined) return "nothing";
  if (value === null) return "null";
  if (Array.isArray(value)) return value.length === 0 ? "an empty list" : "a list";
  if (typeof value === "string") return value.trim() === "" ? "an empty string" : "a string";
  if (typeof value === "object") return "an object";
  return `a ${typeof value}`;
}

/**
 * What a file with a `currentStep` that is no plan step's number is refused with: the number it wrote as written, or what else it wrote. PURE.
 * @param written the value the file wrote as its step
 */
export function stepProblem(written: unknown): string {
  const wroteAs = typeof written === "number" || typeof written === "string" ? JSON.stringify(written) : wrote(written);
  return `${STEP_KEY} needs a whole number of 1 or more, the number of the plan step you are on, you wrote ${wroteAs}`;
}
