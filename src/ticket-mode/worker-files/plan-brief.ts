// @ts-check

/**
 * The planning brief: the brief of a run that plans one ticket, and of a batch of tickets planned together, with the repositories, claims and lessons it is given.
 */

import type { Blocker, Ticket } from "../ticket-source/source.ts";
import { claimsText } from "../plan-claims/path-claims.ts";
import { closedWorkText } from "../brief-text/closed-work-account.ts";
import { quoted, connectorsText, MISSING_SKILL, STALLING_COMMANDS } from "../brief-text/brief-common.ts";
import { PLANNER_SCOPE_RULE } from "../brief-text/brief-scope.ts";
import { PLANNER_TICKET_DECISIONS } from "../brief-text/brief-decisions.ts";
import { PLANNER_EVIDENCE_BUDGET_RULE } from "../brief-text/evidence-budget.ts";
import { BLOCKED_BY_RULE } from "../plan-claims/plan-blockers.ts";
import { MOVE_RULE } from "../pool-ticket-text/after-merge-move.ts";
import { AFTER_MERGE_CHECKS_RULE } from "../after-merge/plan-section.ts";
import { OUTCOME_FILE, outcomeExamples } from "../ticket-source/outcome.ts";
import { lessonsText } from "../retro/lessons-brief.ts";
import type { RepositoryLessons } from "../retro/lessons-brief.types.ts";
import { findingsText, readLine, replanText } from "../brief-text/brief-ticket-text.ts";
import { ORDER_FILE, QUESTION_FILE } from "./run-file-names.ts";
import { PARENT_ONLY_PLAN, PATHS_RULE, PLANNER_DECISIONS } from "./planner-brief-rules.ts";
import { filesText, parentText, replacedText, reposText, ticketCommentsText } from "./brief-sections.ts";
import type { ParentTicket } from "./brief-sections.ts";
import { instructionText } from "../brief-text/instruction-text.ts";
import type { KeptClosedWork } from "../brief-text/closed-work-account.types.ts";
import type { Replan, Finding } from "../brief-text/brief-ticket-text.types.ts";
import { repositoryOfProject } from "../ticket-picking/project-repository.ts";
import type { HeldClaim } from "../plan-claims/path-claims.types.ts";
import type { DenyRule } from "../settings/index.types.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";
import type { CommentsRead } from "../ticket-source/ticket-comments.types.ts";

export type PlanBriefInputs = {
  ticket: Ticket; ticketDir: string; planDir: string; attachments: readonly string[]; parent?: ParentTicket | null;
  clones: Readonly<Record<string, string>>; uncloned?: readonly string[]; run: string; notes?: string; connectors?: readonly string[]; read?: TicketRead; comments?: CommentsRead; blockers?: readonly Blocker[]; findings?: readonly Finding[]; closed?: readonly KeptClosedWork[]; claims?: readonly HeldClaim[]; replan?: Replan;
  lessons?: readonly RepositoryLessons[];
  replaced?: string;
};

export type BatchBriefInputs = {
  tickets: readonly BatchTicket[]; runDir: string; planDir: string; clones: Readonly<Record<string, string>>; uncloned?: readonly string[]; run: string; notes?: string; connectors?: readonly string[]; claims?: readonly HeldClaim[];
  lessons?: readonly RepositoryLessons[];
};

/**
 * What a planning run may not do, beside the machine's own refusals: it reads the repositories and changes none. The git and `gh pr` rules are matched against the calls a command runs, so a search
 * that names one is a read. A command the reader cannot follow is matched as text as well (`unread-commands.ts`).
 */
export const PLANNING_DENY: readonly DenyRule[] = Object.freeze([
  { pattern: "\\bgit(?:\\s+-[Cc]\\s+\\S+|\\s+-[\\w-]+(?:=\\S+)?)*\\s+(?:commit|push|checkout|switch|worktree|add|reset|restore|stash|merge|rebase|cherry-pick|am|apply|rm|mv|clean|tag)\\b",
    reason: "a planning run changes no repository: it reads them, and writes its plan's files and nothing else", readsCalls: true },
  { pattern: "\\bgh\\s+pr\\s+(?:create|edit|ready|merge|close|comment|review)\\b", reason: "a planning run opens and changes no pull request: a worker does, once the plan is attached", readsCalls: true },
  { pattern: "ticket:worktree", reason: "a planning run makes no worktree: it reads the repositories as they are" },
]);

/** One ticket of a batch, as its planning brief names it: the ticket, its downloaded files, and the ticket it is part of. */
export type BatchTicket = Readonly<{ ticket: Ticket; attachments: readonly string[]; parent: ParentTicket | null; read?: TicketRead; comments?: CommentsRead; blockers?: readonly Blocker[]; findings?: readonly Finding[]; closed?: readonly KeptClosedWork[] }>;

