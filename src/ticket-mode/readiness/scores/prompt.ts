// @ts-check
/** module: what the model is asked about a ticket. PURE */
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { MAX_REASONS } from "./reply.ts";

/** The longest part of a description the model is given: a longer one is cut, and the score is still kept by the whole description's hash. */
const DESCRIPTION_CHARS = 20_000;

const READINESS_TASK = [
  "You score how ready a ticket is for a coding agent to build it unattended, with nobody to answer its questions.",
  "Check three things:",
  "1. Acceptance criteria: the ticket says how to tell it is done, in terms a test or a check can prove.",
  "2. Scope: what is in and what is out is clear enough that two people would build the same thing.",
  "3. Repository: the codebase the work lands in is named, in the description or by the project.",
  "",
  `Answer with JSON only, no prose: {"score": <0 to 100, where 100 is ready to build>, "reasons": ["<what is missing or vague, one short sentence each>"]}. Give at most ${MAX_REASONS} reasons, and none when nothing is missing.`,
  "",
];

/** What the model is asked about `ticket`: the three things a ticket needs to be worked unattended, and the ticket. PURE. */
export function readinessPrompt(ticket: Pick<Ticket, "key" | "title" | "project" | "description">): string {
  return [
    ...READINESS_TASK,
    `Ticket ${ticket.key}: ${ticket.title}`,
    `Project: ${ticket.project ?? "(none)"}`,
    "Description:",
    ticket.description.slice(0, DESCRIPTION_CHARS),
  ].join("\n");
}
