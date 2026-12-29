/**
 * The refusals of marking a pull request ready: the person's, except a review run's own approved pull requests, or a run's own, by URL.
 */
import { escapeRegExp } from "../../lib/text/escape-regexp.ts";
import { readyCallsOf } from "../shell-reading/git-commands.ts";
import type { ReadyCall } from "../shell-reading/git-commands.types.ts";
import type { ReadyAllowance } from "./ready-refusals.types.ts";
import type { Refusal } from "./refusal.types.ts";

/** The end of a `gh pr ready` that names no pull request: only white space follows it up to the end of the command or the next one. */
const NO_ARGUMENT = String.raw`(?!\s*(?:$|[\n;&|]))`;

/**
 * Marking a pull request ready is the person's, until they approve it on the board: then a review run may mark the pull requests they
 * approved, each named by its URL, and never undo one. On a machine with `tickets.drafts: false` (`ready`) there is no draft to approve, so a run may mark its OWN pull requests
 * ready (A11-358): the one of its branch, with no argument, and any it opened, by the URL its creating command printed (`opened`). A number or a branch names a pull request the hook cannot tie to the run, so it is refused.
 * @param approved the URLs of the pull requests the person approved for a review run
 */
export function readyRefusal(approved: readonly string[]): Refusal {
  const why = "marking a pull request ready is the person's, except a review run's own approved pull requests, by URL";
  return refusalOfReady({ pattern: readyPattern(approved, ""), why }, (call) => isOneOfAllowed(call, approved));
}

/** The `refusal` of each `gh pr ready` the command runs that `isAllowed` does not let through, and of its `pattern` in the text of a command the reader is not sure it followed (HEY-332). */
const refusalOfReady = (refusal: Refusal, isAllowed: ReadyAllowance): Refusal =>
  ({ ...refusal, holds: (command, { sure }) => readyCallsOf(command).some((call) => !isAllowed(call)) || (!sure && refusal.pattern.test(command)) });

/** Whether a call with these `operands` and `options` names one pull request, by one of the URLs `allowed`, and does not turn it back into a draft. */
function isOneOfAllowed({ operands, options }: ReadyCall, allowed: readonly string[]): boolean {
  return operands.length === 1 && allowed.includes(operands[0]) && options.every((option) => !option.startsWith("--undo"));
}

/** The text refusal of `gh pr ready` for any pull request but those whose URLs are `allowed`, and of `--undo` always. `unlessBare` is a lookahead that lets a command with no argument through. */
function readyPattern(allowed: readonly string[], unlessBare: string): RegExp {
  const named = allowed.length === 0 ? "" : String.raw`(?![^\n;&|]*(?:${allowed.map(escapeRegExp).join("|")})(?![\w/]))`;
  return new RegExp(String.raw`\bgh\s+pr\s+ready\b${unlessBare}${named}|\bgh\s+pr\s+ready\b[^\n;&|]*--undo\b`);
}

/**
 * {@link readyRefusal} on a machine with `tickets.drafts: false`: the pull requests the person approved and those the run `opened` may be marked ready by URL, and so may the one of the run's branch, named by no argument (A11-358).
 * @param approved the URLs of the pull requests the person approved
 * @param opened the URLs of the pull requests this run opened
 */
export function ownReadyRefusal(approved: readonly string[], opened: readonly string[]): Refusal {
  const allowed = [...approved, ...opened];
  const why = "marking a pull request ready is the person's, except the run's own: `gh pr ready` with no argument, or with the URL of a pull request this run opened; a number or a branch names none the hook can tie to the run";
  return refusalOfReady({ pattern: readyPattern(allowed, NO_ARGUMENT), why }, (call) => isBare(call) || isOneOfAllowed(call, allowed));
}

/** Whether a call with these `operands` and `options`, `fed` by no other program, names no pull request and no repository: it marks the one of the run's branch. */
function isBare({ operands, options, fed }: ReadyCall): boolean {
  return operands.length === 0 && !fed && options.every((option) => !/^(?:-R|--repo|--undo)/.test(option));
}


/**
 * A run never releases a hold on purpose (HEY-561): marking a held pull request ready is refused even when it is on the run's approved or opened list, and so is the form that names none while the run holds any. A record that
 * cannot be read refuses every one, since it cannot be said which are held.
 * @param held the URLs the run's record says are held
 * @param problem why the record cannot be read whole, or null
 */
export function heldReadyRefusal(held: readonly string[], problem: string | null): Refusal {
  const why = problem === null
    ? "a pull request held on purpose is released by the owner alone (release_pr): while a run holds one, `gh pr ready` names another pull request by its URL"
    : `the run's record of held pull requests cannot be read, so it cannot be said which pull request \`gh pr ready\` would release (${problem})`;
  const isReleasing = ({ operands }: ReadyCall): boolean => problem !== null || operands.length === 0 || operands.some((operand) => held.includes(operand));
  const pattern = /\bgh\s+pr\s+ready\b/;
  return { pattern, why, holds: (command, { sure }) => (held.length > 0 || problem !== null) && (readyCallsOf(command).some(isReleasing) || (!sure && pattern.test(command))) };
}
