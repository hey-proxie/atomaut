// @ts-check
import type { ToolAnswer } from "./protocol.types.ts";
import type { Arguments, OptionalCheck } from "./tool-arguments.types.ts";

/** A ticket's key as the board's routes take it: letters, digits, `_` and `-`, such as `A11-467`. */
const TICKET_KEY = /^[A-Za-z0-9_-]+$/;

/** The schema of an object tool input with `properties`, of which `required` must be given. */
export const objectSchema = (properties: Readonly<Record<string, unknown>>, required: readonly string[] = []) =>
  ({ type: "object", properties, ...(required.length === 0 ? {} : { required }), additionalProperties: false });

export const DETAIL_SCHEMA = {
  type: "boolean",
  description: "true answers the full record the board holds as JSON in place of the short summary; a record over 200 KB is trimmed to fit, and its `omitted` says how many items it dropped and how to read them",
} as const;
export const KEY_SCHEMA = { type: "string", description: "the ticket's key, such as A11-467" } as const;
export const WHO_SCHEMA = { type: "string", description: "the name the Decisions entry is headed with; the tracker's name for the key's person when left out" } as const;
export const CONFIRM_SCHEMA = { type: "boolean", description: "must be true: this changes work that is under way, so it is never done on a default" } as const;

/**
 * `toolArguments[name]` as a ticket key. THROWS when it is missing or not a key.
 * @param toolArguments the tool call's arguments
 * @param name the argument's name, key by default
 */
export const keyArgument = (toolArguments: Arguments, name = "key"): string => checkedKey(toolArguments[name], name);

/** `value` as a ticket key, named `name` in the refusal. THROWS when it is not a key. */
function checkedKey(value: unknown, name: string): string {
  if (typeof value !== "string" || !TICKET_KEY.test(value)) throw new Error(`${name} must be a ticket's key, such as A11-467`);
  return value;
}

/**
 * `toolArguments[name]` as a non-empty string. THROWS when it is missing or empty.
 * @param toolArguments the tool call's arguments
 * @param name the argument's name
 */
export function textArgument(toolArguments: Arguments, name: string): string {
  const value = toolArguments[name];
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${name} must be a non-empty string`);
  return value;
}

const isString = (value: unknown): value is string => typeof value === "string";
const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";

/**
 * `toolArguments[name]` as a string, or undefined when it is not given. THROWS when it is given and is not a string.
 * @param toolArguments the tool call's arguments
 * @param name the argument's name
 */
export const optionalText = (toolArguments: Arguments, name: string): string | undefined => optionalOf(toolArguments, name, { check: isString, what: "a string" });

/**
 * `toolArguments[name]` when it is given and is a `what` (by `check`), undefined when it is not given. THROWS when it is given and is not one.
 * @param toolArguments the tool call's arguments
 * @param name the argument's name
 */
function optionalOf<T>(toolArguments: Arguments, name: string, { check, what }: OptionalCheck<T>): T | undefined {
  const value = toolArguments[name];
  if (value === undefined) return undefined;
  if (!check(value)) throw new Error(`${name} must be ${what}`);
  return value;
}

/**
 * `toolArguments[name]` as true or false, or undefined when it is not given. THROWS when it is given and is neither.
 * @param toolArguments the tool call's arguments
 * @param name the argument's name
 */
export const optionalFlag = (toolArguments: Arguments, name: string): boolean | undefined => optionalOf(toolArguments, name, { check: isBoolean, what: "true or false" });

/**
 * `toolArguments[name]` as a whole number of at least 1, or undefined when it is not given. THROWS when it is given and is not one.
 * @param toolArguments the tool call's arguments
 * @param name the argument's name
 */
export const optionalPositive = (toolArguments: Arguments, name: string): number | undefined =>
  optionalOf(toolArguments, name, { check: (value): value is number => Number.isSafeInteger(value) && (value as number) >= 1, what: "a whole number of at least 1" });

/**
 * The refusal of an action that needs `confirm: true` and was not given it, or null when it was: one sentence for every tool that needs it. PURE.
 * @param toolArguments the tool call's arguments
 * @param what the action that needs confirm
 */
export function confirmRefusal(toolArguments: Arguments, what: string): ToolAnswer | null {
  return optionalFlag(toolArguments, "confirm") === true ? null : { text: `refused: ${what} needs confirm: true, so it is never done by a default or a guess`, isError: true };
}

/**
 * Whether the call asked for the full record.
 * @param toolArguments the tool call's arguments
 */
export const isDetailWanted = (toolArguments: Arguments): boolean => optionalFlag(toolArguments, "detail") === true;

/**
 * `toolArguments[name]` as a list of ticket keys, at least one. THROWS when it is not.
 * @param toolArguments the tool call's arguments
 * @param name the argument's name
 */
export function keysArgument(toolArguments: Arguments, name = "keys"): string[] {
  const value = toolArguments[name];
  if (!Array.isArray(value) || value.length === 0) throw new Error(`${name} must be a list of one or more ticket keys`);
  return value.map((key: unknown, index) => checkedKey(key, `${name}[${index}]`));
}

/**
 * The schema of a time argument: an ISO time, or a duration back from now.
 * @param what the argument the time is for
 */
export const timeSchema = (what: string) => ({ type: "string", description: `${what}: an ISO time, or a duration back from now such as 30m, 2h or 1d` }) as const;

/**
 * A time `toolArguments[name]` names: an ISO time, or a duration back from `now` such as `30m`, `2h` or `1d`; undefined when it is not given. THROWS a sentence for anything else. PURE.
 * @param toolArguments the tool call's arguments
 * @param name the argument's name
 */
export function timeArgument(toolArguments: Arguments, name: string, now: number): number | undefined {
  const value = optionalText(toolArguments, name);
  if (value === undefined) return undefined;
  const span = /^(\d+)\s*(m|min|h|d)$/.exec(value.trim());
  if (span !== null) {
    const unit = { m: 60_000, min: 60_000, h: 3_600_000, d: 86_400_000 }[span[2] as "m" | "min" | "h" | "d"];
    return now - Number(span[1]) * unit;
  }
  const at = Date.parse(value);
  if (Number.isNaN(at)) throw new TypeError(`${name} must be an ISO time, such as 2026-12-04T18:00:00Z, or a duration back from now, such as 30m, 2h or 1d`);
  return at;
}
