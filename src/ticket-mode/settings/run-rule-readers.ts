/** The rules a worker's run obeys, read from the `tickets` block: the commands it may not run, its preflight commands, its review-comment matchers, its plugins and its terminal's address. */
import type { ReviewCommentMatcher } from "../../plugins/contracts/review-comments.types.ts";
import { DEFAULT_TIMEOUT_SECONDS, MAX_TIMEOUT_SECONDS } from "../pool/preflight.ts";
import type { Preflight } from "../pool/preflight.types.ts";
import type { DenyRule } from "./index.types.ts";
import type { DenyRuleFields } from "./run-rule-readers.types.ts";
import { TicketSettingsRefusalError } from "./settings-refusal.ts";
import { isObject, refuseUnlessRegularExpression } from "./value-readers.ts";

const DENY_RULE_SHAPE = "{ \"pattern\": \"<regular expression>\", \"reason\": \"<why>\" }";

const PREFLIGHT_SHAPE = `must be a list of { "name": "<shown on the board>", "run": "<a shell command that exits 0 when work may start>", "timeoutSeconds": "<optional, 1 to ${MAX_TIMEOUT_SECONDS}, ${DEFAULT_TIMEOUT_SECONDS} by default>" }`;

/** Whether `value` is a whole number of seconds a preflight command may be given. */
const isTimeLimit = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= MAX_TIMEOUT_SECONDS;

const REVIEW_COMMENT_SHAPE = "{ \"author\": \"<login>\", \"startsWith\": \"<text>\" }";

export function pluginList(value: unknown): readonly string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((name) => !(typeof name === "string" && /^[\w.-]+@[\w.-]+$/.test(name)))) {
    throw new TicketSettingsRefusalError("tickets.plugins", "must be a list of installed plugins as \"name@marketplace\", such as [\"nbl-ui@applied-ai\"]");
  }
  return Object.freeze([...value]);
}

/**
 * The live terminal's web address, read from `field`, or null when none is named.
 * @param value the setting as the host file holds it
 * @param field the setting's name, for the refusal
 */
export function terminalTemplate(value: unknown, field: string): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || !/^https?:\/\/[^\s]+$/.test(value) || !/\{(workspace|pane)\}/.test(value)) {
    throw new TicketSettingsRefusalError(field, "must be a web address that names the run's {workspace} or {pane}, such as \"http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal\"");
  }
  return value;
}

/**
 * `tickets.preflight`: a list of named shell commands, each of which must exit 0 before a run starts. Absent is none. Anything else is refused by name and place.
 * @param value the setting as the host file holds it
 */
export function preflightOf(value: unknown): readonly Preflight[] {
  if (value === undefined) return Object.freeze([]);
  if (!Array.isArray(value)) throw new TicketSettingsRefusalError("tickets.preflight", `${PREFLIGHT_SHAPE}, not ${JSON.stringify(value)}`);
  const names = new Set<string>();
  return Object.freeze(value.map((entry, index) => preflightEntryOf(entry, index, names)));
}

function preflightEntryOf(entry: unknown, index: number, names: Set<string>): Preflight {
  const at = `tickets.preflight[${index}]`;
  if (!isObject(entry)) throw new TicketSettingsRefusalError(at, `${PREFLIGHT_SHAPE}, not ${JSON.stringify(entry)}`);
  const { name, run, timeoutSeconds } = entry;
  const named = preflightNameOf(name, at, names);
  if (typeof run !== "string" || run.trim() === "") throw new TicketSettingsRefusalError(`${at}.run`, "must be a non-empty shell command");
  if (timeoutSeconds !== undefined && !isTimeLimit(timeoutSeconds)) {
    throw new TicketSettingsRefusalError(`${at}.timeoutSeconds`, `must be a whole number from 1 to ${MAX_TIMEOUT_SECONDS}, not ${JSON.stringify(timeoutSeconds)}`);
  }
  return Object.freeze({ name: named, run, timeoutSeconds: (timeoutSeconds as number | undefined) ?? DEFAULT_TIMEOUT_SECONDS });
}

function preflightNameOf(name: unknown, at: string, names: Set<string>): string {
  if (typeof name !== "string" || name.trim() === "") throw new TicketSettingsRefusalError(`${at}.name`, "must be a non-empty string, the name the board shows");
  if (names.has(name)) throw new TicketSettingsRefusalError(`${at}.name`, `\`${name}\` is named twice`);
  names.add(name);
  return name;
}

/**
 * `tickets.reviewComments`: a list of {@link REVIEW_COMMENT_SHAPE}, each with a login and a text that is not blank. Absent is none. Anything else is refused by name and place.
 * @param value the setting as the host file holds it
 */
export function reviewCommentsOf(value: unknown): readonly ReviewCommentMatcher[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new TicketSettingsRefusalError("tickets.reviewComments", `must be a list of ${REVIEW_COMMENT_SHAPE}, not ${JSON.stringify(value)}`);
  return Object.freeze(value.map((matcher: unknown, index) => {
    const field = `tickets.reviewComments[${index}]`;
    if (!isObject(matcher)) throw new TicketSettingsRefusalError(field, `must be ${REVIEW_COMMENT_SHAPE}`);
    if (typeof matcher.author !== "string" || matcher.author.trim() === "") throw new TicketSettingsRefusalError(`${field}.author`, "must be the login of the account that posts the review comment");
    if (typeof matcher.startsWith !== "string" || matcher.startsWith.trim() === "") throw new TicketSettingsRefusalError(`${field}.startsWith`, "must be the text the review comment's body starts with, not blank");
    return Object.freeze({ author: matcher.author.trim(), startsWith: matcher.startsWith.trim() });
  }));
}

export function denyRules(value: unknown): readonly DenyRule[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new TicketSettingsRefusalError("tickets.deny", `must be a list of ${DENY_RULE_SHAPE}`);
  return Object.freeze(value.map((rule: unknown, index) => denyRuleOf(rule, `tickets.deny[${index}]`)));
}

const isDenyRule = (candidate: unknown): candidate is DenyRuleFields => isObject(candidate) && typeof candidate.pattern === "string"
  && candidate.pattern !== "" && typeof candidate.reason === "string" && candidate.reason !== "";

function denyRuleOf(rule: unknown, field: string): DenyRule {
  if (!isDenyRule(rule)) {
    throw new TicketSettingsRefusalError(field, `must be ${DENY_RULE_SHAPE}`);
  }
  refuseUnlessRegularExpression(rule.pattern, `${field}.pattern`);
  return Object.freeze({ pattern: rule.pattern, reason: rule.reason });
}
