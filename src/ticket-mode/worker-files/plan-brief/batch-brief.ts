// @ts-check
/** The brief of a run that plans a batch of tickets together. */
import { AFTER_MERGE_CHECKS_RULE } from "../../after-merge/plan-section/format.ts";
import { connectorsText, MISSING_SKILL, quoted,STALLING_COMMANDS } from "../../brief-text/brief-common.ts";
import { PLANNER_TICKET_DECISIONS } from "../../brief-text/brief-decisions.ts";
import { PLANNER_SCOPE_RULE } from "../../brief-text/brief-scope.ts";
import { findingsText,readLine } from "../../brief-text/brief-ticket-text.ts";
import { closedWorkText } from "../../brief-text/closed-work-account.ts";
import { PLANNER_EVIDENCE_BUDGET_RULE } from "../../brief-text/worker-rules/evidence-budget.ts";
import { STRATEGY_RULE } from "../../competition/board/brief-text.ts";
import { MOVE_RULE } from "../../pool-ticket-text/after-merge-move.ts";
import { lessonsText } from "../../retro/lessons-brief.ts";
import { OUTCOME_FILE, outcomeExamples } from "../../ticket-source/outcome.ts";
import { filesText,reposText, ticketCommentsText } from "../brief-sections.ts";
import type { BatchTicket } from "../plan-brief.types.ts";
import { PARENT_ONLY_PLAN, PATHS_RULE,PLANNER_DECISIONS } from "../planner-brief-rules.ts";
import { ORDER_FILE,QUESTION_FILE } from "../run-file-names.ts";
import type { BatchBriefInputs } from "./batch-brief.types.ts";
import { claimsSection, cloneNames, plannerInstruction, projectRepositoryLine,unclonedText } from "./planner-sections.ts";

/**
 * A batch planning run's brief, as markdown: plan every ticket in `tickets` in one run, change no code, and leave a folder of plan files (or a
 * question) per ticket, and the batch's order, in `planDir`. `runDir` holds the run's outcome file. `run` is the host file's
 * `tickets.planner.run`, with the tickets and the folder filled in.
 * @param brief the batch's inputs, as one object
 * @param brief.tickets the tickets the batch plans, each with its files and its parent
 * @param brief.runDir the folder that holds the run's outcome file
 * @param brief.planDir the folder the batch's plans and order go in
 * @param brief.clones the host file's clones: each repository's key and its checkout path
 * @param brief.uncloned the organisation's repositories with no clone on this machine
 * @param brief.run the host file's planner command, with the tickets and the folder filled in
 * @param brief.notes the host file's notes on how this machine works
 * @param brief.connectors the connector tools the run may call
 * @param brief.claims the paths other tickets hold
 * @param brief.lessons the lessons of the repositories the batch's tickets are planned for, read as the run starts while tickets.lessons is on; none otherwise
 * @param brief.guidance the project guidance of those repositories, or empty
 * @param brief.competitive whether a plan may ask for two builds
 */
export function batchPlanBriefText(brief: BatchBriefInputs): string {
  return `${batchHeadText(brief)}${batchRepositoriesText(brief)}${batchInstructionText(brief)}${batchRulesText()}${batchPlansText(brief)}${batchOutcomeText(brief)}`;
}

function batchHeadText({ tickets, clones, uncloned = [] }: BatchBriefInputs): string {
  const keys = tickets.map(({ ticket }) => ticket.key);
  return `# Plan ${keys.length} tickets together: ${keys.join(", ")}

You are an unattended planner. Nobody will answer a question. A person queued these tickets together, so they are likely linked: plan them as one batch, and change no code. Make no worktree, commit, push or pull request. A worker implements each plan once the board has attached it to its ticket.
${tickets.map((member) => batchTicketText(member, clones, uncloned)).join("")}
`;
}

function batchRepositoriesText({ clones, uncloned = [], claims = [], lessons = [], guidance = "" }: BatchBriefInputs): string {
  return `## The repositories on this machine

Read them to plan, but never change them, commit in them or change their branches:

${reposText(clones)}${unclonedText(uncloned)}

${claimsSection(claims, BATCH_CLAIMS_BULLET)}${guidance}${lessonsText(lessons, "planner")}
`;
}

function batchInstructionText({ tickets, run, planDir, competitive = false }: BatchBriefInputs): string {
  const keys = tickets.map(({ ticket }) => ticket.key);
  return `## What to do

${plannerInstruction(run, keys, planDir)}

${PARENT_ONLY_PLAN}

${competitive ? `${STRATEGY_RULE}\n\n` : ""}${PLANNER_DECISIONS}

${PLANNER_SCOPE_RULE}

${PLANNER_TICKET_DECISIONS}

${PLANNER_EVIDENCE_BUDGET_RULE}

`;
}

function batchRulesText(): string {
  return `${MOVE_RULE}

${AFTER_MERGE_CHECKS_RULE}

${MISSING_SKILL}

${STALLING_COMMANDS}

`;
}

/** How `wait` says how a ticket of a batch waits on each ticket in its `after`. */
const WAIT_RULES = `- With no \`wait\`, a ticket starts once the branch of the ticket in its \`after\` is pushed, when both land in the same repository: it builds on that branch, and opens its pull request on the default branch once that one has merged (HEY-184: GitHub will not auto-merge a stacked pull request). With more than one of them unfinished, it waits until one is left.
- With \`"wait": "merged"\` it waits until that ticket has merged. Use it where the work needs the change live, such as fleet state, a deployed or released package, or a published artifact.
- A ticket in another repository is always waited for until it merges.
`;

