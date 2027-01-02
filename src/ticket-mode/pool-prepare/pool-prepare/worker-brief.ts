// @ts-check
/**
 * The brief of a worker's first round, and what it reads last.
 */

import { DEFAULT_KEYWORDS } from "../../../plugins/contracts/tracker-records.ts";
import { stackedOn } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { currentStepOf } from "../../board-view/steps/plan-steps.ts";
import { repositoryOf } from "../../board-view/waits-on.ts";
import { competitionText } from "../../competition/board/brief-text.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { openedPullsOf } from "../../pull-reading/opened-pulls.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { lostBeforeThisStart } from "../../queue/queue-readopt.ts";
import { heldName } from "../../repo-holds/holds.ts";
import { readTicketComments } from "../../ticket-source/ticket-comments.ts";
import { briefText } from "../../worker-files/worker-files.ts";
import { toolCommandOf } from "../pool-pin.ts";
import type { GatheredRun } from "../pool-prepare.types.ts";
import { briefGuidance } from "./brief-guidance.ts";
import { lessonsFor } from "./brief-lessons.ts";

/**
 * The brief of a worker's first round.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param run The run as gatherRun read it.
 */
export async function workerBrief(context: PoolContext, entry: Entry, run: GatheredRun): Promise<string> {
  const { settings, source, store } = context;
  const { ticket, folder, dir: directory, attachments, parent, notes, connectors, read, findings, closed: isClosed, replaced } = run;
  const tool = toolCommandOf(context); const worktreeCommand = `${tool} ticket:worktree`; const prOpenCommand = `${tool} pr:open`;
  const localReviewCommand = settings.localReview === true ? { localReviewCommand: `${tool} ticket:review-local` } : {};
  const snapshot = store.get(); const lessonRepos = [repositoryOf(entry), ...entry.repos];
  return briefText({ ticket, folder, ticketDir: directory, attachments, parent: parent ?? undefined, blockers: entry.blockers,
    stackedOn: stackedOn(entry, snapshot.entries), ...(entry.overlapStack !== undefined && { overlapStack: entry.overlapStack }), steps: entry.steps, ...(entry.continues !== undefined && { continues: entry.continues }), ...(entry.stepBase !== undefined && { stepBase: entry.stepBase }), clones: settings.clones, worktreeCommand, prOpenCommand, repo: repositoryOf(entry) ?? undefined, unpushable: unpushableClones(snapshot),
    notes, connectors, planned: entry.planned === true, drafts: settings.drafts, designTools: settings.designTools, capture: settings.capture, prReview: settings.prReview ?? undefined, keywords: source.keywords ?? DEFAULT_KEYWORDS,
    read, ...(await lateReadsOf(context, entry, ticket.key)), findings, closed: isClosed, held: entry.ciHold?.reason ?? entry.ciTold, released: entry.stoppedForBlocker?.released, lost: lostBeforeThisStart(entry), replaced, ...localReviewCommand,
    competition: await competitionText(entry.competition, currentStepOf(entry) ?? 1), lessons: lessonsFor(context, lessonRepos), guidance: await briefGuidance(context, lessonRepos, [ticket]) });
}

/**
 * What the brief reads last: the steps are read from the store as it stands once the comments are in.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param key The ticket's key.
 */
async function lateReadsOf(context: PoolContext, entry: Entry, key: string) {
  const comments = await readTicketComments(context.source, key);
  const hasNumberedSteps = hasStartedSteps(context.store.get().entries, entry);
  return { comments, numberedSteps: hasNumberedSteps, opened: await openedPullsOf(context, entry) };
}

/**
 * Whether the run being prepared recorded numbered plan steps as it started (A11-219): the entry the start was given is the queued one, so the queue's is read. PURE.
 * @param entries The queue's entries.
 * @param ticket The ticket the run is for.
 * @param ticket.ticket The ticket the run is for.
 */
const hasStartedSteps = (entries: readonly Entry[], { ticket }: Entry): boolean => (entries.find((error) => error.ticket.key === ticket.key)?.plannedSteps ?? []).length > 0;

/**
 * The repositories the board holds because it cannot push to them (HEY-392), each with its `owner/name`. PURE.
 *
 * @param queue the queue holding the repositories
 */
const unpushableClones = (queue: Queue): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(queue.repoHolds ?? {}).flatMap(([repository, hold]) => (hold.kind === "access" ? [[repository, heldName(repository, hold)]] : [])));
