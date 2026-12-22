/**
 * Split out of `src/ticket-mode/worker-files.ts` so every part stays within 500 lines (max-lines burndown, module 51 declarations).,Moved: ASKED_FILE, CHECKS_NOT_STARTED, CONFLICT_LINE, DECISIONS_REVIEWED, DENY_FILE, FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE, MERGE_FIRST, MODE_TEXT, OPENED_FILE, OWN_PROCESS_WAIT, PROPOSE_EDIT, PR_REVIEW_FILE, PR_REVIEW_LOG_FILE, PUBLISH_FILE, READY_FILE, RELEASED_BY, REVIEWED_DISPUTED, REVIEW_FILE, ReviewRoundBound, Round, STALE_OUTCOME_FILE, STEP_NOTES, STOP_ACTIVE_FILE, STOP_COUNT_FILE, TALK_FILE, UNMEETABLE_FINDING, WAITING_FILE, WORKER_DECISIONS, WORKING_OR_NEEDS_HUMAN, WORKING_STOP_FILE, WRITER_FILE, answerRound, approvedRound, askedRound, conflictLine, decisionsRound, draftPullRequestStep, hostFileSettings, machineNotes, plannedText, readyPullRequestStep, releasedWaitText, reviewBriefText, reviewRoundOf, stackLine, stackText, standoffWorkerRound, talkPrompt, workerFlags, writerTools. The reasoning each declaration carries moved with it.
 */
// @ts-check

import type { StackBase } from "./board-view/pull-status-and-notes.ts";
import type { OverlapStackRecord } from "./board-view/overlap-stack.ts";
import { HOST_FILE_ENV } from "./jobserver/ticket-state-dir.ts";
import type { PullRequest } from "./queue/queue-entries-and-outcomes.ts";
import type { TicketWriterMode } from "./queue/writer-modes.ts";
import { type Keywords, type Ticket } from "./source.ts";
import type { TrackerWriting } from "../plugins/contracts/tracker.ts";
import { OUTCOME_FILE, outcomeExamples } from "./outcome.ts";
import { ESCALATION_RULE } from "./escalation.ts";
import { heldText } from "./ci-spend/rules.ts";
import { END_AT_PUSH } from "./ci-wait.ts";
import { EVIDENCE_BUDGET_RULE } from "./evidence-budget.ts";
import { RELAY_DECISION, TICKET_DECISIONS } from "./brief-decisions.ts";
import { LIVE_CHECK_RULE, SCOPE_RULE } from "./brief-scope.ts";
import { connectorsText, MISSING_SKILL, quoted, STALLING_COMMANDS } from "./brief-common.ts";
import { decisionsChange, decisionsChangedSection } from "./decisions-change.ts";
import { readLine } from "./brief-ticket-text.ts";
import type { ReleasedWait } from "./queue/queue-blocker-wait.ts";
import type { TicketRead } from "./ticket-read.ts";
import {
  DISPUTED_REVIEW, PLAN_DEVIATION, changedText, openPullRequestStep, overlapText, replacedText,
  roundPushStep,
} from "./worker-files-m1.ts";

/**
 * Beside the outcome file once a person answers a parked run or talks to a finished one: the time (ms) the outcome it parked on was final. The stop
 * hook judges an outcome written at or before it as no outcome, so the worker writes a new one. Nothing is moved (A11-152).
 */
export const STALE_OUTCOME_FILE = "outcome-stale-before";

/**
 * Beside the outcome file while a stop hook reads it: the time (ms) the stop began, written by the hook and removed when it ends. The board does not
 * move the outcome while it is fresh (A11-152).
 */
export const STOP_ACTIVE_FILE = "stop-active";

/** The stop hook's count of refused stops in a row, beside the outcome file. */
export const STOP_COUNT_FILE = "stop-refusals";

/**
 * Beside a planning run's outcome file: the pull requests its brief listed as needing a line in the plan's `## What the blockers found` section, per ticket (A11-207). The board writes it from the
 * same list as the brief, and the stop hook checks the plan against it before the planner ends. No worker may write it.
 */
export const FINDINGS_GIVEN_FILE = "findings-given.json";

/**
 * Beside a planning run's outcome file: written by the stop hook when it asked the planner, once, to add the lines its plan missed (A11-207). Its presence ends the retry, and the settle step reads it to
 * say on the card that the retry was made. The board removes it when it prepares a run. No worker may write it.
 */
export const FINDINGS_RETRIED_FILE = "findings-retried.json";

/**
 * The time of the `working` outcome the stop hook last let a stop through on, beside the outcome file. A later stop on that same file is a turn
 * its background work woke and that ended without saying how the run stands, so the hook asks for a new outcome.
 */
export const WORKING_STOP_FILE = "working-stop";

/** The host file's `tickets.deny`, copied beside the outcome file, where the PreToolUse hook reads it. */
export const DENY_FILE = "deny.json";

/**
 * Present beside the outcome file while the run is a REVIEW RUN, one a person started by approving its pull requests. It lets the PreToolUse
 * hook allow `gh pr ready`, which only that person's approval makes the worker's to run.
 */
export const REVIEW_FILE = "review-run";

