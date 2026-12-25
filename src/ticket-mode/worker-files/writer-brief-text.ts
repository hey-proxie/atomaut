// @ts-check

/**
 * The new-ticket brief: the brief of a run that writes a ticket and its plan, the choices the person made on the form, the tools it may call, and the grill of one existing ticket.
 */

import type { TrackerWriting } from "../../plugins/contracts/tracker.ts";
import { newNamesOf } from "../../plugins/renamed-tools.ts";
import type { RenamedTools } from "../../plugins/renamed-tools.types.ts";
import type { Ticket } from "../ticket-source/source.ts";
import type { WriterForm } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketWriterMode } from "../queue/writer-modes.types.ts";
import { MISSING_SKILL, STALLING_COMMANDS } from "../brief-text/brief-common.ts";
import { OUTCOME_FILE } from "../ticket-source/outcome.ts";
import { MAX_CREATED, PRIORITIES } from "../run-filing/writer.ts";
import type { Priority } from "../run-filing/writer.ts";
import { reposText } from "./brief-sections.ts";
import { instructionText } from "../brief-text/instruction-text.ts";
import type { Placement } from "../run-filing/writer-placement.types.ts";

/**
 * The tracker tools a new-ticket run may call to file its ticket and attach its plan, which the board grants by name in the writer's mark beside the
 * outcome file (A11-135): the tracker plugin's create tool and attach tools (`TrackerWriting`). Creation only: `hook.ts` refuses any call with an input the plugin
 * names (an `id`, a relation that writes on another ticket) and an attachment to a ticket the run did not create. A build worker is granted none of them.
 * @param tools the tracker plugin's writing tools, by their names
 * @param tools.createTool the tool that creates a ticket
 * @param tools.attachTools the tools that attach a file to a ticket
 */
export const writerTools = ({ createTool, attachTools }: Pick<TrackerWriting, "createTool" | "attachTools">): readonly string[] => Object.freeze([createTool, ...attachTools]);

/**
 * The request, quoted line by line, so a request that names a command or a path reads as the person's words, not as instructions to this run.
 * @param request the person's request, as they wrote it
 */
export const requestQuoted = (request: string): string => request.split("\n").map((line) => `> ${line}`).join("\n");

/** What each mode asks of the run, which the brief's `## The mode` section says. */
const MODE_TEXT: Readonly<Record<TicketWriterMode, string>> = {
  quick: "You are unattended. Nobody will answer a question: the skill's unattended create answers its own grill, and you file the ticket.",
  grill: "You are interactive: the person is in this run's terminal. Run the skill's grill with them: ask your questions one at a time, and wait for each answer before the next. Your first message to them is your first question. To ask a question, end your turn with it: the board shows the question to the person and keeps this run, in its terminal, until they answer. Do not write an outcome to ask a question. Write `created` only once the grill is done, the ticket is filed and its plan is attached.",
};

/** Where each of the form's choices lands on the ticket, as the brief says it. */
const CHOICE_LANDS: Readonly<Record<keyof WriterForm, string>> = {
  project: "the project of the ticket, by its name",
  repo: "the last line of the description: `**Repository:** <repo>`",
  goal: "a label in the group `Goal`",
  priority: "the ticket's priority number",
  parent: "the ticket's `parentId`: the ticket is filed as a child of it",
};

/** How many choices the form offers: project, repository, goal, priority and parent. */
const CHOICES_OFFERED = Object.keys(CHOICE_LANDS).length;

/** What the brief says of an `auto` request: the writer makes each of the five choices (A11-199). */
const AUTO_TEXT = "Auto placement: choose the project, repository, goal, priority and parent from the request, as the skill's Steps 7 and 8 say.";

export type WriterBriefInputs = {
  run: string; request: string; mode: TicketWriterMode; placement: Placement; form: WriterForm; clones: Readonly<Record<string, string>>; dir: string;
  writing: TrackerWriting;
  renamed?: RenamedTools;
  team?: string | null;
  pickTeam: string | null;
  ticket?: Ticket;
  boardFiles?: boolean;
};

export type WriterRunInputs = {
  run: string; request: string; mode: TicketWriterMode; placement: Placement; form: WriterForm; clones: Readonly<Record<string, string>>; dir: string;
  writing: TrackerWriting; renamed: RenamedTools; team: string | null; pickTeam: string | null;
};

