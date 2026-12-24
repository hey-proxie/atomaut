#!/usr/bin/env node
// @ts-check
import { notBeforeDate } from "../holds/waiting-condition.ts";

/**
 * The three named waiting-language patterns, case-insensitive, illustrative wording rather than a required exact
 * regex (the row's own words). Each is scoped narrowly enough that ordinary prose using the same words
 * without a blocking sense does not trip it -- "wait" alone, or "after" alone, is not enough. Bare "blocked"
 * is not enough either, since it can describe a moment that already passed.
 */
const WAITING_LANGUAGE_PATTERNS = [
  /\bwaits?\s+(?:for|on)\b/i,
  /\bblocked\s+by\b/i,
  /\bafter\b[^.\n]{0,60}\b(?:publish(?:es|ed|ing)?|lands?|landing|merges?|merging|merged)\b/i,
];

/** The two flags `gh issue create` and `gh issue edit` read for a native dependency edge. */
const NATIVE_BLOCKER_FLAGS = ["--blocked-by", "--blocking"];

/**
 * THE VERDICT, PURE -- a warning string when `body` reads as waiting on something in prose and neither a
 * `## Not-before:` field nor a valued `--blocked-by`/`--blocking` flag in `argv` (either spelling) gives
 * that wait a machine-readable form; `null` otherwise.
 * It warns and never refuses: English is not reliably parseable, and a refusal on a pattern match would block correct filings.
 * The failure it guards against is silence, which a warning line ends without taking the decision away.
 * A body with a `## Not-before:` field is never warned, since that field is the machine-readable form of a date wait;
 * `notBeforeDate` from waiting-condition.ts is the one reader of it, so it is imported, not copied.
 * @param body the row's body text, as it is about to be filed
 * @param argv the arguments of the filing command, as this invocation sends them
 */
export function waitingLanguageWarning(body: string, argv: string[]): string | null {
  if (!WAITING_LANGUAGE_PATTERNS.some((pattern) => pattern.test(body))) return null;
  if (notBeforeDate(body) !== null) return null;
  if (declaresNativeBlocker(argv)) return null;
  return "WARNING -- this row's body reads as waiting on something, but the filing declares no native "
    + "blocking link. A sentence saying a row waits is not something anything else can act on -- if this "
    + "row waits on ANOTHER ROW, refile with `--blocked-by=#N` (or add it after with `gh issue edit "
    + "--add-blocked-by`); if it waits on a DATE, add a `## Not-before: YYYY-MM-DD` line to the body. If "
    + "the prose is not actually a wait -- just discussing blockers, not stating one -- nothing to do.";
}

/**
 * Does `argv` declare a native blocking relationship for THIS filing? A body that waits in prose but
 * whose filing also carries one of these is not the gap this row is about: the wait is already recorded
 * in a form a machine can evaluate, alongside the sentence that explains it.
 * `gh` takes both `--blocked-by=N` and `--blocked-by N`, so both spellings are read.
 * The value is what is checked: a trailing bare `--blocked-by`, or an empty `--blocked-by=`, declares nothing and still warns.
 * A row cannot yet have a blockedBy edge of its own at filing time, so what stands in for it here is whether `argv` declares one.
 * @param argv the arguments of the filing command, as this invocation sends them
 */
function declaresNativeBlocker(argv: string[]): boolean {
  const args = argv ?? [];
  return args.some((arg, index) => NATIVE_BLOCKER_FLAGS.some((flag) =>
    (arg.startsWith(`${flag}=`) && arg.length > `${flag}=`.length)
    || (arg === flag && (args[index + 1] ?? "").length > 0)));
}
