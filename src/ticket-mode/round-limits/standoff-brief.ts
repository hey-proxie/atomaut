// @ts-check
import { AUTOMATIC_RANK } from "../auto-answers/entry.ts";
import { connectorsText, MISSING_SKILL, quoted, STALLING_COMMANDS } from "../brief-text/brief-common.ts";
import { PLANNER_TICKET_DECISIONS } from "../brief-text/brief-decisions.ts";
import { readLine } from "../brief-text/brief-ticket-text.ts";
import { ESCALATION_RULE } from "../decisions/escalation.ts";
import { outcomeExamples } from "../ticket-source/outcome.ts";
import { STANDOFF_DECISION_FILE } from "./standoff-files.ts";
import { OUTCOME_FILE } from "../worker-files/worker-files.ts";
import type { AmendedPlanFolders } from "./cap-brief.types.ts";
import type { DecisionStepsInput, MachineNotesInput, StandoffFactsInput, StandoffHeadingInput, StandoffPlanBriefInput } from "./standoff-brief.types.ts";

/** What the brief says of an amendment: how the amended plan is written and attached, or, on a machine whose tracker takes no plans (`takesPlans` false), that none can be amended and the decision is upheld or overridden instead (A11-553). The amended plan is copied from `pathsDirectory` into `planDir`. PURE. */
const amendText = ({ takesPlans, pathsDirectory, planDir }: AmendedPlanFolders): string =>
  takesPlans
    ? `Copy the plan's files from \`${pathsDirectory}\` into \`${planDir}\`, change the decision's own line, and add a bullet for the change under \`## Decisions made without a person\` that starts \`Technical:\` or \`Product:\` and gives its reason. Change nothing else in the plan, except its \`## Ticket decisions\` section, which gets a bullet for each Decision of the ticket it does not cover yet, and its \`## After-merge checks\` section, which gets any After-merge line of the ticket it leaves out. The board attaches the amended plan to the ticket, and the reviewer re-reviews the pull request bound by it.`
    : "This machine attaches no plans, so you cannot amend one: decide `upheld`, or `overridden` when the review is a defect, and never `amended`.";

const standoffHeadingText = ({ ticket, read }: StandoffHeadingInput): string => `# ${ticket.key}: stand-off round (deciding agent) for ${ticket.title}

A reviewer and a worker still disagree, and the worker kept its code: it disputes a decision, or it says the review is wrong. You are the deciding agent of this ticket: you settle the dispute, so it does not go to a person. You are unattended: nobody will answer a question, so decide, write your decision, and end by writing the outcome file below. You change no code and open no pull request.

## The ticket

${ticket.url}

${readLine(read)}${quoted(ticket.description)}

`;

const standoffFactsText = ({ list, feedback, plan }: StandoffFactsInput): string => `## The pull requests

${list}

## The stand-off

${feedback}

## The plan

${plan}

`;

const decisionStepsText = ({ folder, ticketDir, pathsDirectory, planDir, takesPlans }: DecisionStepsInput): string => `## What to do

1. **Check the facts yourself before you decide.** Read the review, the reply and the re-review above, the plan, the ticket's Decisions, the code the pull requests change (it is in the worktrees under \`${folder}\`), and the ADRs. Then read what the dispute turns on, with read-only \`gh api\`, \`gh pr view\` and \`gh pr diff --name-only\`: the ruleset or setting a decision names, the diff's file list, the check runs. Quote what you read in your reason. For a plan decision about a ruleset the evidence is the ruleset's own setting; for a review that cites files, it is the diff's file list.
2. **Uphold** when the reviewer is right, or the worker's evidence does not show the decision cannot be met, or you are not confident. Change no plan file. The worker will act on the review's reasons. Upholding merges nothing, so it is the safe default: a dispute you cannot settle with confidence is upheld, not escalated.
3. **Amend** a decision of the plan when it cannot be met or the worker's evidence shows it is wrong. ${amendText({ takesPlans, pathsDirectory, planDir })}
4. **Override** only a reviewer defect: a review whose block cites paths that are not in the pull request's diff, or asks for what a Decision of the ticket rules out. Check it against the diff's file list and the Decision, and quote both. The board then writes your decision into the ticket's Decisions and the reviewer re-reviews bound by it; no code changes. Never override a security finding or a test failure: the board checks the review's text for a security finding and the pull request's required checks for a red one, refuses an override that trips either, and records it as upheld.
5. **Whose decision is it.** A decision under a \`## Decisions\` heading headed \`the deciding agent\` or \`the planner\` is the organisation's own: you may amend it. ${AUTOMATIC_RANK} Every other \`## Decisions\` heading is a person's: you neither amend it nor override a review that asks for it. If the worker is right that a person's decision cannot be met, stop with a \`needs-human\` outcome that names the \`contradicts\` item.
6. Write \`${ticketDir}/${STANDOFF_DECISION_FILE}\`: \`{ "decision": "amended" | "upheld" | "overridden", "reason": "<one or two sentences, with the evidence you read>" }\`. The reason is written into the ticket's Decisions under your name, and shown to the worker and to the person if the stand-off reaches one.

`;

