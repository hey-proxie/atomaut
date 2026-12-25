// @ts-check
/** The phrases a reply starts a line with to say it disputes a decision, or that the plan's own decision cannot be met. The worker's brief (`DISPUTED_REVIEW`) tells it to use them. */
export const DISPUTE_PHRASES = ["Disputes a decision:", "Plan cannot be met:"] as const;

/** The shortest line of a decision a reply must quote to count: a short line ("none", "yes") is in any text. */
const QUOTE_MIN_CHARS = 25;

const MARKDOWN_LEAD = /^[\s>*\-+#\d.)]+/;

/**
 * A line as it is compared: its list and quote marks and emphasis gone, its white space one space, lower case.
 * @param line the line to compare
 */
const plain = (line: string): string => line.replace(MARKDOWN_LEAD, "").replaceAll(/[*_`]/g, "").replaceAll(/\s+/g, " ").trim().toLowerCase();

/** The lines of `decisions` long enough to be quoted, as {@link plain} reads them. */
// eslint-disable-next-line unicorn/prefer-default-parameters -- null is a value of decisions too, and a default parameter only replaces undefined
const quotable = (decisions: string | null | undefined): string[] => (decisions ?? "").split("\n").map(plain).filter((line) => line.length >= QUOTE_MIN_CHARS);

/**
 * What of the worker's `replies` disputes a decision: the line it says so in, or the decision line it quotes, or null when it disputes none. `decisions` are the texts the decisions come from (the plan's, the ticket's). PURE.
 * A stand-off goes to the planner first when the reply disputes a decision in the plan or the ticket, or says the plan's own decision cannot be met. Anything else is a dispute about the code or the evidence, which the worker answers by changing them.
 * @param replies the worker's replies to the block
 * @param decisions the texts the decisions come from
 */
export function disputedDecision(replies: readonly string[], decisions: readonly (string | null | undefined)[]): string | null {
  const quoted = decisions.flatMap(quotable);
  for (const reply of replies) {
    const said = disputeIn(reply, quoted);
    if (said !== null) return said;
  }
  return null;
}

/**
 * The dispute a reply makes, as {@link disputedDecision} reads it: the line it says so in, or else the quoted decision line it contains, or null.
 * @param reply one of the worker's replies
 * @param quoted the decision lines long enough to be quoted, as {@link plain} reads them
 */
function disputeIn(reply: string, quoted: readonly string[]): string | null {
  const said = disputeLine(reply);
  if (said !== null) return said;
  const flat = plain(reply.replaceAll('\n', " "));
  return quoted.find((line) => flat.includes(line)) ?? null;
}

/**
 * The first line of `reply` that starts with one of {@link DISPUTE_PHRASES}, or null. PURE.
 * The worker's brief says how a reply says so, and the board reads it the same way.
 * @param reply one of the worker's replies
 */
function disputeLine(reply: string): string | null {
  const lines = reply.split("\n").map((line) => line.replace(/^[\s>*\-+]+/, "").replaceAll(/\*+/g, "").trim());
  return lines.find((line) => DISPUTE_PHRASES.some((phrase) => line.toLowerCase().startsWith(phrase.toLowerCase()))) ?? null;
}