/**
 * The form's choices as the brief's requirements (A11-199). An `auto` request names none, and the writer makes all five. A `manual` request lists each
 * choice the person made, as a requirement, and leaves the rest to the writer. PURE.
 * @param placement whether the person chose the placement manually, or the writer chooses it all
 * @param form the choices the person made on the form
 * @param priorities the tracker's priority numbers, by name
 */
export const formText = (placement: Placement, form: WriterForm, priorities: TrackerWriting["priorities"]): string => {
  if (placement === "auto") return AUTO_TEXT;
  const lines = formLines(form, priorities);
  const rest = lines.length === CHOICES_OFFERED ? "" : " Each of the five not listed here is yours to choose from the request.";
  if (lines.length === 0) return `Manual placement, and the person set none of the five.${rest}`;
  return `Manual placement:\n${lines.join("\n")}\n\nThese are requirements. Use them as given: you set each one on the ticket you file.${rest}`;
};

function formLines(form: WriterForm, priorities: TrackerWriting["priorities"]): string[] {
  return [
    form.project === undefined ? undefined : `- Project: ${form.project} (${CHOICE_LANDS.project})`,
    form.repo === undefined ? undefined : `- Repository: \`${form.repo}\` (${CHOICE_LANDS.repo})`,
    form.goal === undefined ? undefined : `- Goal: ${form.goal} (${CHOICE_LANDS.goal})`,
    form.priority === undefined ? undefined : `- Priority: ${form.priority}, number ${priorities[form.priority as Priority]} (${CHOICE_LANDS.priority})`,
    form.parent === undefined ? undefined : `- Parent: ${form.parent} (${CHOICE_LANDS.parent})`,
  ].filter((line): line is string => line !== undefined);
}

/**
 * The priorities as the brief lists them for the writer to choose from: each name with the tracker's number, most urgent first. PURE.
 * @param priorities the tracker's priority numbers, by name
 */
const priorityChoices = (priorities: TrackerWriting["priorities"]): string => PRIORITIES.map((name) => `${name} ${priorities[name]}`).join(", ");

/** A `tool` by its name and each new name in `renamed` that stands for it, as the brief writes them. PURE. */
const bothNames = (tool: string, renamed: RenamedTools): string => [tool, ...newNamesOf(tool, renamed)].map((name) => `\`${name}\``).join(" or ");

/** Whether the creation tool of `writing` has a new name in `renamed`. PURE. */
const isRenamed = (writing: TrackerWriting, renamed: RenamedTools): boolean => newNamesOf(writing.createTool, renamed).length > 0;

const renamedNamesText = (writing: TrackerWriting, renamed: RenamedTools): string => (isRenamed(writing, renamed)
  ? " Use the names your session offers. The new ones take UUIDs for `project`, `parent` and `issue`, and a UUID or the key for `team`." : "");

const renamedRelationsText = (writing: TrackerWriting, renamed: RenamedTools): string => (isRenamed(writing, renamed)
  ? " A tool under a new name takes `parent` as `{ id }`, and `relationships` with `isBlockedBy` and `isRelatedTo` only." : "");


export function writerRunText(brief: WriterRunInputs): string {
  return `${writerHeadText(brief)}${writerModeText(brief)}${writerInstructionText(brief)}${writerTicketText(brief)}${writerOutcomeText(brief)}`;
}

function writerHeadText({ request, placement, form, writing }: WriterRunInputs): string {
  return `# New ticket: ${request.split("\n")[0].slice(0, 120)}

You are a ticket writer on this machine. A person asked for a ticket on the board. Run the \`a11ign:create-ticket\` skill in full for it: its grill, its plan, its ticket in the skill's format, and the plan attached to the ticket. You file the ticket yourself, through the tracker's tools, and the board shows the ticket it made when this run ends.

The one thing you must not do: call the tracker's create-or-update tool with an \`id\`, or change, close, move or delete a ticket you did not create in this run. Create a ticket only with no \`id\`.

## The request

${requestQuoted(request)}

## The person's choices

${formText(placement, form, writing.priorities)}

`;
}

function writerModeText({ mode }: WriterRunInputs): string {
  return `## The mode

The board chose this run's mode, and it decides how the run works, whatever the instruction under "What to do" says: \`${mode}\`.

${MODE_TEXT[mode]}

`;
}

