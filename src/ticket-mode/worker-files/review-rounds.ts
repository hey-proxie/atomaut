// @ts-check

/**
 * The review rounds of a review brief: the round the board picks from its flags, each round's steps, and the conflict lines a feedback names.
 */

import { quoted } from "../brief-text/brief-common.ts";
import { END_AT_PUSH } from "../hook/ci-wait.ts";
import { DISPUTED_REVIEW, REVIEWED_DISPUTED } from "./review-brief-rules.ts";

/**
 * The feedback line for a pull request that conflicts with its base, as `pool.ts` writes it into a round's feedback. `CONFLICT_LINE` finds it there,
 * so a round whose feedback names a conflict is briefed to merge the base in first.
 * @param url the pull request's address
 * @param base the base branch it conflicts with, or null when it is not known
 */
export const conflictLine = (url: string, base: string | null): string => `${url} conflicts with its base branch ${base ?? "unknown"}.`;

export const CONFLICT_LINE = /conflicts with its base branch/;

/** One conflict sentence, as `conflictLine` writes it: the pull request's address, then its base branch. */
const CONFLICT_SENTENCE = /\S+ conflicts with its base branch \S+\./g;

/**
 * The conflict lines a text names, one per line, or null when it names none. PURE.
 * @param text the feedback text to search
 */
export function conflictsIn(text: string): string | null {
  const found = text.match(CONFLICT_SENTENCE);
  return found === null ? null : found.join("\n");
}

/** `answersReview` marks a round that answers a review: it is told what to do with a finding it cannot meet, and may end `working` to ask. */
export type Round = Readonly<{ title: string; opening: string; steps: string; reviewed: string; answersReview?: true }>;

/** What the review round dispatch reads: the `who` line, the round flags `standoff`, `asked` and `decisions`, the `feedback` and `conflict` the round answers and the `prReview` skill. */
type ReviewRoundBound = Readonly<{ who: string; standoff: boolean; feedback: string | undefined; asked: boolean; decisions: boolean; conflict: string | undefined; prReview: string | null; }>;

/**
 * The review round the flags pick: a stand-off round when `standoff` and there is `feedback`, the round a person asked for when `asked`, the decisions or
 * approved round when there is no `feedback`, and the feedback round otherwise. `who` is the worker line, `standoff`/`asked`/`decisions` the flags,
 * `feedback`/`conflict` what the round answers and `prReview` the review skill.
 */
export function reviewRoundOf({ who, standoff, feedback, asked, decisions, conflict, prReview }: ReviewRoundBound): Round {
  if (standoff && feedback !== undefined) return standoffWorkerRound(who, feedback, prReview);
  if (asked) return askedRound({ who, conflict, feedback, prReview });
  if (feedback === undefined) return decisions ? decisionsRound(who, prReview) : approvedRound(who, prReview);
  return answerRound({ who, why: `New feedback reached your pull requests after your last round, so the board started this round to answer it.\n\nThis started the round:\n\n${quoted(feedback)}`, merge: CONFLICT_LINE.test(feedback) ? MERGE_FIRST : null, prReview });
}

/**
 * The round the board started because the ticket's Decisions changed (A11-305), with no feedback to answer and nothing for a person to have asked: it makes each pull request meet the new lines, or says, quoting them, why it already does. The pull requests are
 * ready already, so it marks none ready; it is the feedback round's steps with the check against the Decisions first.
 * @param who the worker line, saying which conversation the worker is
 * @param prReview the pre-PR review skill the round runs before its push, or null for none
 */
function decisionsRound(who: string, prReview: string | null): Round {
  const first = "Read the new lines of the ticket's Decisions in the first section (when there is none, the Decisions in the ticket below), and check each pull request against them: its diff, its description and its tests. A decision a pull request does not meet is work: change the code with a test that fails without the change. A decision it already meets needs no change, but your final message must quote the new lines and say why.";
  return answerRound({ who, why: "The ticket's Decisions changed after your last round, so the board started this round. No new feedback reached the pull requests: the changed Decisions are what you answer.", merge: null, prReview, check: first, title: "decisions round" });
}

/**
 * The round a person started by approving the draft pull requests: mark them ready, answer what is on them, and end at the push.
 * @param who the worker line, saying which conversation the worker is
 * @param prReview the pre-PR review skill the round runs before its push, or null for none
 */