/**
 * Present beside a PUBLISH RUN's outcome file, written by the board: the connector tool names it may call, as `{ "connectors": [...] }`. It lets
 * the PreToolUse hook allow the publisher plugin's skill and those connectors, which only a person's Publish makes a run's to use.
 */
export const PUBLISH_FILE = "publish-run";

/**
 * Present beside the outcome file of a NEW-TICKET run (A11-94), written by the board: it lets the PreToolUse hook allow the read-only connector tools
 * `tickets.connectors` names, and no other connector, since the run may only read the tracker and never create a ticket.
 */
export const WRITER_FILE = "writer-run";

/**
 * Present beside the outcome file of a TALK SESSION (A11-257), written by the board: a person has opened the run's terminal and is in it. The stop hook does not refuse the session's `needs-human` for naming no item of the
 * escalation list, because that outcome only says the agent waits for the person. No worker may write it.
 */
export const TALK_FILE = "talk-run";

/**
 * The tracker tools a new-ticket run may call to file its ticket and attach its plan, which the board grants by name in the writer's mark beside the
 * outcome file (A11-135): the tracker plugin's create tool and attach tools (`TrackerWriting`). Creation only: `hook.ts` refuses any call with an input the plugin
 * names (an `id`, a relation that writes on another ticket) and an attachment to a ticket the run did not create. A build worker is granted none of them.
 */
export const writerTools = ({ createTool, attachTools }: Pick<TrackerWriting, "createTool" | "attachTools">): readonly string[] => Object.freeze([createTool, ...attachTools]);

/**
 * Present beside the outcome file of a grill run that is waiting for the person (A11-129), written by the board: the question its agent asked, as
 * `{ "question": "...", "at": <ms> }`. The stop hook writes it when the agent ends its turn with no outcome, and the board shows it on the run's card.
 */
export const WAITING_FILE = "waiting.json";

/**
 * Where a grill run's outcome file is moved once it is a question, so the board does not read the same outcome again after the person answers
 * (A11-129). Only the board writes it.
 */
export const ASKED_FILE = "asked.json";

/**
 * Present beside the outcome file of a run on a machine with `tickets.drafts: false`, written by the pool before the worker starts. It lets the
 * PreToolUse hook allow `gh pr create` without `--draft`, and the marking of the run's own pull requests ready: a worker on such a machine opens its pull request ready for review, whatever round it is on, and no machine that keeps drafts may.
 */
export const READY_FILE = "ready-run";

/**
 * The pull requests a run opened while it ran, one address a line, beside the outcome file (A11-358). Only the PostToolUse hook writes it, from the command that created one and printed its address: the board reads it so a pull
 * request a run opened in another repository is the run's, and watched, even when the run never ended on an outcome that lists it. It is also what lets a `drafts: false` run mark one of them ready by its address.
 */
export const OPENED_FILE = "opened-pulls.jsonl";

/**
 * The skill the host file's `tickets.prReview` names, beside the outcome file as a JSON string, where the PreToolUse hook reads it. Absent when the
 * machine names none, and then the hook gates no push or pull request on a review (A11-86).
 */
export const PR_REVIEW_FILE = "pr-review.json";

/**
 * The hook's log of the pre-PR review gate, beside the outcome file: one line per event, `review` when the skill ran and `commit` when a commit
 * was made. A push or a pull request is refused unless its last line is `review`. Only the hook writes it, so no worker may (A11-86).
 */
export const PR_REVIEW_LOG_FILE = "pr-review-log";

/**
 * How a review round waits on its own processes. It never waits on CI or on the review ({@link END_AT_PUSH}). A worker that ended its turn to wait on a process it started was read as a run that stopped: the Stop hook let the third stop through, the
 * agent went idle with no outcome, and the board parked the run mid-review (NBF-1463, 2026-10-16). So that wait is in the foreground.
 */
const OWN_PROCESS_WAIT = `Wait on a process you started yourself, such as a build or a test run, in the foreground, with a blocking command, and keep each Bash call under 10 minutes. Never end your turn to wait for it, and never wait with \`run_in_background\` or a background task: the board reads a turn that ends without an outcome file as a run that stopped. The one background wait the brief allows is a Monitor on a process you started detached (with \`nohup\`, \`&\`, \`setsid\` or a unit), since such a process wakes you when it ends only if a Monitor is armed on its PID or its log, such as \`until ! kill -0 <pid>; do sleep 5; done\`: write \`working\` for it only while that Monitor runs, since a bare \`working\` for a detached process is refused.`;

/**
 * What a review round does when no check has started on its head commit (A11-89). GitHub runs no `pull_request` workflow on a pull request that
 * conflicts with its base, so a worker that waited for one parked as "CI never started" and asked a person to re-run CI, which a merge of the base
 * clears and a re-run cannot. It reads the merge state first.
 */
