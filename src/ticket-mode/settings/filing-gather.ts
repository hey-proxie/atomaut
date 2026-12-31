// @ts-check
/** `tickets.filing.gather` (HEY-609): the kinds of finding a project answers by a rule, so the board gathers them and files none of them by itself. */
import type { GatherRule } from "./index.types.ts";
import { TicketSettingsRefusalError } from "./settings-refusal.ts";
import { isObject } from "./value-readers.ts";

const FIELD = "tickets.filing.gather";
const RULE_KEYS: ReadonlySet<string> = new Set(["name", "repository", "title", "description"]);
const PATTERN_KEYS = ["title", "description"] as const;

/**
 * The rules, or undefined when the host names none. A value that is not a list, a rule with an unknown key, no `name`, a repeated `name`, no `repository`, neither pattern or a pattern that does not compile is refused by name.
 * @param value the setting as the host file holds it
 */
export function gatherRulesOf(value: unknown): readonly GatherRule[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new TicketSettingsRefusalError(FIELD, `must be a list of rules, not ${JSON.stringify(value)}`);
  const rules = value.map(ruleOf);
  const repeated = rules.findIndex(({ name }, index) => rules.findIndex((rule) => rule.name === name) !== index);
  if (repeated !== -1) throw new TicketSettingsRefusalError(`${FIELD}[${repeated}].name`, `is another rule's name, ${JSON.stringify(rules[repeated].name)}: each is the heading of its findings`);
  return Object.freeze(rules);
}

/**
 * One rule of the list.
 * @param value the rule as the host file holds it
 * @param index where it stands in the list
 */
function ruleOf(value: unknown, index: number): GatherRule {
  const field = `${FIELD}[${index}]`;
  if (!isObject(value) || Object.keys(value).some((key) => !RULE_KEYS.has(key))) throw new TicketSettingsRefusalError(field, `must be { "name", "repository", "title", "description" }, not ${JSON.stringify(value)}`);
  const name = wordsOf(value.name, `${field}.name`);
  const repository = wordsOf(value.repository, `${field}.repository`);
  if (PATTERN_KEYS.every((key) => value[key] === undefined)) throw new TicketSettingsRefusalError(field, `must have a "title" or a "description" pattern, or it would gather every finding of ${repository}`);
  const patterns = PATTERN_KEYS.filter((key) => value[key] !== undefined).map((key) => [key, patternOf(value[key], `${field}.${key}`)]);
  return Object.freeze({ name, repository, ...Object.fromEntries(patterns) }) as GatherRule;
}

/**
 * A string that says something.
 * @param value the setting as the host file holds it
 * @param field the key it is refused by
 */
function wordsOf(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new TicketSettingsRefusalError(field, `must be a string that is not empty, not ${JSON.stringify(value)}`);
  return value;
}

/**
 * A regular expression as text.
 * @param value the setting as the host file holds it
 * @param field the key it is refused by
 */
function patternOf(value: unknown, field: string): string {
  const pattern = wordsOf(value, field);
  assertCompiles(pattern, field);
  return pattern;
}

/**
 * REFUSES `pattern` by `field` when it is no regular expression.
 * @param pattern a regular expression as text
 * @param field the key it is refused by
 */
function assertCompiles(pattern: string, field: string): void {
  try {
    new RegExp(pattern, "i");
  } catch (error) {
    throw new TicketSettingsRefusalError(field, `is not a regular expression: ${Error.isError(error) ? error.message : String(error)}`);
  }
}