function approvedRound(who: string, prReview: string | null): Round {
  return {
    title: "review round",
    opening: `A person reviewed your draft pull requests and approved them. ${who} You are unattended again: nobody will answer a question, so decide, do the work, and end by writing the outcome file below.`,
    steps: approvedStepsText(prReview),
    reviewed: `Write \`reviewed\` once every pull request is ready and every finding that was on it is answered. The checks on your push and a second review are the board's to watch, not yours to wait for. ${REVIEWED_DISPUTED}`,
  };
}

function approvedStepsText(prReview: string | null): string {
  return `If a pull request conflicts with its base branch (\`gh pr view <its url> --json mergeable,mergeStateStatus\` says CONFLICTING or DIRTY), merge the base into your branch first, as step 1 of a feedback round says: never rebase, and never force-push.

1. Mark each pull request ready with \`gh pr ready <url>\`.
2. Read every review comment and every failed check that is on each pull request now. Do not wait for a check or the review that has not finished: the board watches them.
3. Fix each real finding in the worktree, with a test that fails without the fix where the finding is about behaviour. A finding you judge wrong is not fixed: say why in your reply instead. ${DISPUTED_REVIEW} Run the repository's checks on what you changed.
4. ${roundPushStep(prReview)}
5. Reply on each pull request with one comment: each finding, and what you did about it.
6. ${END_AT_PUSH}`;
}

/**
 * The step a round takes first when the feedback names a pull request that conflicts with its base: merge the base in, never rebase. A round the
 * feedback names no conflict in gets no such step, so its brief is what it was.
 */
const MERGE_FIRST = "The text above says a pull request conflicts with its base branch. Merge the base branch into your branch before anything else: `git fetch`, then `git merge origin/<base>` in the worktree of each such pull request. Never rebase, and never force-push. Resolve each conflict keeping both changes' intent, run the repository's own tests, typecheck and lint, and push. Say in your reply on that pull request which files conflicted and how each was resolved.";

/**
 * The commit-and-push step of a round. With the machine's pre-PR review skill named, the round reviews the whole diff after its last commit and before
 * it pushes, as step 5 of the brief does, so the hook's gate on a push is met (A11-86).
 * @param prReview the pre-PR review skill the round runs before its push, or null for none
 */
function roundPushStep(prReview: string | null): string {
  if (prReview === null) return "Commit with a conventional commit message, and push. Never force-push.";
  return `Commit with a conventional commit message. Then, BEFORE you push, review the whole diff of each pull request, base to head: call the Skill tool with \`${prReview}\`, fix every finding, re-run the repository's tests, typecheck and lint, and commit the fixes. The hook refuses a push until the skill has run since your last commit, so after you commit fixes run it again. Stop when a run finds nothing to change, then push. Never force-push. Say in your reply on each pull request what the review changed.`;
}

/**
 * A round that answers the feedback on pull requests that are ready already: one the board started on new feedback, or one a person asked for.
 * `why` says which, and what started it. `merge` is the step that merges a conflicting base in first, or null for a round with no conflict.
 * `prReview` is the skill the machine's review runs before the round's push, or null.
 * @param given the round's inputs, as one object
 * @param given.who the worker line, saying which conversation the worker is
 * @param given.why what started the round, quoted or stated in words
 * @param given.merge the step that merges a conflicting base in first, or null for a round with no conflict
 * @param given.prReview the pre-PR review skill the round runs before its push, or null for none
 * @param given.check the step that checks the Decisions first, or null for none
 * @param given.title the round's title in the brief, such as "feedback round"
 */
function answerRound({ who, why, merge, prReview, check = null, title = "feedback round" }: { who: string; why: string; merge: string | null; prReview: string | null; check?: string | null; title?: string }): Round {
  const [first, ...rest] = why.split("\n\n");
  return {
    title,
    opening: [`${first} ${who} You are unattended: nobody will answer a question, so decide, do the work, and end by writing the outcome file below.`, ...rest].join("\n\n"),
    steps: answerStepsText({ merge, check, prReview }),
    reviewed: `Write \`reviewed\` once every finding is answered and what it needed is pushed. The checks on your push are the board's to watch, not yours to wait for. ${REVIEWED_DISPUTED} A \`reviewed\` that pushes nothing and replies nothing on a pull request the reviewer still blocks is read as the round having stopped, and goes to a person.`,
    answersReview: true,
  };
}