const CHECKS_NOT_STARTED = `If you find that no check has started on your head commit, run \`gh pr view <url> --json mergeable,mergeStateStatus\` for each pull request first. GitHub runs no \`pull_request\` workflow on a pull request that conflicts with its base, so if it says CONFLICTING or DIRTY, merge the base branch in: \`git fetch\`, then \`git merge origin/<base>\` in its worktree. Never rebase, and never force-push. Resolve each conflict keeping both changes' intent, run the repository's own tests, typecheck and lint, push, and end the round at the push. Never write \`needs-human\`, and never ask a person to re-run CI, for checks that did not start while the pull request is CONFLICTING or DIRTY. If it says UNKNOWN, GitHub is still computing it: the board reads it again. Do not wait for checks that have not started or have not finished, and do not write \`needs-human\` for them: they are not on the escalation list, and the board watches them.`;

/**
 * What a worker does with a choice the ticket and the plan did not settle (A11-257, which replaced A11-134's stop). Nobody answers a worker, and a stop for a choice the plan could have settled reached the chairman for nothing: the worker
 * decides in line with the plan and the ticket's Decisions, and lists the choice in its pull request, unless it falls on the escalation list. A product decision is still what it was: what a person sees or does, what a control is called or does,
 * what happens on an empty or failed state, or a trade-off between two behaviours the ticket names.
 */
export const WORKER_DECISIONS = `${ESCALATION_RULE}\n\nA choice the plan and the ticket leave open, a product one or a technical one, is made in line with the plan and the ticket's Decisions, and listed in the pull request body under the heading "Decisions made without a person", as \`Technical:\` or \`Product:\` with its reason, so the reviewer checks it against the code. A product decision is what a person sees or does, what a control is called or does, what happens on an empty or failed state, or a trade-off between two behaviours the ticket names.`;

/**
 * A worker's proposed edit to its ticket's own text (A11-91). The board never changes the ticket on the worker's word: a person applies the edit on the
 * board, and the board refuses it when the ticket has changed since the worker read it.
 */
export const PROPOSE_EDIT = "A ticket's own title or description may be what is wrong: it names the wrong thing, or a Done-when item cannot be verified as it is written. Then propose the correction in the same outcome, as `\"edit\"`: a `title`, the whole `description` it should have, or both (a field you leave out stays as it is), and a `why` that says what is wrong with the text and what you found that shows it. The board does not change the ticket: a person applies the edit on the board. Propose an edit only to correct the text, never to narrow what the ticket asks.";

/**
 * The brief's paragraph for a plan with numbered steps (A11-219): the board shows the step the run is on, from the `currentStep` its worker writes in the outcome file as it moves on. A `working` written for it is a
 * progress note, written and carried on from in the same turn, so it says it is the one `working` that is not about background work.
 */
export const STEP_NOTES = "The plan has numbered steps, and the board shows which one you are on. As you begin each step, write the outcome file with `{ \"kind\": \"working\", \"reason\": \"<the step you are on>\", \"currentStep\": <N> }` and carry on in the same turn. That is the one `working` that is not about background work: it is only a progress note, and your turn still ends on a real outcome, which may carry `currentStep` too. `currentStep` is a whole number of 1 or more, the number of the plan's step.";

/**
 * When a worker writes `working` rather than `needs-human` (A11-80). A worker that ends its turn while its own background work runs on, a long
 * Ansible run watched by a Monitor say, must still write an outcome, and `needs-human` put the run in Needs you though nothing was asked of
 * anyone. `working` keeps the run In progress, with its reason as the run's note. It is never a way to park a question: that is `needs-human`.
 */
export const WORKING_OR_NEEDS_HUMAN = "To wait for a fleet job, a CI run, a pull request, a ticket or a fleet lease, declare it: write `{ \"kind\": \"working\", \"reason\": \"...\", \"waitingOn\": [ { \"fleetJob\": \"<id>\" } | { \"ciRun\": \"<owner/repo>#<runId>\" } | { \"pullRequest\": \"<url>\", \"until\": \"merged|reviewed\" } | { \"ticket\": \"<KEY>\", \"until\": \"done\" } | { \"fleetLease\": \"<holder or label>\" } | { \"fleet\": \"free\" } ], \"until\": \"<ISO time>\" }` and END YOUR TURN. The board reads each event itself and prompts you once, when all of them have finished or any has failed, saying what happened (a job's state and results path, a run's conclusion), and once more if `until` passes with some still pending; act on that prompt and do not declare the same wait again. A lease wait takes no `until`: `{ \"fleetLease\": \"A11-794\" }` is over when no lease has that exact holder (`fleet-jobs:<job id>`) or that exact label (a job's label is its ticket key), and `{ \"fleet\": \"free\" }` when no `capture` or `maintain` lease is held (`read` leases are shared and do not count). When you need only the boxes of another ticket's job, wait on its lease, not on the ticket: a ticket wait holds you until the whole ticket is done, its report included. The board reads a lease wait as it reads a fleet job and keeps you in your pane. A `ticket` wait ends your turn like the others: the board records that ticket as a blocker of yours, closes your run and queues the ticket behind it, and resumes your own session once that ticket is done, so you never hold the wait in your pane and never keep your files while you wait. `until` is optional here too (3 hours after you wrote the file when there is none). When you need only one job or one artifact of a CI run, not the whole run, wait on that: `{ \"ciRun\": \"<owner/repo>#<runId>\", \"job\": \"<job name>\" }` is over when the job ends, whatever its conclusion, and `{ \"ciRun\": \"<owner/repo>#<runId>\", \"artifact\": \"<artifact name>\" }` when the run's latest attempt has uploaded it, and you are told if the run ends without it. An artifact from an older attempt does not count, so after \"Re-run failed jobs\" do not wait on an artifact of a job that was not run again. Never write a loop, a `sleep`, an `until` or `while` poll or a `pgrep -f` to wait for any of these: a loop that can never end sleeps the run for hours, and the board does the waiting for you. Otherwise, write `working` only while your own background work (a background shell, a Monitor or a background agent) is genuinely still running and will wake you when it finishes. Say in its reason what is running and what you will do when it ends. Before a long wait, write `{ \"kind\": \"working\", \"reason\": \"...\", \"waitingOn\": \"<what>\", \"until\": \"<ISO time>\" }`: the board shows the run as waiting on background work until `until`, which is a time still ahead when you write it (3 hours after you wrote the file when there is no `until`), and prompts you once when `until` passes, then marks it stalled if you stay idle and write nothing newer, naming what it waited on. The board keeps the run In progress, and marks it stalled if you stay idle too long with no newer outcome and no such wait. When the work wakes you, finish, and write the outcome file again with how the run ended, or with `working` again if more of it is still running. Never write `working` to park a question or to wait on a person: that is `needs-human`. A process you started detached is not background work of yours until a Monitor holds it: it wakes nothing when it ends, so arm a Monitor on its PID or its log (`until ! kill -0 <pid>; do sleep 5; done`) before you write `working`, or wait for it in the foreground. A `working` with no declared events and no shell, Monitor or background agent running is refused: nothing will wake you.";

