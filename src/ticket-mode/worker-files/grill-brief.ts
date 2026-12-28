// @ts-check

/**
 * The grill brief: the brief of a run that asks a person the open decisions and the behaviour of one ticket, and writes their answers to the run's decisions file.
 */

import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { MISSING_SKILL, quoted } from "../brief-text/brief-common.ts";
import { DECISIONS_FILE } from "../run-filing/writer.ts";
import { openDecisionOf, sectionsNeeded } from "../ticket-source/open-decisions.ts";
import { OUTCOME_FILE } from "../ticket-source/outcome.ts";
import type { TicketFolder, TicketInput } from "./grill-brief.types.ts";

/**
 * A Grill run's brief (A11-134): the grill of one existing ticket, which the board holds back until its open decisions are settled. The run asks the person,
 * in its terminal, each open line and, for a screen, its behaviour, and writes the answers to `decisions.md` in its folder. The board writes them into the
 * ticket when the run ends `decided`. The run files nothing and changes nothing in the tracker.
 * @param given the grill's inputs, as one object
 * @param given.ticket the ticket the grill is on
 * @param given.dir the run's folder, which holds its decisions file and its outcome file
 */
export function grillBriefText({ ticket, dir }: TicketFolder): string {
  return `${grillHeadText({ ticket })}${grillSettleText(ticket)}${grillModeText({ ticket, dir })}${grillOutcomeText({ ticket, dir })}`;
}

function grillHeadText({ ticket }: TicketInput): string {
  return `# Grill ${ticket.key}: ${ticket.title}

You are a ticket writer on this machine, and a person asked for a grill on ${ticket.key}. The board holds the ticket back from a worker until the person has settled its open decisions, and this run is where they settle them.

## The ticket

${ticket.url}

${quoted(ticket.description)}

## What to settle

`;
}

function grillSettleText(ticket: Ticket): string {
  return `${grillDecisionsText(ticket)}
${grillBehaviourText(ticket)}

`;
}

function grillDecisionsText(ticket: Ticket): string {
  const open = openDecisionOf(ticket.description);
  const needed = sectionsNeeded(ticket);
  const decisions = needed.includes("Decisions")
    ? `- **Decisions:** the open line is \`${open?.line ?? ""}\`, in ${open?.section ?? "the ticket"}. Ask the person about it, and about each other open decision in the ticket's Acceptance, Done-when and Open-check, one question at a time.`
    : "- **Decisions:** none is open.";
  return decisions;
}

function grillBehaviourText(ticket: Ticket): string {
  const needed = sectionsNeeded(ticket);
  const behaviour = needed.includes("Behaviour")
    ? "- **Behaviour:** the ticket changes a screen. Ask the person what they see, what each control does, and what the empty and the failed states show, one question at a time."
    : "- **Behaviour:** none is to be grilled.";
  return behaviour;
}

function grillModeText({ ticket, dir }: TicketFolder): string {
  return `## The mode

You are interactive: the person is in this run's terminal. Ask one question at a time, and wait for each answer before the next. To ask a question, end your turn with it: the board shows the question to the person and keeps this run until they answer. Do not write an outcome to ask a question.

## What to do

1. Run the \`a11ign:create-ticket\` skill's grill on ${ticket.key}, in its "grill ${ticket.key}" form, and ask only what is listed under "What to settle".
2. Write \`${dir}/${DECISIONS_FILE}\`: a \`## Decisions\` section when a decision was open, and a \`## Behaviour\` section when the behaviour was to be grilled. Each holds each question and the person's answer, in the person's words as they confirmed them in the terminal. Write nothing else in it.
3. Write \`${dir}/${OUTCOME_FILE}\` as the last thing you do.

File no ticket, attach nothing, and change nothing in the tracker: no create, update, comment or attachment. The read-only tracker tools are yours to use. Change no repository.

${MISSING_SKILL}

`;
}

function grillOutcomeText({ ticket, dir }: TicketFolder): string {
  return `## The outcome file

Write \`${dir}/${OUTCOME_FILE}\` as the last thing you do, with exactly one of:

\`\`\`json
{ "kind": "decided", "ticket": "${ticket.key}" }
{ "kind": "needs-human", "reason": "<the one question the person must answer before the grill can finish>" }
\`\`\`

Write \`decided\` once \`${DECISIONS_FILE}\` holds each section listed under "What to settle" that is not "none". A person may answer you here after a \`needs-human\` outcome. If one does, carry on with what they said, and write the outcome file again as the last thing you do.
`;
}
