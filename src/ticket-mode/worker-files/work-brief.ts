// @ts-check

/**
 * The work brief: the brief of a run that builds a ticket in its worktrees, opens its pull requests and writes the outcome file the board reads.
 */

import { DEFAULT_KEYWORDS } from "../ticket-source/source.ts";
import type { Blocker, Keywords, Ticket } from "../ticket-source/source.ts";
import type { StackBase } from "../board-view/pull-status-and-notes.ts";
import type { Continues } from "../queue/queue-entries-and-outcomes.ts";
import type { ReleasedWait } from "../queue/queue-blocker-wait.types.ts";
import { CHECK_CHANGED_RULE, heldText, PUSH_ONCE_RULE } from "../ci-spend/rules.ts";
import { lostText, openedText, readLine } from "../brief-text/brief-ticket-text.ts";
import { closedWorkText } from "../brief-text/closed-work-account.ts";
import { lessonsText } from "../retro/lessons-brief.ts";
import type { RepositoryLessons } from "../retro/lessons-brief.types.ts";
import { connectorsText, MISSING_SKILL, STALLING_COMMANDS } from "../brief-text/brief-common.ts";
import { RELAY_DECISION, TICKET_DECISIONS } from "../brief-text/brief-decisions.ts";
import { LIVE_CHECK_RULE, SCOPE_RULE } from "../brief-text/brief-scope.ts";
import { END_AT_PUSH } from "../hook/ci-wait.ts";
import { EVIDENCE_BUDGET_RULE } from "../brief-text/evidence-budget.ts";
import { LIVE_HOST_RULE } from "../brief-text/live-host-rule.ts";
import { localReviewStep } from "../pull-opening/local-review-record.ts";
import { OUTCOME_FILE, outcomeExamples } from "../ticket-source/outcome.ts";
import { blockersText, continuesText, STACK_OPENED_AS_DRAFT, STACK_OPENED_READY, stackText, stepsText } from "./work-stack-sections.ts";
import { captureStep, commitStep, draftPullRequestStep, readyPullRequestStep } from "./work-pull-request-steps.ts";
import { DESIGN_CHECK_DECLINED, DESIGN_CHECK_DONE, DONE_CHECKED_OR_NEEDS_HUMAN, PLAN_DEVIATION, PROPOSE_EDIT, STEP_NOTES, WORKER_DECISIONS, WORKING_OR_NEEDS_HUMAN } from "./worker-brief-rules.ts";
import { filesText, parentText, releasedWaitText, replacedText, ticketCommentsText } from "./brief-sections.ts";
import type { ParentTicket } from "./brief-sections.ts";
import type { OverlapStackRecord } from "../board-view/overlap-stack.types.ts";
import type { MergedStep, StepBase } from "../board-view/plan-steps.types.ts";
import type { OpenedPull, Finding } from "../brief-text/brief-ticket-text.types.ts";
import type { KeptClosedWork } from "../brief-text/closed-work-account.types.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";
import type { CommentsRead } from "../ticket-source/ticket-comments.types.ts";

export type WorkBriefInputs = {
  ticket: Ticket; folder: string; ticketDir: string; attachments: readonly string[]; parent?: ParentTicket | null; blockers?: readonly Blocker[];
  stackedOn?: readonly StackBase[]; overlapStack?: OverlapStackRecord; steps?: readonly MergedStep[]; continues?: Continues; stepBase?: StepBase; clones: Readonly<Record<string, string>>; worktreeCommand: string; prOpenCommand: string; notes?: string;
  connectors?: readonly string[]; planned?: boolean; drafts?: boolean; designTools?: boolean; capture?: boolean; prReview?: string | null; keywords?: Keywords; repo?: string | null; unpushable?: Readonly<Record<string, string>>;
  read?: TicketRead; comments?: CommentsRead; findings?: readonly Finding[]; closed?: readonly KeptClosedWork[]; numberedSteps?: boolean; opened?: readonly OpenedPull[]; held?: string; released?: readonly ReleasedWait[];
  lost?: number;
  replaced?: string;
  localReviewCommand?: string;
  lessons?: readonly RepositoryLessons[];
};


/**
 * What the list of clones adds to one the board cannot push to (HEY-392): a run whose repository nobody has named finds out before its work and not at its push. PURE.
 *
 * @param clone the clone's key
 * @param unpushable the clones the board cannot push to
 */
const unpushableText = (clone: string, unpushable: Readonly<Record<string, string>>): string =>
  (Object.hasOwn(unpushable, clone) ? ` (this board cannot push to it: if the fix belongs there, make no worktree and write a \`wrong-repo\` outcome naming ${unpushable[clone]})` : "");