/**
 * The feedback line for a pull request that conflicts with its base, as `pool.ts` writes it into a round's feedback. `CONFLICT_LINE` finds it there,
 * so a round whose feedback names a conflict is briefed to merge the base in first.
 */
export const conflictLine = (url: string, base: string | null): string => `${url} conflicts with its base branch ${base ?? "unknown"}.`;

export const CONFLICT_LINE = /conflicts with its base branch/;

/** Step 6 of the brief for a worker that opens its pull requests ready for review (`tickets.drafts: false`). */
export function readyPullRequestStep(ticket: Ticket, prOpenCommand: string, prReview: string | null, keywords: Keywords, read: TicketRead | undefined): string {
  return openPullRequestStep(`ONE READY pull request per repository you changed: write its body to a file, then run \`${prOpenCommand} create --title "<type>(<scope>): <what changed>" --body-file <file>\`.`, ticket, prReview, keywords, read);
}

/** Step 6 of the brief for a worker that opens its pull requests as drafts, the default. */
export function draftPullRequestStep(ticket: Ticket, prOpenCommand: string, prReview: string | null, keywords: Keywords, read: TicketRead | undefined): string {
  return openPullRequestStep(`ONE DRAFT pull request per repository you changed: write its body to a file, then run \`${prOpenCommand} create --draft --title "<type>(<scope>): <what changed>" --body-file <file>\`.`, ticket, prReview, keywords, read);
}

/** What a worker is told about a plan a planning run wrote, which no person agreed: nothing when a person's plan, or none, is all it has. */
export function plannedText({ planned }: { planned: boolean; }): string {
  if (!planned) return "";
  return "Your plan was written by an unattended planning run, not agreed with a person. Put each decision it says it made without a person in your pull request body, under the heading \"Decisions made without a person\", so the reviewer checks each one against the code.\n\n";
}

/**
 * The section naming the blockers this run is stacked on, or nothing for a run stacked on none. Each has its branch pushed in the repository where the run's
 * plan puts its work (A11-116), and an open pull request there when it has one: the worker branches from the branch, and bases its own pull request on it,
 * with or without that one. The branch is the tracker's, which a person may not have used, so the worker checks it.
 */
export function stackText(bases: readonly StackBase[], worktreeCommand: string, opening: string, overlap?: OverlapStackRecord): string {
  const [first] = bases;
  if (first === undefined) return "";
  const { repo } = first;
  return `
## Stack on the work you wait for

These tickets${overlap === undefined ? " block this one and" : ""} are not merged yet. Each has its branch pushed to \`${repo}\`, where your plan puts this ticket's work:

${bases.map(stackLine).join("\n")}

1. Build on the one your plan says this ticket builds on, or on the last one listed when the plan does not say. Make your worktree from its branch: \`${worktreeCommand} ${repo} --from <branch>\`. Check the branch first: with its pull request, \`gh pr view <its pull request url> --json headRefName\`, and use that one where it differs from the branch above; with none, \`git ls-remote origin <branch>\`.
2. Open your pull request in place of the pull request step below: ${opening}, with no \`--base\`. A pull request is based on the default branch (HEY-184): GitHub will not auto-merge a stacked one, and the hook refuses \`--base\`. Its diff carries the branch you build on until that merges, so list that branch's files in \`Outside-Region:\` lines.
3. Run no \`gh stack\` command: the hook refuses them all.
4. Say in your pull request body which branch, and which pull request if there is one, yours builds on.
5. The branch you build on may move while you work. Never rebase it, merge it in, or force-push while you work: atomaut merges that branch into yours for you after you stop. If that merge conflicts, a round after that starts with the conflict, and that round merges the branch in by hand. If \`git fetch\` shows that branch rewritten, that is expected: finish your work.
6. Once the pull request yours is stacked on has merged, atomaut retargets yours to the default branch itself. It then merges the default branch into yours. If that conflicts, you get a conflict round that names the pull request that merged: merge the default branch in, keep both changes, re-run the checks and push. Until it retargets, or when that pull request's branch was merged without being deleted, your pull request's base can be a stale branch. That is expected, not a failure: do not retarget, rebase, push or merge to fix it.
7. A stacked step needs no person to merge: once your pull request is approved, its required checks are green and the ones below it have merged, the arm bot merges it with GitHub's stack merge, up to yours and no further, and the board hands it back to the arm bot when needed. Never unstack a stack, since another ticket builds on it: \`gh stack unstack\` is the person's, and the hook refuses it.
${overlapText(overlap)}`;
}

