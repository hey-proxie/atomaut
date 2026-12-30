// @ts-check
/**
 * What the reviewer is told of a limit the pull request itself declares (HEY-302): #2603 was approved although its body listed four forms of a call that were no longer held, and the ticket's acceptance said they were held. The plugin
 * holds its own text, since it may not import core at run time, and `src/skills/row-review/SKILL.md` gives the same rule to the reviews that get no prompt of ours. `declared-gap-rule.test.ts` holds the two together.
 */

/** The sentence both this rule and the `row-review` skill say, word for word. */
export const DECLARED_GAP_FINDING = "One that contradicts a line is a finding and the verdict is `not convinced`, however well it is explained.";

/** What the reviewer makes of the faults a break check left out of its chosen set (HEY-575), which would else read as an exception. The `row-review` skill says it too. */
export const CHOSEN_SET_RULE = "Faults that a break check says it did not choose are no declared gap and no finding; a chosen fault that is not caught, or `NOT RUN`, is judged as before.";

/** What the reviewer makes of work that took longer than its ticket's time budget: sending it back cannot give the time back, and costs one more round. The `row-review` skill says it too. */
export const TIME_SPENT_RULE = "Time already spent over the ticket's time budget is no declared gap and no finding: note it in one line. A limit on anything else, such as captures, money or how long the product itself may take, is judged as before.";

/** What the reviewer does with every limit a pull request body states. */
export const DECLARED_GAP_RULE = "**Declared gaps**: read the pull request body for every limit, exception, \"does not\", \"not covered\" or \"left as it is\", in any section, \"Decisions made without a person\" included. "
  + "A clause with \"unless\", \"except\" or \"only\", and anything \"left out\" or \"skipped\", is an exception too, also at the end of a sentence about what was done: list it and compare it like the others. "
  + "Compare each, word for word, with each line of the ticket's Done-when and Acceptance. A line that says \"every\", \"all\" or \"any\" is contradicted by a single exception. "
  + `${DECLARED_GAP_FINDING} Quote both the body's words and the ticket's line. `
  + "Only a Decision on the ticket allows a gap, and one headed `Decisions (the planner, <date>)` counts like any other. The ticket's Problem, Wanted and other sections allow none: a line that says what is done or expected stands as written. On a ticket with no Done-when or Acceptance section, compare with each line that says what is expected or when it is done. It allows the gap when it names that line, or the same promise, and states the same exception in the same words; a gap wider than the Decision, or a different one, is still a finding. "
  + "The same promise repeated in the `.acceptance/` file is read as the Decision narrows it. A decision that is only in the plan, the body's explanation and a reply cannot allow a gap. "
  + "A limit that contradicts no line of the ticket is not a finding under this rule, and nor is what a `Partial:` line leaves for a later step. "
  + `${CHOSEN_SET_RULE} ${TIME_SPENT_RULE} `
  + "Show the comparison in your review, one line per limit: the body's words, the ticket's line quoted, and whether it contradicts it or is `allowed by` a Decision, quoted; write \"Declared gaps: none\" when the body states none. "
  + "In your Spec table, quote each acceptance line itself, not a paraphrase. "
  + "An acceptance line that starts \"After merge\", or stands under such a heading, is an After-merge line, and the post-merge rules below apply to it. "
  + "So is a line of either section that no branch can meet before merge, because it needs a published release, a person's own machine, or something else the worker cannot reach.";
