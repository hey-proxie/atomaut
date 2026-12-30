// @ts-check

/**
 * The sections every worker brief shares: the files a ticket was given, its parent and its comments, the repositories on this machine, and the text of a replaced agent and of an ended wait.
 */

import { quoted } from "../brief-text/brief-common.ts";
import { replacedLine } from "../outside-calls/fallback-once.ts";
import type { ReleasedWait } from "../queue/waits/queue-blocker-wait.types.ts";
import { commentsText } from "../ticket-source/ticket-comments.ts";
import type { ParentTicket, TicketCommentsInput } from "./brief-sections.types.ts";

export const reposText = (clones: Readonly<Record<string, string>>): string => Object.entries(clones).map(([name, path]) => `- \`${name}\` at \`${path}\``).join("\n");


/**
 * The parent's section of the brief, or nothing for a ticket with no parent. Its description is quoted, so its own headings, such as its acceptance
 * criteria for every part, cannot read as the worker's.
 * @param parent the parent ticket and its downloaded files, or null for a ticket with no parent
 */
export function parentText(parent: ParentTicket | undefined): string {
  if (parent === undefined) return "";
  return parentSectionText(parent);
}

function parentSectionText(parent: ParentTicket): string {
  const { ticket, attachments } = parent;
  return `
## The parent ticket

${ticket.key}: ${ticket.title}

${ticket.url}

Your ticket is one part of ${ticket.key}, and its description covers every part. Do only your ticket's part, and follow each decision of the parent's that applies to it.

${quoted(ticket.description)}

### Files from ${ticket.key}

${filesText(attachments)}
`;
}

/**
 * A ticket's downloaded files as a list, with the order to read them first, or "None.".
 * @param attachments the paths of the downloaded files
 */
export function filesText(attachments: readonly string[]): string {
  if (attachments.length === 0) return "None.";
  return `Read every file here before you start. A plan among them is the agreed approach, so follow it.\n\n${attachments.map((path) => `- \`${path}\``).join("\n")}`;
}

/**
 * The section that carries a ticket's comments (`ticket-comments.ts`), or nothing for a caller that read none. PURE.
 * @param given the section's inputs, as one object
 * @param given.comments the comments the ticket was read with, or undefined for a caller that read none
 * @param given.ticket the ticket the comments are on
 * @param given.audience who the section is written for: the plan, or the pull request
 * @param given.heading the section's own heading, when it has one
 */
export function ticketCommentsText({ comments, ticket, audience, heading }: TicketCommentsInput): string {
  return comments === undefined ? "" : commentsText(comments, { url: ticket.url, audience, heading });
}

/** The paragraph a fresh agent's brief starts with, saying `why` the board replaced the agent before it (A11-490); empty for any other start. PURE. */
export const replacedText = (why: string | undefined): string => (why === undefined ? "" : `${replacedLine(why)}\n\n`);

/** How an ended wait reads in a brief (HEY-248). */
const RELEASED_BY: Readonly<Record<Exclude<ReleasedWait["by"], "pullRequest">, string>> = {
  unlink: "a person removed the relation that made it block this ticket", decision: "a person added a decision to this ticket after you declared the wait", deadline: "the deadline you gave has passed",
};

/**
 * The section a brief opens with when the board let the run go from a wait its worker declared on other tickets (HEY-248), given `released`, the waits it let go: which ticket it no longer waits on, what ended the wait, and what to do now. For a wait a person ended it asks for the ticket's Decisions to be read,
 * and for the same wait not to be declared again unless they still require the ticket to be done. For one the deadline ended (HEY-557), which the Decisions say nothing of, it asks the worker to check what it needed, and for one a pull request ended, how to use it. Empty when no wait was released. PURE.
 */
export function releasedWaitText(released: readonly ReleasedWait[]): string {
  if (released.length === 0) return "";
  const lines = released.map((wait) => `- ${wait.key}: ${endedBy(wait)}.`).join("\n");
  const decided = released.filter(({ by }) => by === "unlink" || by === "decision");
  const advice = [decidedAdvice(decided), expiredAdvice(released.filter(({ by }) => by === "deadline")), pulledAdvice(released.filter(({ by }) => by === "pullRequest"))].filter((each) => each !== "").join("\n\n");
  return `## A wait you declared has ended

You declared a wait on another ticket, and the board no longer holds this run for it:

${lines}

${advice}

`;
}

/** How an ended wait reads, from what ended it (`by`) and, for a pull request (`pull`), its address (HEY-557). PURE. */
function endedBy({ by, pull }: ReleasedWait): string {
  if (by !== "pullRequest") return RELEASED_BY[by];
  return `the pull request you waited for has ${pull?.state === "open" ? "opened" : "merged"}: ${pull?.url ?? "see the ticket"}`;
}

/** The keys of `released`, as one list. PURE. */
const keysOf = (released: readonly ReleasedWait[]): string => released.map(({ key }) => key).join(", ");

/** What to do about the waits of `released`, which a person ended; empty with none. PURE. */
function decidedAdvice(released: readonly ReleasedWait[]): string {
  if (released.length === 0) return "";
  return `Read the ticket's Decisions before you go on: they say why. Do not declare a wait on ${keysOf(released)} again unless the Decisions still require that ticket to be done. If you only need part of what it holds, such as a fleet lease, say so in your plan rather than waiting on the whole ticket.`;
}

/** What to do about the waits of `released`, which the deadline ended; empty with none. PURE. */
function expiredAdvice(released: readonly ReleasedWait[]): string {
  return released.length === 0 ? "" : `Check whether what you needed from ${keysOf(released)} is there now. Then go on, or declare a new wait with a new \`until\`.`;
}

/** What to do about the waits of `released`, which a pull request ended; empty with none. PURE. */
function pulledAdvice(released: readonly ReleasedWait[]): string {
  return released.length === 0 ? "" : `What you waited for from ${keysOf(released)} is there, so do not declare that wait again for it. A pull request that is open can be built on: make your worktree from its branch with \`ticket:worktree <repo> --from <branch>\`. One that has merged is on its repository's default branch: merge that into yours.`;
}