/** One stacked base as the brief lists it: its pull request when it has one, or its pushed branch when it has none yet (A11-116). PURE. */
const stackLine = ({ key, url, repo, branch }: StackBase): string => (url === null
  ? `- ${key}: its branch \`${branch}\` is pushed in \`${repo}\`; there is no pull request yet`
  : `- ${key}: ${url}, on branch \`${branch}\``);

/** How an ended wait reads in a brief (HEY-248). */
const RELEASED_BY: Readonly<Record<ReleasedWait["by"], string>> = { unlink: "a person removed the relation that made it block this ticket", decision: "a person added a decision to this ticket after you declared the wait" };

/**
 * A review run's brief, as markdown: the person approved `prs`, so mark each ready, answer what is on them, and fix what they
 * find. `reviewNotes` is the host file's `tickets.review`, how this machine's pull requests are checked and reviewed, and `notes` its
 * `tickets.brief`. `resumed` is true when the worker is the one that wrote the code, resumed with its own conversation. `feedback` is set on a
 * round the board started on its own: the new feedback on the pull requests, which are ready already, that the round answers. `asked` is set
 * on a round a person asked for with Respond to review: it answers the ready pull requests' current feedback, and `conflict` is the conflict lines the board
 * handed the run back for at its round cap, when it was (`conflictsIn`). `prReview` is the skill `tickets.prReview`
 * names, which each round runs on its whole diff before it pushes, or null for none. `decisions` is set on a round the board started because the ticket's Decisions changed (A11-305). Whatever started a round, a brief opens with the lines of the Decisions that differ
 * from the text `previous` holds, when they do. `standoff` is set on the worker's round for a stand-off (A11-290): the re-review stayed not convinced at an unchanged head, and `feedback` carries its reasons. `replaced` is why
 * the board replaced the run's agent with this fresh one (A11-490), when it did: the brief opens with it. `released` lists the tickets the run no longer waits on (HEY-248): the brief says which, and what ended each wait.
 */
export function reviewBriefText({ ticket, folder, ticketDir, prs, notes, reviewNotes, connectors = [], resumed, feedback, asked = false, decisions = false, standoff = false, conflict, prReview = null, read, previous, held, released = [], replaced }: {
  ticket: Ticket; folder: string; ticketDir: string; prs: readonly PullRequest[]; notes?: string; reviewNotes?: string;
  connectors?: readonly string[]; resumed: boolean; feedback?: string; asked?: boolean; decisions?: boolean; standoff?: boolean; conflict?: string; prReview?: string | null; read?: TicketRead; previous?: TicketRead; held?: string; released?: readonly ReleasedWait[];
  replaced?: string;
}): string {
  const list = prs.map(({ repo, url }) => `- ${url}, worked in \`${folder}/${repo}\``).join("\n");
  const who = resumed
    ? "You wrote these pull requests earlier in this conversation."
    : "Another worker wrote these pull requests, and its conversation could not be found: read each pull request's diff and the ticket before you change anything.";
  const change = previous === undefined || read === undefined ? null : decisionsChange(previous.description, read.description);
  const round = reviewRoundOf({ who, standoff, feedback, asked, decisions, conflict, prReview });
  return `# ${ticket.key}: ${round.title} for ${ticket.title}

${change === null ? "" : `${decisionsChangedSection(change)}\n`}${heldText(held)}${releasedWaitText(released)}${replacedText(replaced)}${round.opening}

## The ticket

${ticket.url}

${readLine(read)}${quoted(ticket.description)}
${changedText(previous, read)}
## The pull requests

${list}

## What to do

${round.steps}

${ESCALATION_RULE}

${TICKET_DECISIONS}

${RELAY_DECISION}

${SCOPE_RULE}

${LIVE_CHECK_RULE}

${EVIDENCE_BUDGET_RULE}

${OWN_PROCESS_WAIT}

## When no check has started

${CHECKS_NOT_STARTED}

Never merge, approve, request a review, force-push, run a workflow, or post to Slack. Those are the person's.

${MISSING_SKILL}

${STALLING_COMMANDS}
${connectorsText(connectors)}${machineNotes(reviewNotes, notes)}
## The outcome file

Write \`${ticketDir}/${OUTCOME_FILE}\` as the last thing you do, with exactly one of:

\`\`\`json
${round.answersReview === true ? outcomeExamples(["reviewed", "working", "needs-human"]) : outcomeExamples(["reviewed", "needs-human"])}
\`\`\`

${round.answersReview === true ? `${UNMEETABLE_FINDING}\n\n${PLAN_DEVIATION}\n\n` : ""}${round.reviewed}${change === null ? "" : ` ${DECISIONS_REVIEWED}`} A person may answer you here after a \`needs-human\` outcome. If one does, carry on with what they said, and write the outcome file again as the last thing you do.
`;
}