function answerStepsText({ merge, check, prReview }: { merge: string | null; check: string | null; prReview: string | null }): string {
  const items = [
    "Read that feedback and everything else on each pull request since your last reply: its reviews, its conversation comments, its inline review comments and its failed checks. The pull requests are ready already: do not run `gh pr ready`.",
    `Fix each finding that is right in the worktree, with a test that fails without the fix where the finding is about behaviour. A finding you judge wrong is not fixed: answer it with the evidence instead. ${DISPUTED_REVIEW} Run the repository's checks on what you changed.`,
    roundPushStep(prReview),
    "Reply on each pull request with one comment: each finding, and what you did about it.",
    END_AT_PUSH,
  ];
  return [...(merge === null ? [] : [merge]), ...(check === null ? [] : [check]), ...items].map((item, index) => `${index + 1}. ${item}`).join("\n");
}

/**
 * The worker's round for a STAND-OFF (A11-290): the reviewer re-reviewed the head after the worker's reply and is still not convinced, and the planner has upheld the decision the reply disputed, or the reply disputed none. The worker must
 * meet the re-reviewer's reasons with a change: a push, or a change to the measurement or the evidence the description holds. A second reply with no change at the same head is refused by the Stop hook (`standoff-round.json`), so the only other way out is a
 * stop that names an item of the escalation list.
 * @param who the worker line, saying which conversation the worker is
 * @param feedback the stand-off's reasons, which the round answers
 * @param prReview the pre-PR review skill the round runs before its push, or null for none
 */
function standoffWorkerRound(who: string, feedback: string, prReview: string | null): Round {
  return {
    title: "stand-off round",
    opening: `The board started this round for a stand-off on your pull requests. ${who} You are unattended: nobody will answer a question, so decide, do the work, and end by writing the outcome file below.\n\n${quoted(feedback)}`,
    steps: standoffStepsText(prReview),
    reviewed: "Write `reviewed` only when each reason is met by a change: the head of each pull request has moved, or its description's measurement or evidence has changed. The checks on your push are the board's to watch, not yours to wait for. A `reviewed` that changes neither is refused. The only other end is `needs-human` that names an item of the escalation list.",
  };
}

function standoffStepsText(prReview: string | null): string {
  const items = [
    "Read the stand-off above: the review you answered, your reply, the re-reviewer's reasons, and what the planner decided when it did. Each reason is a finding you must meet.",
    "Meet each reason with a change in the worktree, with a test that fails without it where the reason is about behaviour: change the code, or redo the measurement or the evidence the reason names, and put the new figures in the pull request description. Do not reply again without a change: a second reply at the same head, with the description as it was, is refused by the Stop hook. Where you still judge a reason wrong, the evidence you change is how you show it. Run the repository's checks on what you changed.",
    roundPushStep(prReview),
    "Reply on each pull request with one comment: each reason, and what you changed for it.",
    END_AT_PUSH,
  ];
  return items.map((item, index) => `${index + 1}. ${item}`).join("\n");
}

/**
 * A round a person asked for. When the board handed the run back at its round cap for a conflict (`conflict`), the round says so. When its merge of the
 * blocker's branch conflicted before it started (`feedback`, A11-150), the round says that. Either way it merges the base in first, as a feedback round does;
 * any other asked round keeps the brief it had, with no merge step.
 * @param given the round's inputs, as one object
 * @param given.who the worker line, saying which conversation the worker is
 * @param given.conflict the conflict lines the board handed the run back for, when it did
 * @param given.feedback the merge conflict of the blocker's branch the round answers, when there is one
 * @param given.prReview the pre-PR review skill the round runs before its push, or null for none
 */
function askedRound({ who, conflict, feedback, prReview }: { who: string; conflict: string | undefined; feedback: string | undefined; prReview: string | null }): Round {
  const asked = "A person asked you to answer the current feedback on your pull requests: their reviews, comments and failing checks.";
  if (conflict !== undefined) return answerRound({ who, why: `${asked}\n\nThe board handed this run back because:\n\n${quoted(conflict)}`, merge: MERGE_FIRST, prReview });
  if (feedback !== undefined) return answerRound({ who, why: `${asked}\n\nThe merge of the blocker's branch into yours conflicted:\n\n${quoted(feedback)}`, merge: MERGE_FIRST, prReview });
  return answerRound({ who, why: asked, merge: null, prReview });
}
