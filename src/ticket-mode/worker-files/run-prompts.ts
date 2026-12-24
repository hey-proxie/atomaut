// @ts-check

/**
 * The run prompts: the first prompt a run is started with, for a new-ticket run, a talk session, and a review round.
 */

import { OUTCOME_FILE } from "../ticket-source/outcome.ts";
import type { WriterMode } from "../queue/queue-entries-and-outcomes.ts";
import { RELAY_DECISION, TICKET_DECISIONS } from "../brief-text/brief-decisions.ts";
import { BRIEF_FILE } from "./run-file-names.ts";

/**
 * The first prompt of a new-ticket run: a pointer to its brief.
 * @param dir the run's folder, which holds its brief
 * @param mode the board's mode for the run, which decides whether the first message is a question
 */
export function writerPrompt(dir: string, mode: WriterMode = "quick"): string {
  const first = mode === "grill" ? " Your first message to me is your first question." : "";
  return `Read ${dir}/${BRIEF_FILE} and follow it.${first}`;
}

/**
 * The first prompt of a talk session, which resumes a finished run's own session when a person opens it from the board. The agent is attended again: it says where it stands,
 * waits, and hands the ticket back as `needs-human` meanwhile, which keeps its terminal open (the stop hook refuses a stop with no outcome).
 * @param ticketDir the ticket's own folder, where the outcome file goes
 */
export function talkPrompt(ticketDir: string): string {
  return `A person has opened this session to talk to you. You are no longer unattended: answer them, and ask them any question you need. Say in one or two sentences where you stand, then wait for what they write, and do no work until they do. Your stop is refused until an outcome file exists, so while you wait write a \`needs-human\` outcome in ${ticketDir}/${OUTCOME_FILE} whose reason is "waiting for the person in the terminal". Once the work they ask for is done, write the real outcome, as your brief says. ${TICKET_DECISIONS} ${RELAY_DECISION}`;
}

/**
 * The first prompt: a pointer to the brief, short enough that no quoting or argument limit can cut it.
 * @param ticketDir the ticket's own folder, which holds the brief
 */
export function firstPrompt(ticketDir: string): string {
  return `Read ${ticketDir}/${BRIEF_FILE} and follow it.`;
}

/** Why a review round started, which its first prompt says: a person approved the drafts, the board saw new feedback, a person asked, or the ticket's Decisions changed. */
export type RoundCause = "approved" | "feedback" | "asked" | "decisions";

const ROUND_CAUSES: Readonly<Record<RoundCause, string>> = {
  approved: "A person reviewed this ticket's pull requests and approved them.",
  feedback: "New feedback reached this ticket's pull requests.",
  asked: "A person asked you to answer the feedback on this ticket's pull requests.",
  decisions: "This ticket's Decisions changed.",
};

/**
 * A review run's first prompt, which a resumed worker reads after its own earlier turns.
 * @param ticketDir the ticket's own folder, which holds the brief
 * @param cause why the round started
 */
export function reviewPrompt(ticketDir: string, cause: RoundCause = "approved"): string {
  return `${ROUND_CAUSES[cause]} Read ${ticketDir}/${BRIEF_FILE} and follow it.`;
}