/**
 * The section a brief opens with when the board let the run go from a wait its worker declared on other tickets (HEY-248), given `released`, the waits it let go: which ticket it no longer waits on, what ended the wait, and what to do now. It asks for the ticket's Decisions to be read,
 * and for the same wait not to be declared again unless they still require the ticket to be done. Empty when no wait was released. PURE.
 */
export function releasedWaitText(released: readonly ReleasedWait[]): string {
  if (released.length === 0) return "";
  const lines = released.map(({ key, by }) => `- ${key}: ${RELEASED_BY[by]}.`).join("\n");
  return `## A wait you declared has ended

You declared a wait on another ticket, and the board no longer holds this run for it:

${lines}

Read the ticket's Decisions before you go on: they say why. Do not declare a wait on ${released.map(({ key }) => key).join(", ")} again unless the Decisions still require that ticket to be done. If you only need part of what it holds, such as a fleet lease, say so in your plan rather than waiting on the whole ticket.

`;
}

/** What the review round dispatch reads: the `who` line, the round flags `standoff`, `asked` and `decisions`, the `feedback` and `conflict` the round answers and the `prReview` skill. */
type ReviewRoundBound = Readonly<{ who: string; standoff: boolean; feedback: string | undefined; asked: boolean; decisions: boolean; conflict: string | undefined; prReview: string | null; }>;

/**
 * The review round the flags pick: a stand-off round when `standoff` and there is `feedback`, the round a person asked for when `asked`, the decisions or
 * approved round when there is no `feedback`, and the feedback round otherwise. `who` is the worker line, `standoff`/`asked`/`decisions` the flags,
 * `feedback`/`conflict` what the round answers and `prReview` the review skill.
 */
function reviewRoundOf({ who, standoff, feedback, asked, decisions, conflict, prReview }: ReviewRoundBound): Round {
  if (standoff && feedback !== undefined) return standoffWorkerRound(who, feedback, prReview);
  if (asked) return askedRound(who, conflict, feedback, prReview);
  if (feedback === undefined) return decisions ? decisionsRound(who, prReview) : approvedRound(who, prReview);
  return answerRound(who, `New feedback reached your pull requests after your last round, so the board started this round to answer it.\n\nThis started the round:\n\n${quoted(feedback)}`, CONFLICT_LINE.test(feedback) ? MERGE_FIRST : null, prReview);
}

/** The machine sections the review brief carries: the how-this-machine-reviews section when `reviewNotes` is set and the on-this-machine section when `notes` is set, each empty otherwise. `reviewNotes` and `notes` are the two machine notes. */
function machineNotes(reviewNotes: string | undefined, notes: string | undefined): string {
  return `${reviewNotes?.trim() ? `\n## How this machine reviews\n\n${reviewNotes.trim()}\n` : ""}${notes?.trim() ? `\n## On this machine\n\n${notes.trim()}\n` : ""}`;
}

/** `answersReview` marks a round that answers a review: it is told what to do with a finding it cannot meet, and may end `working` to ask. */
type Round = Readonly<{ title: string; opening: string; steps: string; reviewed: string; answersReview?: true }>;

/**
 * What a feedback round does with a finding it cannot meet (HEY-83). On A11-583 the finding asked for records that no longer existed, and the worker ended its round with nothing pushed and nothing said. A review a reply can answer is still
 * disputed by one (A11-257); what no reply or change can settle is asked of the person's session, which keeps the run and wakes the same worker with the answer.
 */
export const UNMEETABLE_FINDING = "A finding you cannot meet is not a reason to end the round. That is one whose premise is false (it asks for something that does not exist or cannot be made), or one that is right about a problem you can only fix by departing from a decision of the plan or the ticket. "
  + "Raise it as a session ask: write a `working` outcome with an `until`, whose `waitingOn` is `[{ \"session\": \"<the finding quoted, the conflict, each option with what it means for the pull request, and the option you recommend>\", \"escalation\": \"contradicts\" }]`, and end your turn; the board wakes you with the answer. "
  + "A review that only asks for what a decision already rules out, or that you judge wrong, is still answered by the reply that disputes it. Never write `reviewed` while a finding is neither fixed and pushed nor answered with a reply.";

/** The line a round's `reviewed` condition carries for a review it disputed on a decision (A11-257): the reply is the answer, and the reviewer re-reviews the head. */
const REVIEWED_DISPUTED = "A review you disputed on a decision counts as answered once your reply quoting the decision is on the pull request.";