/**
 * The brief, as markdown. `worktreeCommand` is the full command line that makes a worktree, short of the repository's name, and `prOpenCommand` the one
 * that opens a pull request (`pr:open`). `notes` is the host
 * file's `tickets.brief`, how workers behave on this machine, and `connectors` its `tickets.connectors`. `blockers` are the tickets this one
 * waited on, and `stackedOn` the ones it starts on top of. `drafts` false (`tickets.drafts`) has the worker open its pull requests ready for review.
 * `prReview` is the skill `tickets.prReview` names, which the worker runs on its whole diff before any push or pull request, or null for none.
 * `keywords` are the two words the tracker reads a pull request's body by (`source.ts`), which the brief names; a source without its own gets the defaults.
 * `stepBase` is the open pull request of the step before this run's, when the run is stacked on it (A11-557): the brief then says so, and how to make the worktree and open the pull request on it.
 * `continues` is what merged and what remains, for a run a person's Queue started for work no numbered step names (HEY-225): the brief says to build only that.
 * `numberedSteps` is true when the run's plan numbers its steps, which has the worker write the step it is on in its outcome file (A11-219).
 * `localReviewCommand` is the command that runs the reviewer on the worker's local diff (`ticket:review-local`), given when the machine has `tickets.localReview: true` (A11-440); absent, the brief asks for no such review.
 * `replaced` is why the board replaced the run's agent with this fresh one (A11-490), when it did: the brief opens with it, and with where the earlier agent's work is. `released` lists the tickets the run no longer waits on (HEY-248): the brief says which, and what ended each wait.
 * The worker chooses the repository and finds its commands itself: each repository's CLAUDE.md or AGENTS.md names how to install, test and typecheck it, so nothing about a repository is declared in the code or the host file.
 * @param brief the run's inputs, as one object
 * @param brief.ticket the ticket the worker works on
 * @param brief.folder the ticket's own folder, where the worker starts
 * @param brief.ticketDir the ticket's folder on the board, where the outcome file goes
 * @param brief.attachments the paths of the ticket's downloaded files
 * @param brief.parent the parent ticket and its files, or null for a ticket with no parent
 * @param brief.blockers the tickets this one waited on
 * @param brief.stackedOn the blockers whose branches this run is stacked on
 * @param brief.overlapStack the run this one is stacked on for the files they share, when it is
 * @param brief.steps the plan steps already merged
 * @param brief.continues what merged and what remains, for a run a person queued for what is left of a merged partial run
 * @param brief.stepBase the open pull request of the step before this run's, when the run is stacked on it
 * @param brief.clones the host file's clones: each repository's key and its checkout path
 * @param brief.worktreeCommand the command that makes a worktree, short of the repository's name
 * @param brief.prOpenCommand the command that opens a pull request
 * @param brief.notes the host file's notes on how this machine's workers behave
 * @param brief.connectors the connector tools the run may call
 * @param brief.planned whether the plan was written by an unattended planning run, not agreed with a person
 * @param brief.drafts whether the run opens its pull requests as drafts
 * @param brief.designTools whether the run does the design check, rather than declining it
 * @param brief.capture whether the run captures the pages its change alters
 * @param brief.prReview the pre-PR review skill the run runs before a push, or null for none
 * @param brief.keywords the two words the tracker reads a pull request's body by
 * @param brief.repo the repository the plan names for the work, or null
 * @param brief.unpushable the clones this board cannot push to, each with the repository's `owner/name` (HEY-392)
 * @param brief.read the ticket as it was read, when it was read
 * @param brief.comments the ticket's comments, when they were read
 * @param brief.findings the saved files of what the blockers' merged pull requests found
 * @param brief.closed the closed work the brief keeps out of its scope
 * @param brief.numberedSteps whether the plan numbers its steps
 * @param brief.opened the pull requests the run opened earlier
 * @param brief.held why the run is held back, when it is
 * @param brief.released the waits the board let the run go from
 * @param brief.lost when the board found the run lost in a restart and queued it again, the section that says its worktree holds the earlier run's work
 * @param brief.replaced why the board replaced the run's agent with this fresh one, when it did
 * @param brief.localReviewCommand the command that runs the reviewer on the worker's local diff, when the machine has one
 * @param brief.lessons the lessons of the run's repositories, read as it starts while tickets.lessons is on; none otherwise
 */
export function briefText(brief: WorkBriefInputs): string {
  return `${workHeadText(brief)}${workTicketText(brief)}${workLandsText(brief)}${workStepsText(brief)}${workRulesText(brief)}${workOutcomeHeadText(brief)}${workOutcomeRulesText(brief)}`;
}

