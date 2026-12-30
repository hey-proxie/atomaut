/**
 * The text a refusal to claim prints: the statement of an unanswered refusal with its caveats, and the two ways out that follow its reason.
 */
import { ANSWER_PREFIX } from "../../holds/waiting-condition.ts";
import type { RefusedRowAndReview } from "./held-row-remedies.types.ts";
import { CHANGES_REQUESTED } from "./review-dispute-reading.ts";

/**
 * The remedy for a pull request that proposes the row's commits but must not close the row, because its done-when needs a host install, a deploy or a measurement after the merge. It is the third way out because `decline` would orphan a green, reviewed pull request whose commits are already proposed.
 * It names both conditions, because a remedy whose second half is a secret is followed exactly and refused anyway. The field is a body line rather than a label or a branch name, because one label per row number rots the vocabulary. It is optional and unchecked, not required by the body checker, because a field the gate requires is a different row with a different blast radius.
 *
 * @param issueNumber the row's issue number
 */
export function deliversRemedy(issueNumber: number): string {
  return `\n  If a pull request ALREADY PROPOSES #${issueNumber}'s commits but must not auto-close it -- a `
    + "row whose done-when needs a host install, a deploy or a measurement after the run, so its body "
    + `correctly says \`Closes: none\` -- add a line reading \`Delivers: #${issueNumber}\` to THAT pull `
    + "request's body and this refusal lifts. It is honoured only while that pull request is open or "
    + `merged AND changes at least one path #${issueNumber}'s own \`## Region\` declares, so it states a `
    + "delivery rather than claiming one.";
}

/**
 * The fourth way out. It names the three conditions `waitingOn` reads, so a reader whose row waits on a machine run can tell which fact was wrong. A passed `Not-before:` is not offered as a remedy, because a remedy whose fine print is a secret is the same failure as one that does not work.
 *
 * @param issueNumber the row's issue number
 */
export function waitingRemedy(issueNumber: number): string {
  return `\n  If #${issueNumber} is genuinely WAITING on something no commit of yours can hasten -- a machine run, `
    + "a date, another row, an answer -- declare it and this refusal lifts: a `Not-before: YYYY-MM-DDTHH:MM:SSZ` "
    + "line still in the future, `gh issue edit " + issueNumber + " --add-blocked-by <row>` on an OPEN row, or an "
    + `\`${ANSWER_PREFIX}<session>\` label. It reads no such condition on #` + issueNumber + " now (a `Not-before:` that "
    + "has passed, or one that is malformed, is not one), so the row counts as work you can do today.";
}

export function unansweredRefusalStatement({ rowNumber, reviewNumber }: RefusedRowAndReview): string {
  return `#${rowNumber}'s pull request #${reviewNumber} carries an UNANSWERED REFUSAL: its `
    + `\`reviewDecision\` reads ${CHANGES_REQUESTED}, so a reviewer has asked for changes and nobody has `
    + "answered. That is work needing YOUR action rather than a row waiting on a reviewer, and B2 caps work "
    + "needing action -- not open pull requests (#2126). #989 is unchanged: one pull request AWAITING "
    + `REVIEW plus one new row is still legal.\n  Answer #${reviewNumber} -- push a commit of your own, and `
    + "have the verdict re-read -- before claiming another row. A commit YOU push after the verdict lifts "
    + "this refusal at once (#2254: answered and waiting on a re-read is awaiting review, which is legal); "
    + "a reply with no commit does not.\n";
}

export function unansweredRefusalCaveats({ rowNumber, reviewNumber }: RefusedRowAndReview): string {
  return "  A BOT MERGE DOES NOT LIFT THIS, and a guard keyed on the head would have been decorative: "
    + "`dismiss_stale_reviews` is false, so `reviewDecision` outlives every automatic `Merge branch "
    + "'main'` the freshness sweep makes. Measured on #2107, whose 10:37:46Z refusal at `dfe72936` survived "
    + "four such commits and the head move to `6541b1ee` with ZERO author commits.\n"
    + `  If two reviewers DISAGREE at #${reviewNumber}'s current head this refusal does not apply at all: `
    + `the claim proceeds and #${rowNumber} is labelled \`${ANSWER_PREFIX}ceo\` instead, because a guard `
    + "with no exit for a dispute converts a review disagreement into a stalled engineer.";
}
