// @ts-check

/**
 * The review brief: the brief of a run that answers the review and feedback on pull requests, or a stand-off, or a change of the ticket's Decisions, and that ends with the outcome file the board reads.
 */

import type { PullRequest } from "../queue/queue-entries-and-outcomes.ts";
import type { ReleasedWait } from "../queue/queue-blocker-wait.ts";
import type { Ticket } from "../ticket-source/source.ts";
import type { TicketRead } from "../ticket-source/ticket-read.ts";
import { diffText, readLine } from "../brief-text/brief-ticket-text.ts";
import { heldText } from "../ci-spend/rules.ts";
import { changeApartFromRecords, isSameApartFromRecords, withoutBoardRecords } from "../decisions/board-records.ts";
import { decisionsChangedSection, recordsLinksOnly, type DecisionsChange } from "../decisions/decisions-change.ts";
import { connectorsText, MISSING_SKILL, quoted, STALLING_COMMANDS } from "../brief-text/brief-common.ts";
import { ESCALATION_RULE } from "../decisions/escalation.ts";
import { OUTCOME_FILE, outcomeExamples } from "../ticket-source/outcome.ts";
import { RELAY_DECISION, TICKET_DECISIONS } from "../brief-text/brief-decisions.ts";
import { LIVE_CHECK_RULE, SCOPE_RULE } from "../brief-text/brief-scope.ts";
import { EVIDENCE_BUDGET_RULE } from "../brief-text/evidence-budget.ts";
import { releasedWaitText, replacedText } from "./brief-sections.ts";
import { CHECKS_NOT_STARTED, DECISIONS_REVIEWED, OWN_PROCESS_WAIT, UNMEETABLE_FINDING } from "./review-brief-rules.ts";
import { PLAN_DEVIATION } from "./worker-brief-rules.ts";
import { reviewRoundOf, type Round } from "./review-rounds.ts";

export type ReviewBriefInputs = {
  ticket: Ticket; folder: string; ticketDir: string; prs: readonly PullRequest[]; notes?: string; reviewNotes?: string;
  connectors?: readonly string[]; resumed: boolean; feedback?: string; asked?: boolean; decisions?: boolean; standoff?: boolean; conflict?: string; prReview?: string | null; read?: TicketRead; previous?: TicketRead; held?: string; released?: readonly ReleasedWait[];
  replaced?: string; boardRecords?: readonly string[];
};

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
 * @param brief the review run's inputs, as one object
 * @param brief.ticket the ticket the pull requests belong to
 * @param brief.folder the ticket's own folder, where the worker's worktrees are
 * @param brief.ticketDir the ticket's folder on the board, where the outcome file goes
 * @param brief.prs the pull requests to review, each with its repository
 * @param brief.notes the host file's notes on how this machine works
 * @param brief.reviewNotes the host file's notes on how this machine's pull requests are checked and reviewed
 * @param brief.connectors the connector tools the run may call
 * @param brief.resumed whether the worker wrote these pull requests itself, in this conversation
 * @param brief.feedback the new feedback this round answers, when it answers any
 * @param brief.asked whether a person asked for this round
 * @param brief.decisions whether the round was started because the ticket's Decisions changed
 * @param brief.standoff whether this round is a stand-off round
 * @param brief.conflict the conflict lines the board handed the run back for, when it did
 * @param brief.prReview the pre-PR review skill the round runs before its push, or null for none
 * @param brief.read the ticket as it was read, when it was read
 * @param brief.previous the ticket as the round before this one read it, when that is known
 * @param brief.held why the run is held back, when it is
 * @param brief.released the waits the board let the run go from
 * @param brief.replaced why the board replaced the run's agent with this fresh one, when it did
 * @param brief.boardRecords the Decisions entries the board wrote for the record, which are no change
 */
export function reviewBriefText(brief: ReviewBriefInputs): string {
  const { previous, read } = brief;
  const round = reviewRoundOfBrief(brief);
  const anyChange = previous === undefined || read === undefined ? null : changeApartFromRecords(previous.description, read.description, brief.boardRecords);
  const change = recordsLinksOnly(anyChange) ? null : anyChange;
  return `${reviewHeadText(brief, round, change)}${reviewRequestText(brief, round)}${reviewRulesText(brief)}${reviewOutcomeText(brief, round, change)}`;
}

