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
  const notes = notesFile(context.settings.brief, "tickets.brief");
  writeFileSync(join(directory, BRIEF_FILE), await batchBrief(context, { members, tickets, planner, dir: directory, planDir: planDirectory, claims, uncloned, notes }));
  writeClaimsGiven(directory, claims);
  writeFindingsGiven(directory, tickets.map(({ ticket, findings = [] }) => ({ key: ticket.key, planDir: join(planDirectory, ticket.key), urls: findings.map(({ url }) => url) })));
  for (const { ticket, read, findings } of tickets) {
    update(context, (queue) => recordFindingsGiven(recordBriefed(queue, [ticket.key], read), ticket.key, (findings ?? []).map(({ url }) => url)));
  }
}
