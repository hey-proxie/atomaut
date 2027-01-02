// @ts-check

/**
 * The planning brief: the brief of a run that plans one ticket, and of a batch of tickets planned together, with the repositories, claims and lessons it is given.
 */

import { AFTER_MERGE_CHECKS_RULE } from "../after-merge/plan-section/format.ts";
import { connectorsText,MISSING_SKILL, WORKER_STALLING_COMMANDS } from "../brief-text/brief-common.ts";
import { PLANNER_TICKET_DECISIONS } from "../brief-text/brief-decisions.ts";
import { PLANNER_SCOPE_RULE } from "../brief-text/brief-scope.ts";
import { findingsText, readLine, replanText } from "../brief-text/brief-ticket-text.ts";
import { closedWorkText } from "../brief-text/closed-work-account.ts";
import { PLANNER_EVIDENCE_BUDGET_RULE } from "../brief-text/worker-rules/evidence-budget.ts";
import { STRATEGY_RULE } from "../competition/board/brief-text.ts";
import { BLOCKED_BY_RULE } from "../plan-claims/plan-blockers.ts";
import { MOVE_RULE } from "../pool-ticket-text/after-merge-move.ts";
import { lessonsText } from "../retro/lessons-brief.ts";
import type { DenyRule } from "../settings/index.types.ts";
import { OUTCOME_FILE, outcomeExamples } from "../ticket-source/outcome.ts";
import { filesText, parentText,replacedText, reposText, ticketCommentsText } from "./brief-sections.ts";
import type { PlanBriefInputs } from "./plan-brief.types.ts";
import { claimsSection, plannerInstruction,projectRepositoryLine, unclonedText } from "./plan-brief/planner-sections.ts";
import { PARENT_ONLY_PLAN, PATHS_RULE,PLANNER_DECISIONS } from "./planner-brief-rules.ts";

/**
 * What a planning run may not do, beside the machine's own refusals: it reads the repositories and changes none. The git and `gh pr` rules are matched against the calls a command runs, so a search
 * that names one is a read. A command the reader cannot follow is matched as text as well (`unread-commands.ts`).
 */
export const PLANNING_DENY: readonly DenyRule[] = Object.freeze([
  { pattern: String.raw`\bgit(?:\s+-[Cc]\s+\S+|\s+-[\w-]+(?:=\S+)?)*\s+(?:commit|push|checkout|switch|worktree|add|reset|restore|stash|merge|rebase|cherry-pick|am|apply|rm|mv|clean|tag)\b`,
    reason: "a planning run changes no repository: it reads them, and writes its plan's files and nothing else", readsCalls: true },
  { pattern: String.raw`\bgh\s+pr\s+(?:create|edit|ready|merge|close|comment|review)\b`, reason: "a planning run opens and changes no pull request: a worker does, once the plan is attached", readsCalls: true },
  { pattern: "ticket:worktree", reason: "a planning run makes no worktree: it reads the repositories as they are" },
]);

/**
 * The planning run's brief, as markdown: plan the ticket with this machine's planner, change no code, and leave the plan's files in `planDir`
 * for the board to attach. `run` is the host file's `tickets.planner.run`, with the ticket and the folder filled in. `replaced` is why the board replaced the run's planner with this fresh one, when it did.
 * @param brief the planning run's inputs, as one object
 * @param brief.ticket the ticket to plan
 * @param brief.ticketDir the ticket's own folder, where the outcome file goes
 * @param brief.planDir the folder the plan's files go in
 * @param brief.attachments the paths of the ticket's downloaded files
 * @param brief.parent the parent ticket and its files, or none for a ticket with no parent
 * @param brief.clones the host file's clones: each repository's key and its checkout path
 * @param brief.uncloned the organisation's repositories with no clone on this machine
 * @param brief.run the host file's planner command, with the ticket and the folder filled in
 * @param brief.notes the host file's notes on how this machine works
 * @param brief.connectors the connector tools the run may call
 * @param brief.read the ticket as it was read, when it was read
 * @param brief.comments the ticket's comments, when they were read
 * @param brief.blockers the tickets the ticket waited on
 * @param brief.findings the saved files of what the blockers' merged pull requests found
 * @param brief.closed the closed work the plan keeps out of its scope
 * @param brief.claims the paths other tickets hold
 * @param brief.replan the replan the board asked for, when it did
 * @param brief.lessons the lessons of the repository the ticket is planned for, read as the run starts while tickets.lessons is on; none otherwise
 * @param brief.guidance the project guidance of that repository, or empty
 * @param brief.competitive whether the plan may ask for two builds
 * @param brief.replaced why the board replaced the planner with this fresh one, when it did
 */