function writerInstructionText({ run, request, dir, mode, clones, writing }: WriterRunInputs): string {
  const instruction = instructionText(run, { request, dir, mode });
  return `## What to do

${instruction}

If the instruction above mentions draft files, ignore that: this run writes no draft, and it files its ticket as this brief says.

Check the tracker before you file, with the read-only ${writing.label} tools, for an open ticket that already asks for the same thing. Name each one under "Possible duplicates" in the description, with the reason. Read the repositories below to write the Done-when from what the code does today.

Repositories on this machine (read only; never change them):

${reposText(clones)}

${MISSING_SKILL}

${STALLING_COMMANDS}

`;
}

function writerTicketText({ team, pickTeam, writing, renamed }: WriterRunInputs): string {
  return `## The ticket

- **Team:** ${teamRule({ team, pickTeam, writing })}
- **Title, description, labels, project and goal:** the skill's Steps 5, 7 and 8, as written. The description ends with \`**Repository:** <repo>\`: the form's repository or, when it names none, the one of the repositories below that holds the work, if one clearly does.
- **Priority:** the number of the form's priority when it names one, else the priority the request warrants, as one of these numbers: ${priorityChoices(writing.priorities)}.
- **Relations:** \`parentId\`, \`blockedBy\` and \`relatedTo\` are set on the ticket you create. Never set \`blocks\`: it writes a relation on another ticket.${renamedRelationsText(writing, renamed)}
- **Status:** make no status move. The skill's Planned move does not happen in this run: the ticket stays in the state it lands in, since a ticket is never updated after it is created here.
- **Plan:** write the plan and its ADRs as the skill's unattended create form says, with "Decisions made without a person", and attach them to the ticket you created, as its Step 10 and \`plan-attachment.md\` say.
- **Tracker tools:** create the ticket with ${bothNames(writing.createTool, renamed)}, with no \`id\`. Attach files with ${writing.attachTools.map((tool) => bothNames(tool, renamed)).join(" and ")}, naming only a ticket this run created.${renamedNamesText(writing, renamed)} ${writing.briefNote}
- **Several tickets:** an epic is its parent and one child per repository. This run creates at most ${MAX_CREATED} tickets.

`;
}

/**
 * The Team line of a new-ticket brief (A11-267): ONE ordered rule, in the same words for every run, so two runs of the same request cannot decide differently. The teams it names are the only part that varies, and they come from the
 * request and the host, never from the run: the request's own team (the board's, set on a request it makes itself), else the team the parent the form names is in, then the configured tracker team (`tickets.pick`), then the workspace's only
 * team, which the run reads with the tracker's read-only tools (the create-ticket skill's own unattended rule), and needs-human only when none is left. PURE.
 * @param given the team inputs, as one object
 * @param given.team the team the board set on the request, or null
 * @param given.pickTeam the team `tickets.pick` lists, or null
 * @param given.writing what the tracker plugin files a ticket with, and its read-only label
 */
function teamRule({ team, pickTeam, writing }: Readonly<{ team: string | null; pickTeam: string | null; writing: TrackerWriting }>): string {
  const requested = team === null
    ? "the request sets no team of its own, so the team of the parent ticket the form names, if it names one. A parent you choose yourself under Auto placement takes its team in the same way"
    : `\`${team}\`, the team the board set on this request. File the ticket in it`;
  const configured = pickTeam === null ? "no team is set on this machine" : `\`${pickTeam}\`, the team the Pick view lists`;
  return `the first of these four that gives a team. The skill's Step 6 takes the team from this brief, and asks nobody.
  1. **The request's own team:** ${requested}.
  2. **The configured tracker team:** ${configured}.
  3. **The workspace's only team:** list the teams with the read-only ${writing.label} tools, leave out each team that is retired or archived, and use the one team left when exactly one is.
  4. **Otherwise** end needs-human, since no team is known. Never choose among several teams.`;
}

function writerOutcomeText({ dir }: WriterRunInputs): string {
  return `## The outcome file

Write \`${dir}/${OUTCOME_FILE}\` as the last thing you do, with exactly one of:

\`\`\`json
{ "kind": "created", "created": ["A11-140"] }
{ "kind": "needs-human", "reason": "<why the run cannot finish, which the board shows as its failure>", "created": ["A11-140"] }
\`\`\`

List in \`created\` every ticket you made, each by its key. Write \`created\` once every ticket is filed and its plan is attached. Write \`needs-human\` only when the run cannot finish at all, and then list in \`created\` any ticket you made before it stopped, so the board shows it. The board checks each key against the tickets this run created, so a key it did not make fails the run.
`;
}