/** What a round whose brief opens with a change of the Decisions is held to at its end (A11-305): a push, or a final message that quotes the new lines. The Stop hook refuses a `reviewed` that does neither. */
const DECISIONS_REVIEWED = "The ticket's Decisions changed since your last round, so a `reviewed` with no push is allowed only when your final message quotes the new lines of the Decisions, word for word, and says why each pull request already meets them. Reply on each pull request with the same quote.";

/**
 * The round the board started because the ticket's Decisions changed (A11-305), with no feedback to answer and nothing for a person to have asked: it makes each pull request meet the new lines, or says, quoting them, why it already does. The pull requests are
 * ready already, so it marks none ready; it is the feedback round's steps with the check against the Decisions first.
 */
function decisionsRound(who: string, prReview: string | null): Round {
  const first = "Read the new lines of the ticket's Decisions in the first section (when there is none, the Decisions in the ticket below), and check each pull request against them: its diff, its description and its tests. A decision a pull request does not meet is work: change the code with a test that fails without the change. A decision it already meets needs no change, but your final message must quote the new lines and say why.";
  return answerRound(who, "The ticket's Decisions changed after your last round, so the board started this round. No new feedback reached the pull requests: the changed Decisions are what you answer.", null, prReview, first, "decisions round");
}

/** The round a person started by approving the draft pull requests: mark them ready, answer what is on them, and end at the push (A11-306). */
function approvedRound(who: string, prReview: string | null): Round {
  return {
    title: "review round",
    opening: `A person reviewed your draft pull requests and approved them. ${who} You are unattended again: nobody will answer a question, so decide, do the work, and end by writing the outcome file below.`,
    steps: `If a pull request conflicts with its base branch (\`gh pr view <its url> --json mergeable,mergeStateStatus\` says CONFLICTING or DIRTY), merge the base into your branch first, as step 1 of a feedback round says: never rebase, and never force-push.

1. Mark each pull request ready with \`gh pr ready <url>\`.
2. Read every review comment and every failed check that is on each pull request now. Do not wait for a check or the review that has not finished: the board watches them.
3. Fix each real finding in the worktree, with a test that fails without the fix where the finding is about behaviour. A finding you judge wrong is not fixed: say why in your reply instead. ${DISPUTED_REVIEW} Run the repository's checks on what you changed.
4. ${roundPushStep(prReview)}
5. Reply on each pull request with one comment: each finding, and what you did about it.
6. ${END_AT_PUSH}`,
    reviewed: `Write \`reviewed\` once every pull request is ready and every finding that was on it is answered. The checks on your push and a second review are the board's to watch, not yours to wait for. ${REVIEWED_DISPUTED}`,
  };
}

/**
 * The step a round takes first when the feedback names a pull request that conflicts with its base: merge the base in, never rebase. A round the
 * feedback names no conflict in gets no such step, so its brief is what it was.
 */
const MERGE_FIRST = "The text above says a pull request conflicts with its base branch. Merge the base branch into your branch before anything else: `git fetch`, then `git merge origin/<base>` in the worktree of each such pull request. Never rebase, and never force-push. Resolve each conflict keeping both changes' intent, run the repository's own tests, typecheck and lint, and push. Say in your reply on that pull request which files conflicted and how each was resolved.";

/**
 * The worker's round for a STAND-OFF (A11-290): the reviewer re-reviewed the head after the worker's reply and is still not convinced, and the planner has upheld the decision the reply disputed, or the reply disputed none. The worker must
 * meet the re-reviewer's reasons with a change: a push, or a change to the measurement or the evidence the description holds. A second reply with no change at the same head is refused by the Stop hook (`standoff-round.json`), so the only other way out is a
 * stop that names an item of the escalation list.
 */
function standoffWorkerRound(who: string, feedback: string, prReview: string | null): Round {
  const items = [
    "Read the stand-off above: the review you answered, your reply, the re-reviewer's reasons, and what the planner decided when it did. Each reason is a finding you must meet.",
    "Meet each reason with a change in the worktree, with a test that fails without it where the reason is about behaviour: change the code, or redo the measurement or the evidence the reason names, and put the new figures in the pull request description. Do not reply again without a change: a second reply at the same head, with the description as it was, is refused by the Stop hook. Where you still judge a reason wrong, the evidence you change is how you show it. Run the repository's checks on what you changed.",
    roundPushStep(prReview),
    "Reply on each pull request with one comment: each reason, and what you changed for it.",
    END_AT_PUSH,
  ];
  return {
    title: "stand-off round",
    opening: `The board started this round for a stand-off on your pull requests. ${who} You are unattended: nobody will answer a question, so decide, do the work, and end by writing the outcome file below.\n\n${quoted(feedback)}`,
    steps: items.map((item, index) => `${index + 1}. ${item}`).join("\n"),
    reviewed: "Write `reviewed` only when each reason is met by a change: the head of each pull request has moved, or its description's measurement or evidence has changed. The checks on your push are the board's to watch, not yours to wait for. A `reviewed` that changes neither is refused. The only other end is `needs-human` that names an item of the escalation list.",
  };
}

/**
 * A round a person asked for. When the board handed the run back at its round cap for a conflict (`conflict`), the round says so. When its merge of the
 * blocker's branch conflicted before it started (`feedback`, A11-150), the round says that. Either way it merges the base in first, as a feedback round does;
 * any other asked round keeps the brief it had, with no merge step.
 */
