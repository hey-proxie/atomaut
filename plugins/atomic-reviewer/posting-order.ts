/**
 * How a reviewer posts its verdict, as every order says it (HEY-443): the file's form and the finished command. PURE.
 *
 * A restarted reviewer has no memory of its first review, so no order may lean on one: each carries the command with nothing left to fill in.
 */
import type { PostingFacts } from "./posting-order.types.ts";

/** Each word the verdict door takes, and the words the file's first line says for it. */
const VERDICTS = [["convinced", "convinced"], ["not-convinced", "not convinced"], ["needs-decision", "needs a decision"]] as const;

/** `word` as one shell argument, quoted only when it has to be. */
const shellWord = (word: string): string => (/^[\w./:@%+=,-]+$/.test(word) ? word : `'${word.replaceAll("'", String.raw`'\''`)}'`);

/**
 * The words that end a reviewer's order.
 *
 * @param facts the pull request, the reviewer's session, the door's path and the checkout's
 */
export function postingOrder(facts: PostingFacts): string {
  const file = `${facts.checkout}/review-verdict.md`;
  return [
    "Posting your verdict. This is the one way to post it, and it comes before anything the role file says about posting.",
    `Write it as Markdown, not JSON, to ${file}. Its first line is the verdict line, one of:`,
    verdictLines(facts),
    "Then run the one command for your verdict, as written:",
    commandLines(facts, file),
    "The review is not done until that command has run.",
  ].join("\n\n");
}

/** The first line of the verdict file, for each verdict: pull request `number` at `head`, by `session`. */
function verdictLines({ number, head, session }: PostingFacts): string {
  return VERDICTS.map(([, said]) => `**Review of #${number} at \`${head.slice(0, 8)}\`, by ${session}: ${said}.**`).join("\n");
}

/** The finished command that posts `file` for pull request `number` of `repository` through `door`, as `session`, for each verdict. */
function commandLines({ number, repository, session, door }: PostingFacts, file: string): string {
  const command = (word: string): string => `GH_REPO=${shellWord(repository)} A11Y_REVIEWER_SESSION=${shellWord(session)} ${shellWord(door)} ${number} ${word} ${shellWord(file)}`;
  return VERDICTS.map(([word]) => command(word)).join("\n");
}
