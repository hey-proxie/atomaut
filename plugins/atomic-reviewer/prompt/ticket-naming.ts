// @ts-check
import type { ReviewClosing } from "../../../src/plugins/contracts/reviewer.types.ts";

/** What ends the sentence that gives the closing word (HEY-140): the word is worked out by the board, and a person's or the plan's decision on it outranks it. */
export const CLOSING_DEFERS = "The ticket's Decisions, and then the plan's decisions, come before this word: where one says how this pull request names its ticket, follow it, and do not raise this word against it.";

/**
 * Which word the pull request names its ticket with (A11-274), as the board worked it out: `Refs` on each pull request that is not the last to merge, and `Closes` on the last, as the chairman decided it for A11-253. Nothing when the
 * board gave no word, so the reviewer judges the word as before. Either word is said with {@link CLOSING_DEFERS}.
 * The reviewer cannot see the sibling pull requests, so the board works the word out for it.
 * @param closing the closing word the board worked out, or undefined when it gave none
 */
export function closingWords(closing: ReviewClosing | undefined): string {
  return closing === undefined ? "" : `${closing.word === "refs" ? refsWords(closing) : closesWords(closing)} ${CLOSING_DEFERS}`;
}

/**
 * What the reviewer is told of a `Refs` pull request of ticket `key`: why (the siblings still `open`, else its own `Partial:` line), and that it is not held to what that line leaves for later (HEY-140).
 * @param closing the ticket's closing word
 * @param closing.key the ticket's key
 * @param closing.open the sibling pull requests still open
 */
function refsWords({ key, open }: ReviewClosing): string {
  const why = open.length > 0
    ? `Other pull requests of this ticket are still open: ${open.join(", ")}. This one is not the last to merge, so \`Refs ${key}\` with a \`Partial:\` line is right.`
    : `This pull request's body says the ticket is not done (its \`Partial:\` line), so \`Refs ${key}\` with that line is right.`;
  return `${why} Do not ask for \`Closes ${key}\`. Do not block it for a Done-when line that its \`Partial:\` line leaves for later.`;
}

/**
 * What the reviewer is told of the last pull request of ticket `key` to merge, after the siblings `merged`.
 * @param closing the ticket's closing word
 * @param closing.key the ticket's key
 * @param closing.merged the sibling pull requests already merged
 */
function closesWords({ key, merged }: ReviewClosing): string {
  const why = merged.length > 0 ? `Every other pull request of this ticket has merged (${merged.join(", ")}), and this is the last step` : "No other pull request of this ticket is open, and this is the last step";
  return `${why}. It names the ticket \`Closes ${key}\`, with no \`Partial:\` line. \`Refs ${key}\` here is a finding.`;
}
