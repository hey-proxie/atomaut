// @ts-check
/** The tickets of a batch as its planner reads them, and the one brief written for them. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { heldClaims } from "../../board-view/file-holds/overlap-hold.ts";
import { closedWorkOf } from "../../brief-text/closed-work-account.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { update } from "../../pool/pool-state.ts";
import { findingsOf } from "../../pool-ticket-text/pool-ticket-text/blocker-findings.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { recordBriefed, recordFindingsGiven } from "../../queue/ticket-reads/queue-ticket-text.ts";
import { siblingSection } from "../../sibling-results/brief.ts";
import { SIBLINGS_HEADING } from "../../sibling-results/plan-answer.ts";
import type { SiblingSection, WrittenBrief } from "../../sibling-results/sibling-results.types.ts";
import { readTicketComments } from "../../ticket-source/ticket-comments.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { ticketReadOf } from "../../ticket-source/ticket-read.ts";
import { BRIEF_FILE } from "../../worker-files/worker-files.ts";
import { emptyPlanDirectory } from "../planner-round-briefs.ts";
import { unclonedNames } from "../pool-org-repos.ts";
import type { BatchBriefGiven, ReadBatchTicket } from "../pool-prepare.types.ts";
import { notesFile,parentOf } from "./gather-run.ts";
import { writeClaimsGiven,writeFindingsGiven } from "./plan-given.ts";
import { batchBrief } from "./planner-brief.ts";
import { ticketNow } from "./ticket-now.ts";

export async function batchTickets(context: PoolContext, members: readonly Entry[]): Promise<ReadBatchTicket[]> {
  const tickets: ReadBatchTicket[] = [];
  for (const member of members) {
    tickets.push(await batchTicketOf(context, member));
  }
  return tickets;
}

async function batchTicketOf(context: PoolContext, member: Entry): Promise<ReadBatchTicket> {
  const { settings, source } = context;
  const ticket = await ticketNow(context, member.ticket);
  const own = ticketDirectory(settings, ticket.key);
  mkdirSync(own, { recursive: true });
  const attachments = await source.download(ticket, own);
  const parent = await parentOf(context, ticket, own);
  const read = ticketReadOf(ticket, context.now());
  const comments = await readTicketComments(source, ticket.key);
  return { ticket, attachments, parent, read, comments, blockers: member.blockers, findings: findingsOf(member), closed: closedWorkOf(own) };
}

export async function writeBatchBrief({ context, members, tickets, dir: directory, planner }: BatchBriefGiven): Promise<void> {
  const planDirectory = emptyPlanDirectory(directory);
  const claims = heldClaims(context.store.get().entries, members);
  const uncloned = await unclonedNames(context);
  const brief = await batchBrief(context, { members, tickets, planner, dir: directory, planDir: planDirectory, claims, uncloned, notes: notesFile(context.settings.brief, "tickets.brief") });
  const siblings = await appendedSiblings(context, tickets, { directory, brief });
  writeClaimsGiven(directory, claims);
  writeFindingsGiven(directory, givenRows(tickets, planDirectory, siblings));
  for (const { ticket, read, findings } of tickets) {
    update(context, (queue) => recordFindingsGiven(recordBriefed(queue, [ticket.key], read), ticket.key, (findings ?? []).map(({ url }) => url)));
  }
}

/** Writes the batch's `brief` in `directory`, with what the board of `context` says of the finished siblings of `tickets` after it, and answers those sections by key. */
async function appendedSiblings(context: PoolContext, tickets: readonly ReadBatchTicket[], { directory, brief }: WrittenBrief): Promise<ReadonlyMap<string, SiblingSection>> {
  const siblings = await siblingSections(context, tickets);
  writeFileSync(join(directory, BRIEF_FILE), [brief, ...siblings.values().map(({ text }) => text)].join(""));
  return siblings;
}

/** What the brief says of the finished siblings of each of `tickets` that has some in the board of `settings`, by key. */
async function siblingSections({ settings }: PoolContext, tickets: readonly ReadBatchTicket[]): Promise<ReadonlyMap<string, SiblingSection>> {
  const sections = await Promise.all(tickets.map(async ({ ticket }) => {
    const section = await siblingSection(settings.stateDir, ticket, { directory: ticketDirectory(settings, ticket.key), title: `${SIBLINGS_HEADING}: ${ticket.key}` });
    return section === null ? [] : [[ticket.key, section] as const];
  }));
  return new Map(sections.flat());
}

/** The row of the findings given for each of `tickets`, planned under `planDirectory`: the pull requests its blockers name, and the leftovers its section of `siblings` listed. */
const givenRows = (tickets: readonly ReadBatchTicket[], planDirectory: string, siblings: ReadonlyMap<string, SiblingSection>) => tickets.map(({ ticket, findings = [] }) => {
  const shown = siblings.get(ticket.key)?.shown;
  return { key: ticket.key, planDir: join(planDirectory, ticket.key), urls: findings.map(({ url }) => url), ...(shown !== undefined && { siblings: shown }) };
});