export function planBriefText(brief: PlanBriefInputs): string {
  return `${planTicketText(brief)}${planContextText(brief)}${planInstructionText(brief)}${planRulesText(brief)}${planOutcomeText(brief)}`;
}

function planTicketText({ ticket, replaced, read, clones, uncloned = [], comments }: PlanBriefInputs): string {
  return `# Plan ${ticket.key}: ${ticket.title}

${replacedText(replaced)}You are an unattended planner. Nobody will answer a question. Plan this ticket, and change no code: make no worktree, commit, push or pull request. A worker implements the plan once the board has attached it to the ticket.

## The ticket

${ticket.url}

${readLine(read)}${ticket.description.trim() || "(no description)"}

${projectRepositoryLine(ticket, clones, uncloned)}
${ticketCommentsText({ comments, ticket, audience: "plan" })}
`;
}

function planContextText({ attachments, parent, blockers = [], findings = [], closed = [], replan, clones, uncloned = [], claims = [], lessons = [], guidance = "" }: PlanBriefInputs): string {
  const repos = reposText(clones);
  return `## Files from the ticket

${filesText(attachments)}
${parentText(parent)}${findingsText(blockers, findings)}${closedWorkText(closed, "plan")}${replanText(replan)}
## The repositories on this machine

Read them to plan, but never change them, commit in them or change their branches:

${repos}${unclonedText(uncloned)}

${claimsSection(claims)}${guidance}${lessonsText(lessons, "planner")}
`;
}

function planInstructionText({ ticket, run, planDir, competitive = false }: PlanBriefInputs): string {
  const instruction = plannerInstruction(run, [ticket.key], planDir);
  return `## What to do

${instruction}

${PARENT_ONLY_PLAN}

${competitive ? `${STRATEGY_RULE}\n\n` : ""}${PLANNER_DECISIONS}

${PLANNER_SCOPE_RULE}

${BLOCKED_BY_RULE}

${PLANNER_TICKET_DECISIONS}

${PLANNER_EVIDENCE_BUDGET_RULE}

`;
}

function planRulesText({ planDir }: PlanBriefInputs): string {
  return `${MOVE_RULE}

${AFTER_MERGE_CHECKS_RULE}

${MISSING_SKILL}

${WORKER_STALLING_COMMANDS}

The plan's files go in \`${planDir}\`, and nowhere else. The board attaches each one to the ticket under its file name. Write only markdown files there, each 1 MB or less: anything else stops the board attaching any of them.

`;
}

function planOutcomeText({ connectors = [], notes, ticketDir, planDir }: PlanBriefInputs): string {
  return `${PATHS_RULE}
${connectorsText(connectors)}${notes?.trim() ? `\n## On this machine\n\n${notes.trim()}\n` : ""}
## The outcome file

Write \`${ticketDir}/${OUTCOME_FILE}\` as the last thing you do, with exactly one of:

\`\`\`json
${outcomeExamples(["planned", "needs-human"])}
\`\`\`

Write \`planned\` only when the plan's files are in \`${planDir}\`. A person may answer you here after a \`needs-human\` outcome. If one does, finish the plan with what they said, and write the outcome file again as the last thing you do.
`;
}