function workHeadText({ ticket, held, released = [], lost, replaced }: WorkBriefInputs): string {
  return `# ${ticket.key}: ${ticket.title}

${heldText(held)}${releasedWaitText(released)}${lostText(lost)}${replacedText(replaced)}You are an unattended worker. Nobody will answer you in this run. Decide anything that is not on the escalation list yourself, in line with the plan and the ticket's Decisions, and list each such choice under "Decisions made without a person" in the pull request body. End with \`needs-human\` only for an item on the list, naming its id.

${WORKER_DECISIONS}

${PLAN_DEVIATION}

${TICKET_DECISIONS}

${RELAY_DECISION}

${SCOPE_RULE}

${LIVE_CHECK_RULE}

`;
}

function workTicketText({ ticket, read, comments, attachments, parent = null, blockers = [], findings = [], closed = [], stackedOn = [], overlapStack, steps = [], stepBase, continues, opened = [], worktreeCommand, drafts = true, keywords = DEFAULT_KEYWORDS }: WorkBriefInputs): string {
  const stacked = new Set(stackedOn.map(({ key }) => key));
  const stackOpening = drafts ? STACK_OPENED_AS_DRAFT : STACK_OPENED_READY;
  return `## The ticket

${ticket.url}

${readLine(read)}${ticket.description.trim() || "(no description)"}
${ticketCommentsText({ comments, ticket, audience: "pull request" })}
## Files from the ticket

${filesText(attachments)}
${parentText(parent)}${blockersText(blockers.filter(({ key }) => !stacked.has(key)), findings)}${stackText({ bases: stackedOn, worktreeCommand, opening: stackOpening, overlap: overlapStack })}${stepsText(steps, { base: stepBase, worktreeCommand, opening: stackOpening })}${continuesText(continues, ticket.key, keywords.closing)}${openedText(opened)}${closedWorkText(closed, "pull request")}
`;
}

function workLandsText({ ticket, folder, clones, repo = null, worktreeCommand, lessons = [], unpushable = {} }: WorkBriefInputs): string {
  const repos = Object.entries(clones).map(([name, path]) => `- \`${name}\` at \`${path}\`${unpushableText(name, unpushable)}`).join("\n");
  return `## Where the work lands: you decide

You are in this ticket's own folder, \`${folder}\`. These are the repositories on this machine, checked out by the person you work for. Read them, but never commit or change branches in them:

${repos}

1. From the ticket, decide which repository the fix belongs in. ${repo === null ? "" : `The ticket's plan, project or an earlier run names \`${repo}\`, so its work lands there unless it belongs in another of these repositories: then name that one. `}A ticket may name a repository that has since been retired or moved into another one: check where the code lives now, and use that. If the fix belongs in none of these (a backend service, a plugin, another team's code), change nothing and write a \`wrong-repo\` outcome naming where it belongs. When it belongs in another repository of the organisation, name it as \`owner/repo\`: the board clones it if this machine has not, and starts you again there, so nothing is asked of a person.
2. Make your worktree there with \`${worktreeCommand} <repo>\`. It creates \`${folder}/<repo>\` on the ticket's branch \`${ticket.branch}\`, from the repository's default branch, and on a retry it gives you back the one an earlier run made: continue from its commits rather than starting again. Run it once per repository you change; most tickets need one.
3. Work, commit and push only inside those worktrees. Read each repository's \`CLAUDE.md\` and \`AGENTS.md\` before you change anything, and use the install, test, typecheck and lint commands they give, scoped to the package you change. ${CHECK_CHANGED_RULE} ${PUSH_ONCE_RULE}

${LIVE_HOST_RULE}
${lessonsText(lessons, "worker")}
`;
}