const sharedRulesText = (): string => `Escalate only an item of the escalation list below, with a \`needs-human\` outcome that names it: spending money, credentials and security settings are \`access\`; publishing and anything outward-facing is \`outward\`; deleting data is \`discard\`.

${ESCALATION_RULE}

${PLANNER_TICKET_DECISIONS}

${MISSING_SKILL}

${STALLING_COMMANDS}
`;
const machineNotesAndOutcomeText = ({ connectors, notes, ticketDir }: MachineNotesInput): string => `${connectorsText(connectors)}${notes?.trim() ? `\n## On this machine\n\n${notes.trim()}\n` : ""}
## The outcome file

Write \`${ticketDir}/${OUTCOME_FILE}\` as the last thing you do, after \`${STANDOFF_DECISION_FILE}\`, with exactly one of:

\`\`\`json
${outcomeExamples(["reviewed", "needs-human"])}
\`\`\`

Write \`reviewed\` when you have written your decision; the Stop hook refuses it until \`${STANDOFF_DECISION_FILE}\` is there and says amended, upheld or overridden. A person may answer you here after a \`needs-human\` outcome. If one does, carry on with what they said, and write the outcome file again as the last thing you do.
`;

/**
 * The DECIDING AGENT's round for a STAND-OFF, as markdown. Either a re-review stayed not convinced at an unchanged head and the worker's reply disputes a decision of the plan or the ticket, or the worker answered a block that stood past the limit
 * with a reply and no push. The round starts as the deciding agent, with the review, the reply and the re-review (`feedback`), checks the facts itself with read-only `gh`, and DECIDES: it amends a decision of the plan (the reviewer then re-reviews bound by the amendment), upholds the
 * decision and the review (the worker then acts on the reviewer's reasons), or overrides a review that is a defect (the reviewer re-reviews bound by the Decision the board writes). The board writes the decision into the ticket's Decisions, refuses an override of a security finding or a
 * test failure, and records it as upheld. A decision under a person's heading is a person's: contradicting one is the `contradicts` item. `takesPlans` false says the tracker attaches no plans, so the brief tells the agent not to amend; `connectors` and `read` are as the worker's brief has them.
 *
 * @param given the round's facts, as the caller has them
 * @param given.ticket the ticket the round is for
 * @param given.folder the folder the code worktrees are under
 * @param given.ticketDir the ticket's folder, where the decision and the outcome files are written
 * @param given.planDir the folder an amended plan is copied into
 * @param given.pathsDirectory the folder the plan's files were downloaded to
 * @param given.planNames the names of the plan's files
 * @param given.prs the pull requests of the ticket
 * @param given.feedback the review, the worker's reply and the re-review, as text
 * @param given.notes what is known about this machine, or none
 * @param given.connectors the connectors the agent may use
 * @param given.read the ticket as it was read, when it was read
 * @param given.takesPlans whether the tracker attaches plans, true by default
 */
export function standoffPlanBriefText({ ticket, folder, ticketDir, planDir, pathsDirectory, planNames, prs, feedback, notes, connectors = [], read, takesPlans = true }: StandoffPlanBriefInput): string {
  const list = prs.map(({ url }) => `- ${url}`).join("\n");
  const plan = planNames.length === 0 ? `The board found no plan file in \`${pathsDirectory}\`: read the plan on the ticket (${ticket.url}).` : `The plan's files, as the board last downloaded them, are in \`${pathsDirectory}\`: ${planNames.map((name) => `\`${name}\``).join(", ")}.`;
  return `${standoffHeadingText({ ticket, read })}${standoffFactsText({ list, feedback, plan })}${decisionStepsText({ folder, ticketDir, pathsDirectory, planDir, takesPlans })}${sharedRulesText()}${machineNotesAndOutcomeText({ connectors, notes, ticketDir })}`;
}