function reviewRoundOfBrief({ resumed, standoff = false, feedback, asked = false, decisions = false, conflict, prReview = null }: ReviewBriefInputs): Round {
  const who = resumed
    ? "You wrote these pull requests earlier in this conversation."
    : "Another worker wrote these pull requests, and its conversation could not be found: read each pull request's diff and the ticket before you change anything.";
  return reviewRoundOf({ who, standoff, feedback, asked, decisions, conflict, prReview });
}

function reviewHeadText({ ticket, held, released = [], replaced, read, previous, boardRecords }: ReviewBriefInputs, round: Round, change: DecisionsChange | null): string {
  return `# ${ticket.key}: ${round.title} for ${ticket.title}

${change === null ? "" : `${decisionsChangedSection(change)}\n`}${heldText(held)}${releasedWaitText(released)}${replacedText(replaced)}${round.opening}

## The ticket

${ticket.url}

${readLine(read)}${quoted(ticket.description)}
${changedText(previous, read, boardRecords)}
`;
}

function reviewRequestText({ prs, folder }: ReviewBriefInputs, round: Round): string {
  const list = prs.map(({ repo, url }) => `- ${url}, worked in \`${folder}/${repo}\``).join("\n");
  return `## The pull requests

${list}

## What to do

${round.steps}

${ESCALATION_RULE}

${TICKET_DECISIONS}

${RELAY_DECISION}

${SCOPE_RULE}

`;
}

function reviewRulesText({ connectors = [], reviewNotes, notes }: ReviewBriefInputs): string {
  return `${LIVE_CHECK_RULE}

${EVIDENCE_BUDGET_RULE}

${OWN_PROCESS_WAIT}

## When no check has started

${CHECKS_NOT_STARTED}

Never merge, approve, request a review, force-push, run a workflow, or post to Slack. Those are the person's.

${MISSING_SKILL}

${STALLING_COMMANDS}
${connectorsText(connectors)}${machineNotes(reviewNotes, notes)}
`;
}

function reviewOutcomeText({ ticketDir }: ReviewBriefInputs, round: Round, change: DecisionsChange | null): string {
  return `## The outcome file

Write \`${ticketDir}/${OUTCOME_FILE}\` as the last thing you do, with exactly one of:

\`\`\`json
${round.answersReview === true ? outcomeExamples(["reviewed", "working", "needs-human"]) : outcomeExamples(["reviewed", "needs-human"])}
\`\`\`

${round.answersReview === true ? `${UNMEETABLE_FINDING}\n\n${PLAN_DEVIATION}\n\n` : ""}${round.reviewed}${change === null ? "" : ` ${DECISIONS_REVIEWED}`} A person may answer you here after a \`needs-human\` outcome. If one does, carry on with what they said, and write the outcome file again as the last thing you do.
`;
}

/** The machine sections the review brief carries: the how-this-machine-reviews section when `reviewNotes` is set and the on-this-machine section when `notes` is set, each empty otherwise. `reviewNotes` and `notes` are the two machine notes. */
function machineNotes(reviewNotes: string | undefined, notes: string | undefined): string {
  return `${reviewNotes?.trim() ? `\n## How this machine reviews\n\n${reviewNotes.trim()}\n` : ""}${notes?.trim() ? `\n## On this machine\n\n${notes.trim()}\n` : ""}`;
}

/**
 * The review round's section on a ticket that changed since the round before it read it: when each text was read and last updated, the lines that differ, and the text the round read before (A11-167). Nothing
 * when the description is the same, or when the round before it is not known.
 * @param previous the ticket as the round before this one read it, or undefined when that is not known
 * @param read the ticket as this round read it, or undefined when it was not read
 * @param records the board's own entries, which make no difference
 */
function changedText(previous: TicketRead | undefined, read: TicketRead | undefined, records: readonly string[] | undefined): string {
  if (previous === undefined || read === undefined || isSameApartFromRecords(previous.description, read.description, records)) return "";
  const when = (text: TicketRead): string => (text.updatedAt === null ? `read at ${new Date(text.readAt).toISOString()}` : `last updated ${text.updatedAt}`);
  return `
### The ticket changed since your last round

The description above is the latest (${when(read)}). Your last round read it when it was ${when(previous)}. These lines differ:

${diffText(withoutBoardRecords(previous.description, records), withoutBoardRecords(read.description, records))}

The description your last round read:

${quoted(previous.description)}

Check your pull requests against the new text, and say in your reply what the change meant for them.
`;
}