function workStepsText({ planned = false, ticket, prReview = null, keywords = DEFAULT_KEYWORDS, read, prOpenCommand, capture = false, ticketDir, localReviewCommand, drafts = true, designTools = false }: WorkBriefInputs): string {
  return `## What to do

${plannedText({ planned })}1. Find the cause in the code. Fix it, with a test that fails without the fix.
2. Run the repository's checks on what you changed. Then start a subagent that has not seen your reasoning, give it your diff and its base, and ask it to find, read only, every behaviour your diff changes that you meant to keep. Fix each real finding with a test that fails without the fix.${prReview === null ? " Then run the clean-code-review skill on your diff and fix what it finds." : ""}
3. Check your diff against what was asked. List each acceptance criterion in the ticket. Add each decision in its files, its parent's description and its parent's files that applies to this ticket. Find where your diff meets each one, and finish any it misses. If you leave one unmet on purpose, say which and why in the pull request body.
4. Check what your pull request body will claim. For each behaviour it says you fixed, kept or changed, name the test assertion that checks exactly that behaviour, not a neighbouring value. Run it on the base: a fix must fail there, and a kept behaviour must pass there too. Claim nothing you have no such assertion for, or say it is unchecked.
${commitStep(prReview)}
${capture ? `${captureStep(ticketDir)}\n` : ""}${localReviewCommand === undefined ? "" : `${localReviewStep(localReviewCommand)}\n`}${drafts ? draftPullRequestStep({ ticket, prOpenCommand, prReview, keywords, read }) : readyPullRequestStep({ ticket, prOpenCommand, prReview, keywords, read })}
${designTools ? DESIGN_CHECK_DONE : DESIGN_CHECK_DECLINED}

${END_AT_PUSH}
`;
}

/**
 * What a worker is told about a plan a planning run wrote, which no person agreed: nothing when a person's plan, or none, is all it has.
 * @param given the brief's flags
 * @param given.planned whether the plan was written by an unattended planning run
 */
function plannedText({ planned }: { planned: boolean; }): string {
  if (!planned) return "";
  return "Your plan was written by an unattended planning run, not agreed with a person. Put each decision it says it made without a person in your pull request body, under the heading \"Decisions made without a person\", so the reviewer checks each one against the code.\n\n";
}

function workRulesText({ connectors = [], notes }: WorkBriefInputs): string {
  return `
${EVIDENCE_BUDGET_RULE}

Never mark a pull request ready, request a review, merge, force-push, run a workflow, or post to Slack. Those are the person's.

${MISSING_SKILL}

${STALLING_COMMANDS}
${connectorsText(connectors)}${notes?.trim() ? `\n## On this machine\n\n${notes.trim()}\n` : ""}
`;
}

function workOutcomeHeadText({ ticketDir, drafts = true }: WorkBriefInputs): string {
  return `## The outcome file

Write \`${ticketDir}/${OUTCOME_FILE}\` as the last thing you do, with exactly one of:

\`\`\`json
${outcomeExamples([drafts ? "draft-pr" : "ready-pr", "wrong-repo", "done", "checked", "needs-human", "working"])}
\`\`\`

`;
}

function workOutcomeRulesText({ ticket, drafts = true, keywords = DEFAULT_KEYWORDS, numberedSteps = false }: WorkBriefInputs): string {
  return `\`prs\` is an array of \`{repo, url}\` even for one pull request: a \`pr\` field is refused. The Stop hook checks this file and refuses a wrong one, naming the field, so write it again in the same turn.

\`done\`, \`checked\` and \`needs-human\` may each add \`"edit": { "title": "<the title it should have>", "description": "<the whole description it should have>", "why": "<what is wrong, and what shows it>" }\`.

A partial pull request adds \`"partial": "<what remains>"\` to its \`${drafts ? "draft-pr" : "ready-pr"}\` line, the same words as its body's \`Partial:\` line, so the board leaves the ticket open when it merges. When the plan has numbered steps, \`partial\` begins \`step <N> of <M>\`: the board queues step N + 1 when that pull request merges. A step the plan says repeats, such as an open-ended loop of passes, words each pass's \`partial\` and \`Partial:\` line \`pass <N> of step <S> (repeats)\`: its merge does not move the plan on, the board queues the next pass, and the step ends with a \`Partial:\` that names the next step, \`step <S> of <M>\`, or with \`${keywords.closing}\`. A pull request that completes the ticket has no \`partial\`. \`partial\` is what remains of the ticket once every pull request of this run has merged, and only build work a later run does. It is not what one pull request leaves to its sibling in this run, and not an After-merge line of the Done-when: a run whose pull requests finish the ticket together has no \`partial\`. \`partial\` names what is still owed, never what was done: when the pull request's body says \`${keywords.closing} ${ticket.key}\`, the outcome has no \`partial\` at all. The board follows the merged pull request's own \`${keywords.closing}\` or \`Partial:\` declaration when the two disagree, and shows the disagreement on the card.

${DONE_CHECKED_OR_NEEDS_HUMAN}

${PROPOSE_EDIT}

${WORKING_OR_NEEDS_HUMAN}
${numberedSteps ? `\n${STEP_NOTES}\n` : ""}
A person may answer you here after a \`needs-human\` or \`wrong-repo\` outcome. If one does, carry on with what they said, and write the outcome file again as the last thing you do.
`;
}
