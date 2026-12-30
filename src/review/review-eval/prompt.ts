/**
 * The prompt the reviewer is asked.
 *
 * THE REVIEWER IS NOT TOLD THE ANSWER. The prompt carries no label, no merge state and no comment; a body that gives its own away would be a leak the set cannot show.
 */
import { contractOf } from "../../ticket-mode/brief-text/ticket-lines/done-when.ts";
import { decisionsOf } from "../../ticket-mode/decisions/ticket-decisions.ts";
import type { EvalDependencies } from "./evaluate.types.ts";
import type { PromptInputs } from "./prompt.types.ts";
import type { ReviewInputs } from "./review-inputs.types.ts";
import type { EvalPr } from "./sets.types.ts";

/**
 * The reviewer plugin's own words for `pr`, with the ticket's contract and Decisions as the board quotes them. Throws when the run was given no plugin to ask, so a set that measures them never runs without.
 * @param pr the case that is asked
 * @param inputs its recorded pull request and ticket
 * @param inputs.pull the pull request, for its head
 * @param inputs.row the ticket, for its contract and Decisions
 * @param dependencies what the run is given
 * @param dependencies.reviewerWords the plugin's words
 */
export function reviewerWordsFor(pr: EvalPr, { pull, row }: ReviewInputs, { reviewerWords }: EvalDependencies): string {
  if (reviewerWords === undefined) throw new Error("this set needs the reviewer's own words, and the run was given none");
  const decisions = decisionsOf(row.body);
  return reviewerWords({ number: pr.number, head: pull.headRefOid, doneWhen: contractOf(row.body), ...(decisions !== null && { decisions }) });
}

/**
 * The prompt a reviewer is given. It NAMES the skill (Codex runs one only when the prompt says so, and a `review-agent` skill of its own exists) AND THE FILE: a host where `host:install` has run offers its own `row-review` beside the
 * checkout's, and a run that reads that one measures the wrong text (HEY-302). It points at the other files and says nothing may be posted. It states no label.
 * @param inputs the paths of the files the reviewer reads, and the skill it follows
 */
export function reviewPrompt(inputs: PromptInputs): string {
  return [
    "Review a pull request with the `row-review` skill. This is an OFFLINE evaluation: post nothing, run no `gh` command and change nothing.",
    `- The skill to follow: ${inputs.skill}. Read all of it first. The host may hold another skill of the same name: do not use that one.`,
    `- The pull request (title and body): ${inputs.pullRequest}`,
    `- The row it closes (its Done-when, Change, Region and Acceptance are the spec): ${inputs.row}`,
    `- The diff, merge base to head: ${inputs.diff}`,
    "- The tree at the pull request's head is the current directory, read-only, a single-commit checkout with no history: search it with `git grep` or `grep -rn`.",
    ...closingLines(inputs.words),
  ].join("\n");
}

/** The last lines of the prompt, with the reviewer plugin's `words` before the verdict line when a set asks them. PURE. */
const closingLines = (words: string | undefined): string[] => [
  "The Acceptance command was not run and is not held against the pull request; read the tests it would run.",
  ...(words === undefined ? [] : [words]),
  "Finish with one last line, exactly `VERDICT: convinced` or `VERDICT: not convinced`, and nothing after it.",
];