/**
 * The host file's `tickets.planner.run` with the tickets it plans, comma-separated, and the folder their plans go in filled in.
 * @param run the host file's `tickets.planner.run` text, with its placeholders
 * @param keys the keys of the tickets the planner plans
 * @param dir the folder the plans go in
 */
const plannerInstruction = (run: string, keys: readonly string[], dir: string): string =>
  instructionText(run, { keys: keys.join(", "), key: keys.join(", "), dir });

/**
 * The `clones` keys, each quoted, for a brief that asks for one of them by name.
 * @param clones the host file's clones: each repository's key and its checkout path
 */
const cloneNames = (clones: Readonly<Record<string, string>>): string => Object.keys(clones).map((name) => `\`${name}\``).join(", ");

/**
 * What a planner is told of a ticket's repository: its project's, from the address in the project's summary (`project-repo.ts`), which is the default for
 * its `repo` unless the work belongs in another repository. A project naming none leaves the choice to the planner. PURE.
 * @param ticket the ticket whose project names the repository
 * @param clones the host file's clones: each repository's key and its checkout path
 * @param uncloned the organisation's repositories with no clone on this machine
 */
const projectRepoLine = (ticket: Ticket, clones: Readonly<Record<string, string>>, uncloned: readonly string[] = []): string => {
  const repo = repositoryOfProject(ticket.projectSummary, [...Object.keys(clones), ...uncloned]);
  const project = ticket.project === null ? "No project" : `Its project, ${ticket.project},`;
  return repo === null
    ? `${project} names no repository on this machine, so the plan names the one its work lands in.`
    : `${project} names the repository \`${repo}\`: the plan's \`repo\` is \`${repo}\` unless the work belongs in another repository, which the plan names.`;
};

/**
 * The organisation's live repositories this machine has no clone of (A11-355), for a planner to choose from beside the clones: the board clones one when a plan names it, so a ticket whose work belongs in a repository nobody cloned is planned
 * into it. Empty when there are none, or the organisation could not be listed. PURE.
 * @param uncloned the names of the organisation's repositories with no clone on this machine
 */
const unclonedText = (uncloned: readonly string[]): string => (uncloned.length === 0 ? "" : `

These repositories of the organisation are not cloned on this machine yet. They are as good a choice as the ones above: name one, and the board clones it before a worker starts. You cannot read them, so plan from the ticket.

${uncloned.map((name) => `- \`${name}\``).join("\n")}`);

/**
 * The planning run's brief, as markdown: plan the ticket with this machine's planner, change no code, and leave the plan's files in `planDir`
 * for the board to attach. `run` is the host file's `tickets.planner.run`, with the ticket and the folder filled in. `replaced` is why the board replaced the run's planner with this fresh one, when it did.
 * @param brief the planning run's inputs, as one object
 * @param brief.ticket the ticket to plan
 * @param brief.ticketDir the ticket's own folder, where the outcome file goes
 * @param brief.planDir the folder the plan's files go in
 * @param brief.attachments the paths of the ticket's downloaded files
 * @param brief.parent the parent ticket and its files, or null for a ticket with no parent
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

${projectRepoLine(ticket, clones, uncloned)}
${ticketCommentsText({ comments, ticket, audience: "plan" })}
`;
}

function planContextText({ attachments, parent = null, blockers = [], findings = [], closed = [], replan, clones, uncloned = [], claims = [], lessons = [] }: PlanBriefInputs): string {
  const repos = reposText(clones);
  return `## Files from the ticket

${filesText(attachments)}
${parentText(parent)}${findingsText(blockers, findings)}${closedWorkText(closed, "plan")}${replanText(replan)}
## The repositories on this machine

Read them to plan, but never change them, commit in them or change their branches:

${repos}${unclonedText(uncloned)}

${claimsSection(claims)}${lessonsText(lessons, "planner")}
`;
}

