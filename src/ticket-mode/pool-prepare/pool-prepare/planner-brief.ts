// @ts-check
/**
 * The brief of a planner's round, for one ticket or for a batch.
 */

import { repositoryOf } from "../../board-view/waits-on.ts";
import { isStrategyOffered } from "../../competition/board/brief-text.ts";
import { boardRecordsOf, withoutBoardRecords } from "../../decisions/board-records.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { readTicketComments } from "../../ticket-source/ticket-comments.ts";
import { batchPlanBriefText, planBriefText } from "../../worker-files/worker-files.ts";
import { unclonedNames } from "../pool-org-repos.ts";
import { briefGuidance } from "./brief-guidance.ts";
import { lessonsFor } from "./brief-lessons.ts";
import type { BatchBriefTextGiven, DescriptionChange, PlannerBriefGiven } from "./planner-brief.types.ts";

/** A description's change, `from` one text `to` the next, as a planner is shown it: the board's own entries (`records`) are no part of what changed. */
const withoutRecordsIn = ({ from, to }: DescriptionChange, records: readonly string[]): DescriptionChange =>
  ({ from: withoutBoardRecords(from, records), to: withoutBoardRecords(to, records) });

/**
 * The brief of a planner's round for one ticket, with the plan it replaces when there is one.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param given The run as it was gathered, the planner, the plan folder and the paths other tickets hold.
 * @param given.run The run as gatherRun read it.
 * @param given.planner The machine's planner.
 * @param given.planDir The folder the plan is written in.
 * @param given.claims The paths other tickets hold.
 */
export async function plannerBrief(context: PoolContext, entry: Entry, { run, planner, planDir, claims }: PlannerBriefGiven): Promise<string> {
  const { ticket, dir: directory, attachments, parent, notes, connectors, read, findings, closed: isClosed, replaced } = run;
  const replan = entry.previousPlan === undefined ? undefined : { files: entry.previousPlan, ...(entry.ticketChange && { change: withoutRecordsIn(entry.ticketChange, boardRecordsOf(context.store.get(), ticket.key)) }), ...(entry.planRefused !== undefined && { refused: entry.planRefused }), ...(entry.planHeld && { held: entry.planHeld }), ...(entry.movedFor !== undefined && { moved: entry.movedFor }), findings: findings.length > 0 };
  const lessonRepos = [repositoryOf(entry)];
  return planBriefText({ ticket, ticketDir: directory, planDir, attachments, parent: parent ?? undefined, clones: context.settings.clones, uncloned: await unclonedNames(context), run: planner.run,
    notes, connectors, read, competitive: await isStrategyOffered(context), comments: await readTicketComments(context.source, ticket.key), blockers: entry.blockers, findings, closed: isClosed, claims, ...(replan && { replan }), replaced, lessons: lessonsFor(context, lessonRepos), guidance: await briefGuidance(context, lessonRepos, [ticket]) });
}

/**
 * The brief of one planner's round for a batch of tickets.
 * @param context The pool context.
 * @param given The batch's members and their tickets, the planner, the folders, the claims, the organisation's repositories with no clone and the machine's notes.
 * @param given.members The runs of the batch.
 * @param given.tickets The tickets as they were read.
 * @param given.planner The machine's planner.
 * @param given.dir The batch's run folder.
 * @param given.planDir The folder the plans are written in.
 * @param given.claims The paths other tickets hold.
 * @param given.uncloned The organisation's repositories with no clone.
 * @param given.notes The notes `tickets.brief` names.
 */
export async function batchBrief(context: PoolContext, { members, tickets, planner, dir: directory, planDir, claims, uncloned, notes }: BatchBriefTextGiven): Promise<string> {
  const { settings } = context;
  return batchPlanBriefText({ tickets, runDir: directory, planDir, clones: settings.clones, uncloned, run: planner.run,
    notes, connectors: settings.connectors, competitive: await isStrategyOffered(context), claims, lessons: lessonsFor(context, members.map(repositoryOf)),
    guidance: await briefGuidance(context, members.map(repositoryOf), tickets.map(({ ticket }) => ticket)) });
}
