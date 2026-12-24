// @ts-check

/**
 * The review brief's rules: what a review round does with its own processes, with checks that have not started, and with a finding it cannot meet or a decision it disputes.
 */

import { DISPUTE_PHRASES } from "../round-limits/standoff-dispute.ts";

/**
 * How a review round waits on its own processes. It never waits on CI or on the review ({@link END_AT_PUSH}). A worker that ended its turn to wait on a process it started was read as a run that stopped: the Stop hook let the third stop through, the
 * agent went idle with no outcome, and the board parked the run mid-review (NBF-1463, 2026-10-16). So that wait is in the foreground.
 */
export const OWN_PROCESS_WAIT = `Wait on a process you started yourself, such as a build or a test run, in the foreground, with a blocking command, and keep each Bash call under 10 minutes. Never end your turn to wait for it, and never wait with \`run_in_background\` or a background task: the board reads a turn that ends without an outcome file as a run that stopped. The one background wait the brief allows is a Monitor on a process you started detached (with \`nohup\`, \`&\`, \`setsid\` or a unit), since such a process wakes you when it ends only if a Monitor is armed on its PID or its log, such as \`until ! kill -0 <pid>; do sleep 5; done\`: write \`working\` for it only while that Monitor runs, since a bare \`working\` for a detached process is refused.`;

/**
 * What a review round does when no check has started on its head commit (A11-89). GitHub runs no `pull_request` workflow on a pull request that
 * conflicts with its base, so a worker that waited for one parked as "CI never started" and asked a person to re-run CI, which a merge of the base
 * clears and a re-run cannot. It reads the merge state first.
 */
export const CHECKS_NOT_STARTED = `If you find that no check has started on your head commit, run \`gh pr view <url> --json mergeable,mergeStateStatus\` for each pull request first. GitHub runs no \`pull_request\` workflow on a pull request that conflicts with its base, so if it says CONFLICTING or DIRTY, merge the base branch in: \`git fetch\`, then \`git merge origin/<base>\` in its worktree. Never rebase, and never force-push. Resolve each conflict keeping both changes' intent, run the repository's own tests, typecheck and lint, push, and end the round at the push. Never write \`needs-human\`, and never ask a person to re-run CI, for checks that did not start while the pull request is CONFLICTING or DIRTY. If it says UNKNOWN, GitHub is still computing it: the board reads it again. Do not wait for checks that have not started or have not finished, and do not write \`needs-human\` for them: they are not on the escalation list, and the board watches them.`;

/**
 * What a feedback round does with a finding it cannot meet (HEY-83). On A11-583 the finding asked for records that no longer existed, and the worker ended its round with nothing pushed and nothing said. A review a reply can answer is still
 * disputed by one (A11-257); what no reply or change can settle is asked of the person's session, which keeps the run and wakes the same worker with the answer.
 */
export const UNMEETABLE_FINDING = "A finding you cannot meet is not a reason to end the round. That is one whose premise is false (it asks for something that does not exist or cannot be made), or one that is right about a problem you can only fix by departing from a decision of the plan or the ticket. "
  + "Raise it as a session ask: write a `working` outcome with an `until`, whose `waitingOn` is `[{ \"session\": \"<the finding quoted, the conflict, each option with what it means for the pull request, and the option you recommend>\", \"escalation\": \"contradicts\" }]`, and end your turn; the board wakes you with the answer. "
  + "A review that only asks for what a decision already rules out, or that you judge wrong, is still answered by the reply that disputes it. Never write `reviewed` while a finding is neither fixed and pushed nor answered with a reply.";

/**
 * What a round does with a review that requests changes against a decision (A11-257, which replaced A11-213's stop). A11-213 ended the round `needs-human` so the request reached a person; with the plan's decisions binding the reviewer too,
 * the worker makes no change for it, replies quoting the decision, and ends the round `reviewed`. That reply starts the reviewer's re-review of the same head (A11-156), which the decision now binds, and A11-213's flag for a
 * CHANGES_REQUESTED pull request left idle backs it up. A request it judges wrong on other grounds is answered with the evidence, and none of these ends in a stop that is not on the escalation list.
 */
export const DISPUTED_REVIEW = "When a review requests changes that go against the plan or the ticket's Decisions: make no change for it, reply on that pull request quoting the decision (the plan's line, or the ticket's Decisions entry with its heading), "
  + "and end the round `reviewed`. Your reply starts the reviewer's re-review of the same head, which that decision binds. A request you judge wrong on other grounds is answered with the evidence. End `needs-human` only for an item on the escalation list. "
  + `Start the line that disputes a decision with \`${DISPUTE_PHRASES[0]}\`, and the line that says the plan's own decision cannot be met, with the evidence, with \`${DISPUTE_PHRASES[1]}\`: if the reviewer is still not convinced at the same head, the board sends the dispute to the planner (where this machine has one), who can change a decision of the plan, and then back to you.`;

/** The line a round's `reviewed` condition carries for a review it disputed on a decision (A11-257): the reply is the answer, and the reviewer re-reviews the head. */
export const REVIEWED_DISPUTED = "A review you disputed on a decision counts as answered once your reply quoting the decision is on the pull request.";

/** What a round whose brief opens with a change of the Decisions is held to at its end (A11-305): a push, or a final message that quotes the new lines. The Stop hook refuses a `reviewed` that does neither. */
export const DECISIONS_REVIEWED = "The ticket's Decisions changed since your last round, so a `reviewed` with no push is allowed only when your final message quotes the new lines of the Decisions, word for word, and says why each pull request already meets them. Reply on each pull request with the same quote.";