function planInstructionText({ ticket, run, planDir }: PlanBriefInputs): string {
  const instruction = plannerInstruction(run, [ticket.key], planDir);
  return `## What to do

${instruction}

${PARENT_ONLY_PLAN}

${PLANNER_DECISIONS}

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

${STALLING_COMMANDS}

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

function batchRepositoriesText({ clones, uncloned = [], claims = [], lessons = [] }: BatchBriefInputs): string {
  return `## The repositories on this machine

Read them to plan, but never change them, commit in them or change their branches:

${reposText(clones)}${unclonedText(uncloned)}

${claimsSection(claims, BATCH_CLAIMS_BULLET)}${lessonsText(lessons, "planner")}
`;
}

function batchInstructionText({ tickets, run, planDir }: BatchBriefInputs): string {
  const keys = tickets.map(({ ticket }) => ticket.key);
  return `## What to do

${plannerInstruction(run, keys, planDir)}

${PARENT_ONLY_PLAN}

${PLANNER_DECISIONS}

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

function batchPlansText({ planDir, clones, uncloned = [], connectors = [], notes }: BatchBriefInputs): string {
  return `## Where the plans go

Write everything in \`${planDir}\`, and nowhere else:

- \`${planDir}/<KEY>/\` for each ticket above holds that ticket's plan files, or a \`${QUESTION_FILE}\` when its plan needs an item of the escalation list. The board attaches each plan file to its own ticket under its file name. Write only markdown files there, each 1 MB or less: anything else stops the board attaching that ticket's plan. A question about one ticket does not stop the others, so plan the rest. ${PATHS_RULE}
- \`${planDir}/${ORDER_FILE}\` is one object with an entry for each ticket: \`{ "<KEY>": { "repo": "<repository>", "after": ["<KEY>", ...], "wait": "merged" } }\`, where \`wait\` is optional and changes nothing (HEY-184). \`repo\` is the repository the ticket's work lands in, or \`null\` for a ticket with a question. A ticket's \`repo\` is its project's repository, named with it above, unless its work belongs in another repository. It must be exactly one of these names, which are the host file's \`clones\` keys: ${cloneNames(clones)}${uncloned.length === 0 ? "" : `, or one of the repositories of the organisation that are not cloned yet, which the board clones for you: ${uncloned.map((name) => `\`${name}\``).join(", ")}`}. A name is not the folder its checkout sits in, so never take a \`repo\` from a path: the board refuses any other name, and hands that ticket to a person. \`after\` names the tickets of this batch whose work it needs first. Name only tickets of this batch, never the ticket itself, and make no cycle. The board records each one in the tracker as blocking the ticket, and its worker starts only once they are done, or, where it stacks on one, on that one's branch.

How \`wait\` says how a ticket waits on each ticket in its \`after\`:

- A ticket waits until every ticket in its \`after\` has merged, in the same repository or another, and then starts on the default branch. Its pull request is based on the default branch: GitHub will not auto-merge a pull request stacked on another's (HEY-184), so the board starts no stacked run, and \`wait\` no longer changes that. \`"wait": "merged"\` and no \`wait\` mean the same. Where a plan says "wait until X merges", that is what the board does already.
- Order a ticket after another only when it needs that ticket's code, or both must change the same file. Tickets whose paths do not overlap get no \`after\` and run side by side: a shared folder, or the same area of the code, is no reason to order them. The board holds back a run whose paths overlap a run already in progress, so \`after\` is what keeps two tickets that change one file in turn, and a folder two tickets of the batch both claim is sent back once until each claims its own files.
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

${projectRepoLine(ticket, clones, uncloned)}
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

/**
 * The brief's section on the paths other tickets hold and how to plan beside them (A11-212): the list, printed from the same array the board writes to the run's claims file, and the rules that keep tickets side by side.
 * `extra` is a bullet added after the rules. PURE.
 * @param claims the paths other tickets hold
 * @param extra a bullet added after the rules, or nothing
 */
function claimsSection(claims: readonly HeldClaim[], extra = ""): string {
  return `## Paths other tickets hold

Every other ticket queued or running holds these paths. The board holds this ticket back for any file it shares with one of them, so plan it to run beside them:

${claimsText(claims)}

- **Claim the narrowest paths that hold the change:** files, or a folder only this ticket writes into. Never a shared parent such as a repository's whole \`test/\` or \`captures/\`. The board refuses a plan that claims a folder another queued or running ticket writes into, and names the narrower paths to use.
- **Plan around the held paths where the design allows:** per-feature folders, per-feature test data beside its tests, and no edit to a shared registration point that another ticket already prepared. Say in the plan, under \`## Overlaps that remain\`, which held paths it still shares and why.
- **A shared integration point many tickets would edit** (a route table, a registry, a fixtures file) is named in the plan of the ticket that first creates it. That ticket prepares it, with per-feature entries or placeholders, so later tickets do not edit it.
- **Steps:** prefer steps that can be worked side by side over a chain. A step depends on another only when it needs that step's code, never just because they touch the same folder. The board queues a ticket's next step after the last one has merged, so "side by side" is between tickets, and between a step and the tickets beside it: give each step only the paths it needs.
${extra}`;
}