function askedRound(who: string, conflict: string | undefined, feedback: string | undefined, prReview: string | null): Round {
  const asked = "A person asked you to answer the current feedback on your pull requests: their reviews, comments and failing checks.";
  if (conflict !== undefined) return answerRound(who, `${asked}\n\nThe board handed this run back because:\n\n${quoted(conflict)}`, MERGE_FIRST, prReview);
  if (feedback !== undefined) return answerRound(who, `${asked}\n\nThe merge of the blocker's branch into yours conflicted:\n\n${quoted(feedback)}`, MERGE_FIRST, prReview);
  return answerRound(who, asked, null, prReview);
}

/**
 * A round that answers the feedback on pull requests that are ready already: one the board started on new feedback, or one a person asked for.
 * `why` says which, and what started it. `merge` is the step that merges a conflicting base in first, or null for a round with no conflict.
 * `prReview` is the skill the machine's review runs before the round's push, or null.
 */
function answerRound(who: string, why: string, merge: string | null, prReview: string | null, check: string | null = null, title = "feedback round"): Round {
  const [first, ...rest] = why.split("\n\n");
  const items = [
    "Read that feedback and everything else on each pull request since your last reply: its reviews, its conversation comments, its inline review comments and its failed checks. The pull requests are ready already: do not run `gh pr ready`.",
    `Fix each finding that is right in the worktree, with a test that fails without the fix where the finding is about behaviour. A finding you judge wrong is not fixed: answer it with the evidence instead. ${DISPUTED_REVIEW} Run the repository's checks on what you changed.`,
    roundPushStep(prReview),
    "Reply on each pull request with one comment: each finding, and what you did about it.",
    END_AT_PUSH,
  ];
  return {
    title,
    opening: [`${first} ${who} You are unattended: nobody will answer a question, so decide, do the work, and end by writing the outcome file below.`, ...rest].join("\n\n"),
    steps: [...(merge === null ? [] : [merge]), ...(check === null ? [] : [check]), ...items].map((item, index) => `${index + 1}. ${item}`).join("\n"),
    reviewed: `Write \`reviewed\` once every finding is answered and what it needed is pushed. The checks on your push are the board's to watch, not yours to wait for. ${REVIEWED_DISPUTED} A \`reviewed\` that pushes nothing and replies nothing on a pull request the reviewer still blocks is read as the round having stopped, and goes to a person.`,
    answersReview: true,
  };
}

/**
 * The flags after the first prompt. `resume` is a Claude session to continue, the worker's own conversation, rather than a new one. `hostFile` is the host file the run is handed.
 * `--disallowedTools` is last, so a list never swallows a flag after it (`wake.ts`'s seat flags say why).
 */
export function workerFlags({ name, model, effort, addDirs, resume, hostFile }: { name: string; model: string; effort: string; addDirs: readonly string[]; resume?: string; hostFile?: string | undefined }): string[] {
  return [...(resume ? ["--resume", resume] : []), "--model", model, "--effort", effort, "--name", name, ...addDirs.flatMap((dir) => ["--add-dir", dir]),
    ...hostFileSettings(hostFile), "--dangerously-skip-permissions", "--disallowedTools", "AskUserQuestion"];
}

/**
 * The board's host file `hostFile`, set in Claude Code's own settings for the run (HEY-258): it wins over the `ATOMAUT_HOST` the pane inherits from a herdr server, which a restart is needed to change. None
 * without a host file. PURE.
 */
const hostFileSettings = (hostFile: string | undefined): string[] => (hostFile === undefined ? [] : ["--settings", JSON.stringify({ env: { [HOST_FILE_ENV]: hostFile } })]);

/**
 * The first prompt of a talk session, which resumes a finished run's own session when a person opens it from the board. The agent is attended again: it says where it stands,
 * waits, and hands the ticket back as `needs-human` meanwhile, which keeps its terminal open (the stop hook refuses a stop with no outcome).
 */
export function talkPrompt(ticketDir: string): string {
  return `A person has opened this session to talk to you. You are no longer unattended: answer them, and ask them any question you need. Say in one or two sentences where you stand, then wait for what they write, and do no work until they do. Your stop is refused until an outcome file exists, so while you wait write a \`needs-human\` outcome in ${ticketDir}/${OUTCOME_FILE} whose reason is "waiting for the person in the terminal". Once the work they ask for is done, write the real outcome, as your brief says. ${TICKET_DECISIONS} ${RELAY_DECISION}`;
}

/** What each mode asks of the run, which the brief's `## The mode` section says. */
export const MODE_TEXT: Readonly<Record<TicketWriterMode, string>> = {
  quick: "You are unattended. Nobody will answer a question: the skill's unattended create answers its own grill, and you file the ticket.",
  grill: "You are interactive: the person is in this run's terminal. Run the skill's grill with them: ask your questions one at a time, and wait for each answer before the next. Your first message to them is your first question. To ask a question, end your turn with it: the board shows the question to the person and keeps this run, in its terminal, until they answer. Do not write an outcome to ask a question. Write `created` only once the grill is done, the ticket is filed and its plan is attached.",
};