function batchPlansText({ planDir, clones, uncloned = [], connectors = [], notes }: BatchBriefInputs): string {
  return `## Where the plans go

Write everything in \`${planDir}\`, and nowhere else:

- \`${planDir}/<KEY>/\` for each ticket above holds that ticket's plan files, or a \`${QUESTION_FILE}\` when its plan needs an item of the escalation list. The board attaches each plan file to its own ticket under its file name. Write only markdown files there, each 1 MB or less: anything else stops the board attaching that ticket's plan. A question about one ticket does not stop the others, so plan the rest. ${PATHS_RULE}
- \`${planDir}/${ORDER_FILE}\` is one object with an entry for each ticket: \`{ "<KEY>": { "repo": "<repository>", "after": ["<KEY>", ...], "wait": "merged" } }\`, where \`wait\` is optional. \`repo\` is the repository the ticket's work lands in, or \`null\` for a ticket with a question. A ticket's \`repo\` is its project's repository, named with it above, unless its work belongs in another repository. It must be exactly one of these names, which are the host file's \`clones\` keys: ${cloneNames(clones)}${uncloned.length === 0 ? "" : `, or one of the repositories of the organisation that are not cloned yet, which the board clones for you: ${uncloned.map((name) => `\`${name}\``).join(", ")}`}. A name is not the folder its checkout sits in, so never take a \`repo\` from a path: the board refuses any other name, and hands that ticket to a person. \`after\` names the tickets of this batch whose work it needs first. Name only tickets of this batch, never the ticket itself, and make no cycle. The board records each one in the tracker as blocking the ticket, and its worker starts only once they are done, or, where it stacks on one, on that one's branch.

How \`wait\` says how a ticket waits on each ticket in its \`after\`:

${WAIT_RULES}- Order a ticket after another only when it needs that ticket's code, or both must change the same file. Tickets whose paths do not overlap get no \`after\` and run side by side: a shared folder, or the same area of the code, is no reason to order them. The board holds back a run whose paths overlap a run already in progress, so \`after\` is what keeps two tickets that change one file in turn, and a folder two tickets of the batch both claim is sent back once until each claims its own files.
${connectorsText(connectors)}${notes?.trim() ? `\n## On this machine\n\n${notes.trim()}\n` : ""}
`;
}

function batchOutcomeText({ runDir }: BatchBriefInputs): string {
  return `## The outcome file

Write \`${runDir}/${OUTCOME_FILE}\` as the last thing you do, after every plan, question and \`${ORDER_FILE}\`, with exactly one of:

\`\`\`json
${outcomeExamples(["planned", "needs-human"])}
\`\`\`

Write \`planned\` once every ticket has its plan files or its \`${QUESTION_FILE}\`. A \`needs-human\` outcome hands every ticket of the batch back to a person, so write it only when no ticket can be planned without an item of the escalation list, and name the item in \`escalation\`. A person may answer you here after a \`needs-human\` outcome, and after a \`planned\` one that leaves a \`${QUESTION_FILE}\`: the board keeps this terminal open for them. If one does, finish the plans with what they said: once a person answers a ticket's question, replace that ticket's \`${QUESTION_FILE}\` with its plan files, and write the outcome file again as the last thing you do.
`;
}

/**
 * One ticket's section of a batch's brief. Its description is quoted, as a parent's is, so its headings cannot read as the brief's.
 * @param member one ticket of the batch, with its files, its parent and what was read of it
 * @param member.ticket the ticket
 * @param member.attachments the paths of the ticket's downloaded files
 * @param member.parent the parent ticket and its files, or null
 * @param member.read the ticket as it was read, when it was read
 * @param member.comments the ticket's comments, when they were read
 * @param member.blockers the tickets the ticket waited on
 * @param member.findings the saved files of what the blockers' merged pull requests found
 * @param member.closed the closed work the plan keeps out of its scope
 * @param clones the host file's clones: each repository's key and its checkout path
 * @param uncloned the organisation's repositories with no clone on this machine
 */
function batchTicketText({ ticket, attachments, parent, read, comments, blockers = [], findings = [], closed = [] }: BatchTicket, clones: Readonly<Record<string, string>>, uncloned: readonly string[]): string {
  return `
## ${ticket.key}: ${ticket.title}

${ticket.url}

${readLine(read)}${quoted(ticket.description)}

${projectRepositoryLine(ticket, clones, uncloned)}
${ticketCommentsText({ comments, ticket, audience: "plan", heading: `### Comments on ${ticket.key}` })}
### Files from ${ticket.key}

${filesText(attachments)}
${batchParentPartText({ ticket, parent })}${findingsText(blockers, findings).replace(/^\n## /, "\n### ")}${closedWorkText(closed, "plan").replace(/^\n## /, "\n### ")}`;
}

function batchParentPartText({ ticket, parent }: Pick<BatchTicket, "ticket" | "parent">): string {
  if (parent === null) return "";
  return `
### ${ticket.key} is part of ${parent.ticket.key}: ${parent.ticket.title}

${parent.ticket.url}

${quoted(parent.ticket.description)}

#### Files from ${parent.ticket.key}

${filesText(parent.attachments)}
`;
}

/** The bullet the batch brief adds to its section on the paths other tickets hold: its own tickets are held against each other. */
const BATCH_CLAIMS_BULLET = `- **The tickets of this batch are held against each other the same way:** a folder two of them claim is sent back once, unless \`${ORDER_FILE}\` orders them.\n`;
