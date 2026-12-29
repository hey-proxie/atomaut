// @ts-check
/**
 * The brief of a new-ticket run whose tickets the board files (HEY-285): the request, choices, mode and repositories of the writer's brief, and in place of the tracker's filing tools the shape of the tickets it writes. PURE.
 */
import { PRIORITIES } from "../../plugins/contracts/tracker-records.ts";
import { MISSING_SKILL, STALLING_COMMANDS } from "../brief-text/brief-common.ts";
import { instructionText } from "../brief-text/instruction-text.ts";
import type { TicketWriterMode } from "../queue/writer-modes.types.ts";
import { formText, OUTCOME_FILE, reposText, requestQuoted } from "../worker-files/worker-files.ts";
import type { BoardFiledBrief } from "./brief.types.ts";
import { ATTACH_DIR } from "./tickets.ts";
import { MAX_CREATED } from "./writer-limits.ts";
/** What each mode asks of the run. */
const MODE_WORDS: Readonly<Record<TicketWriterMode, string>> = {
  quick: "You are unattended. Nobody will answer a question: the skill's unattended create answers its own grill, and you write the ticket.",
  grill: "You are interactive: the person is in this run's terminal. Run the skill's grill with them: ask your questions one at a time, and wait for each answer before the next. Your first message to them is your first question. To ask a question, end your turn with it: the board shows the question to the person and keeps this run, in its terminal, until they answer. Do not write an outcome to ask a question. Write `tickets` only once the grill is done.",
};

/** The shape of the outcome that files tickets. */
const OUTCOME_EXAMPLE = `{ "kind": "tickets", "tickets": [
  { "ref": "epic", "title": "…", "description": "<markdown>", "priority": "medium", "project": "<name>", "labels": ["<name>"], "parent": "A11-12", "blockedBy": ["A11-13"], "relatedTo": [], "attach": ["plan.md"] },
  { "ref": "child", "title": "…", "description": "…", "priority": "medium", "parent": "epic" }
] }`;

/** When a run ends `nothing-to-file` (HEY-555), and what its reason says. */
export const NOTHING_TO_FILE_RULE = "Write `nothing-to-file` when there is no ticket to write: the defect is already fixed on the default branch, or one existing ticket already asks for all of it. The `reason` names the evidence (the commit, the ticket, what you ran), and `tickets` (optional) the existing tickets that fixed it or ask for it. An open ticket that covers only part of the request is not this: write your ticket and name it under \"Possible duplicates\". `needs-human` is only for a run that could not do its work.";

/**
 * The brief.
 * @param brief what it is written from
 */
export function boardFiledBriefText(brief: BoardFiledBrief): string {
  return `${requestPart(brief)}
${workPart(brief)}
${ticketPart(brief)}
${outcomePart(brief.dir)}`;
}

/**
 * The request, the person's choices and the mode.
 * @param brief what the brief is written from
 * @param brief.request the person's request
 * @param brief.mode quick or grill
 * @param brief.placement where the person put the ticket
 * @param brief.form what the form chose
 * @param brief.writing the tracker plugin's writing
 */
function requestPart({ request, mode, placement, form, writing }: BoardFiledBrief): string {
  return `# New ticket: ${request.split("\n", 1)[0].slice(0, 120)}

You are a ticket writer on this machine. A person asked for a ticket on the board. Run the \`a11ign:create-ticket\` skill in full for it: its grill, its plan, and its ticket in the skill's format. **You file nothing. The board files your tickets** from your outcome file, with their relations and plans, when this run ends. Wherever the skill or the instruction below says to create a ticket, set a relation or attach a file, write it in the outcome instead. You are granted no tool that writes to ${writing.label}.

## The request

${requestQuoted(request)}

## The person's choices

${formText(placement, form, writing.priorities)}

## The mode

The board chose this run's mode, and it decides how the run works, whatever the instruction under "What to do" says: \`${mode}\`.

${MODE_WORDS[mode]}
`;
}

/**
 * What the run does, what it checks first and what it may read.
 * @param brief what the brief is written from
 * @param brief.run what the run is told to do
 * @param brief.request the person's request
 * @param brief.mode quick or grill
 * @param brief.dir the run's folder
 * @param brief.clones the repositories' clones
 * @param brief.writing the tracker plugin's writing
 */
function workPart({ run, request, mode, dir, clones, writing }: BoardFiledBrief): string {
  const instruction = instructionText(run, { request, dir, mode });
  return `## What to do

${instruction}

If the instruction above mentions draft files, ignore that: this run writes its tickets as this brief says.

Check the tracker before you write, with the read-only ${writing.label} tools, for an open ticket that already asks for the same thing. Name each one under "Possible duplicates" in the description, with the reason. Read the repositories below to write the Done-when from what the code does today. ${writing.briefNote}

Repositories on this machine (read only; never change them):

${reposText(clones)}

${MISSING_SKILL}

${STALLING_COMMANDS}
`;
}

/**
 * What each ticket holds.
 * @param brief what the brief is written from
 * @param brief.team the team the request set, or null
 * @param brief.pickTeam the team `tickets.pick` lists, or null
 * @param brief.dir the run's folder
 */
function ticketPart({ team, pickTeam, dir }: BoardFiledBrief): string {
  return `## The ticket

- **Title, description, labels, project and goal:** the skill's Steps 5, 7 and 8, as written. The description ends with \`**Repository:** <repo>\`: the form's repository or, when it names none, the one of the repositories below that holds the work, if one clearly does.
- **Team:** you name none. The board files each ticket in the request's team${team === null ? "" : ` (\`${team}\`)`}, else the parent's, else ${pickTeam === null ? "the workspace's only team" : `\`${pickTeam}\``}.
- **Priority:** one of ${PRIORITIES.join(", ")}: the form's when it names one, else the priority the request warrants.
- **Plan:** write the plan and its ADRs as the skill's unattended create form says, with "Decisions made without a person", as \`.md\` files in \`${dir}/${ATTACH_DIR}/\`, and name each under its ticket's \`attach\`. The board attaches each titled \`<KEY>-<name>\`.
- **Several tickets:** an epic is its parent and one child per repository. A run writes at most ${MAX_CREATED} tickets.
`;
}

/**
 * The outcome file the board files from.
 * @param directory the run's folder
 */
function outcomePart(directory: string): string {
  return `## The outcome file
Write \`${directory}/${OUTCOME_FILE}\` as the last thing you do, with exactly one of:

\`\`\`json
${OUTCOME_EXAMPLE}
{ "kind": "nothing-to-file", "reason": "<why there is no ticket to write, with the evidence>", "tickets": ["A11-12"] }
{ "kind": "needs-human", "reason": "<why the run cannot finish, which the board shows as its failure>" }
\`\`\`
${NOTHING_TO_FILE_RULE}
\`ref\` is your own short name for a ticket. \`parent\`, \`blockedBy\` and \`relatedTo\` each take an existing ticket's key or another ticket's \`ref\`. \`project\`, \`labels\`, \`parent\`, \`blockedBy\`, \`relatedTo\` and \`attach\` are optional. Projects and labels are by their exact name. A project the tracker does not have files nothing; a label the team does not have is left out of its ticket, which says so.
`;
}
