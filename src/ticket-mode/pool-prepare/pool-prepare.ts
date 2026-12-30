// @ts-check
/**
 * A run's files, written before its agent starts: its brief, its refusals and connectors, and its settings file.
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { listedOpenPulls } from "../board-view/listed-pulls.ts";
import { heldClaims } from "../board-view/overlap-hold.ts";
import { closedWorkOf } from "../brief-text/closed-work-account.ts";
import { replacedThisStart } from "../outside-calls/fallback-once.ts";
import type { FindingsGiven } from "../plan-claims/blocker-findings-check.types.ts";
import { CLAIMS_GIVEN_FILE } from "../plan-claims/path-claims.ts";
import type { HeldClaim } from "../plan-claims/path-claims.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import { isPlanning, runChoice, runPlace, update } from "../pool/pool-state.ts";
import { writeDecisionsMark } from "../pool-ticket-text/pool-decisions-change.ts";
import { findingsOf } from "../pool-ticket-text/pool-ticket-text/blocker-findings.ts";
import { LOCAL_REVIEW_FILE } from "../pull-opening/local-review-record.ts";
import { doesResumeStoppedSession } from "../queue/queue-blocker-wait.ts";
import { isCapPlanner } from "../queue/queue-cap.ts";
import { isPlannersRound } from "../queue/queue-decisions.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { recordBriefed, recordFindingsGiven, recordPlannerRead } from "../queue/queue-ticket-text.ts";
import { keepingStackBase, STACK_BASE_FILE } from "../stacked-pulls/stack-rebase/stack-base-file.ts";
import { addProcessesSection } from "../ticket-process/brief-section.ts";
import { readTicketComments } from "../ticket-source/ticket-comments.ts";
import { ticketDirectory, ticketFolder } from "../ticket-source/ticket-paths.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import { searchRootsOf } from "../wide-search/search-roots.ts";
import type { ParentTicket } from "../worker-files/worker-files.ts";
import { BRIEF_FILE, CONNECTORS_FILE, DENY_FILE, FINDINGS_GIVEN_FILE, OPENED_FILE, PLANNING_DENY, PR_REVIEW_FILE, PROTECTED_FILE, protectedPaths, READY_FILE, REVIEW_FILE, SEARCH_ROOTS_FILE, TALK_FILE, workerSettings } from "../worker-files/worker-files.ts";
import { emptyPlanDirectory, writeCapPlanBrief, writeCycleBrief, writeStandoffPlanBrief } from "./planner-round-briefs.ts";
import { unclonedNames } from "./pool-org-repos.ts";
import type { BatchBriefGiven, BoardRunFilesGiven, GatheredRun, PlannerRoundGiven, PreparedRun, ReadBatchTicket, RunFolders } from "./pool-prepare.types.ts";
import { EARLIER_RUN_FILES } from "./pool-prepare/earlier-run-files.ts";
import { batchBrief, plannerBrief } from "./pool-prepare/planner-brief.ts";
import { recordPluginCopies, refuseUnloadablePlugins } from "./pool-prepare/plugin-installs.ts";
import { reviewBrief } from "./pool-prepare/review-brief.ts";
import { doesOpenPullRequests, isStandoffPlanner } from "./pool-prepare/run-kinds.ts";
import { sessionToResume } from "./pool-prepare/session-resume.ts";
import { current } from "./pool-prepare/ticket-now.ts";
import { workerBrief } from "./pool-prepare/worker-brief.ts";
import { writeCapMark, writeCycleMark, writeStandoffMarks } from "./round-marks.ts";

const SETTINGS_FILE = ".claude/settings.local.json";

/**
 * The ticket's folder, its brief, its copy of this machine's refusals and its settings file. The folder sits among the person's repositories
 * (under `worktreeRoot`), so the worker starts with the workspace's own `CLAUDE.md` around it, and it is no repository itself: the worker makes
 * its worktrees inside it with `ticket:worktree` once it has decided where the work lands. A fresh agent the board put in place of a stuck one (A11-490) resumes no session, not the run's nor the folder's last one, and its brief or its planner's feedback says why. Throws, with the reason, when any of it cannot be made, and before making any of it when a plugin the worker needs would not load in that folder.
 * @param context The pool context.
 * @param entry The run's queue entry.
 */
export async function prepare(context: PoolContext, entry: Entry): Promise<PreparedRun> {
  const run = await gatherRun(context, entry);
  const resume = await writeBrief(context, entry, run);
  addProcessesSection(join(run.dir, BRIEF_FILE), run.dir, { key: run.ticket.key, now: context.now() });
  update(context, (queue) => (isPlannersRound(entry) ? recordPlannerRead(queue, run.ticket.key, run.read) : recordBriefed(queue, [run.ticket.key], run.read)));
  await writeRunFiles(context, entry, { folder: run.folder, dir: run.dir });
  recordPluginCopies(context, [entry.ticket.key], run.folder);
  return { folder: run.folder, dir: run.dir, ...(resume && { resume }) };
}

/**
 * The text this brief is written from, and the findings of the blockers' merged pull requests the run has learned from (A11-167). The work pull requests
 * of this ticket held when they were closed without merging, which the board listed (A11-249), are accounted for by the plan and the pull request. A run the
 * board stopped resumes its own Claude session, whatever kind of run it was: on the new version after an update (A11-169), or once the tickets its worker
 * waited on are done (A11-272).
 * @param context The pool context.
 * @param entry The run's queue entry.
 */
export async function gatherRun(context: PoolContext, entry: Entry) {
  const ticket = await current(context, entry.ticket);
  const read = ticketReadOf(ticket, context.now());
  const findings = findingsOf(entry);
  const { dir: directory, folder, closed: isClosed } = await clearedRunFolder(context, ticket);
  const attachments = await context.source.download(ticket, directory);
  const parent = await parentOf(context, ticket, directory);
  const notes = notesFile(context.settings.brief, "tickets.brief");
  const replaced = replacedThisStart(entry);
  const resume = doesResumeStoppedSession(entry) ? sessionToResume(context, entry) : undefined;
  return { ticket, read, findings, dir: directory, folder, closed: isClosed, attachments, parent, notes, connectors: context.settings.connectors, replaced, resume };
}

/** The folders of a round of `ticket`, cleared of the earlier run's files, and the work pull requests it closed. A stacked base is kept while the ticket's folder, as `context` names it, holds its worktree (HEY-567). */
export async function clearedRunFolder(context: PoolContext, ticket: Ticket) {
  const { settings } = context;
  const directory = ticketDirectory(settings, ticket.key);
  const isClosed = closedWorkOf(directory);
  const folder = ticketFolder(settings, ticket.key);
  await keepingStackBase(join(directory, STACK_BASE_FILE), folder, () => clearRunDirectory(context, folder, directory));
  return { dir: directory, folder, closed: isClosed };
}

/**
 * Writes the brief of the round the run starts as, and returns the Claude session the run resumes. A planner's round for a wait cycle of blockers alone
 * (A11-497), for a run at the board's round cap (A11-343) and for a stand-off (A11-290) is a planner of its own and resumes no session. The planner's round
 * for a run at the round cap is a planner and not the worker resumed.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param run The run as gatherRun read it.
 */
async function writeBrief(context: PoolContext, entry: Entry, run: GatheredRun): Promise<string | undefined> {
  if (entry.cycleRound !== undefined) {
    writeCycleBrief(context, entry.cycleRound, run);
    return undefined;
  }
  if (entry.review !== undefined && isCapPlanner(entry)) return capRoundBrief(context, entry, run);
  if (entry.review !== undefined && isStandoffPlanner(entry)) return standoffRoundBrief(context, entry, run);
  if (entry.review !== undefined) return reviewRound(context, entry, run);
  if (isPlanning(context, entry) && context.settings.planner) await plannerRound({ context, entry, run, planner: context.settings.planner });
  else await workerRound(context, entry, run);
  return run.resume;
}

async function reviewRound(context: PoolContext, entry: Entry, run: GatheredRun): Promise<string | undefined> {
  const { dir: directory, read, replaced } = run;
  const resumed = replaced === undefined ? sessionToResume(context, entry) : undefined;
  const reviewNotes = notesFile(context.settings.review, "tickets.review");
  writeFileSync(join(directory, BRIEF_FILE), reviewBrief(context, entry, { run, resumed: resumed !== undefined, reviewNotes }));
  await writeDecisionsMark(context, entry, { dir: directory, text: { briefed: entry.briefedAgainst, read } });
  writeFileSync(join(directory, REVIEW_FILE), `${JSON.stringify(listedOpenPulls(entry))}\n`);
  return resumed;
}

async function capRoundBrief(context: PoolContext, entry: Entry, run: GatheredRun): Promise<undefined> {
  await writeCapPlanBrief(context, entry, run);
  writeFileSync(join(run.dir, REVIEW_FILE), `${JSON.stringify(entry.review)}\n`);
  return undefined;
}

async function standoffRoundBrief(context: PoolContext, entry: Entry, run: GatheredRun): Promise<undefined> {
  await writeStandoffPlanBrief(context, entry, run);
  writeFileSync(join(run.dir, REVIEW_FILE), `${JSON.stringify(entry.review)}\n`);
  return undefined;
}

async function plannerRound({ context, entry, run, planner }: PlannerRoundGiven): Promise<void> {
  const { ticket, dir: directory, findings } = run;
  const planDirectory = emptyPlanDirectory(directory);
  const claims = heldClaims(context.store.get().entries, [entry]);
  writeFileSync(join(directory, BRIEF_FILE), await plannerBrief(context, entry, { run, planner, planDir: planDirectory, claims }));
  writeClaimsGiven(directory, claims);
  const urls = findings.map(({ url }) => url);
  writeFindingsGiven(directory, [{ key: ticket.key, planDir: planDirectory, urls }]);
  update(context, (queue) => recordFindingsGiven(queue, ticket.key, urls));
}

/**
 * The review of the worker's local diff before its pull request opens (A11-440) is asked for only on a machine that turns it on.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param run The run as gatherRun read it.
 */
async function workerRound(context: PoolContext, entry: Entry, run: GatheredRun): Promise<void> {
  writeFileSync(join(run.dir, BRIEF_FILE), await workerBrief(context, entry, run));
}

/**
 * The ticket this one is part of, with its files in `<dir>/parent`, or `null`. A child's binding decisions are often in its parent's plan. A run queued before tickets carried a parent has none recorded.
 * @param context The pool context.
 * @param ticket The ticket the run is for.
 * @param directory The run's folder.
 */
async function parentOf(context: PoolContext, ticket: Ticket, directory: string): Promise<ParentTicket | null> {
  const { source } = context;
  if (!ticket.parent) return null;
  const parent = await source.read(ticket.parent);
  if (parent === null) return null;
  const parentDirectory = join(directory, "parent");
  mkdirSync(parentDirectory, { recursive: true });
  return { ticket: parent, attachments: await source.download(parent, parentDirectory) };
}

/**
 * A notes file the host file names (`tickets.brief`, `tickets.review`), read for each run so an edit reaches the next worker. Throws naming the
 * setting when it cannot be read.
 * @param path The file's path.
 * @param setting The setting that names the file.
 */
function notesFile(path: string | null, setting: string): string | undefined {
  if (path === null) return undefined;
  return readNotesFile(path, setting);
}

function readNotesFile(path: string, setting: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    throw new Error(`${setting} names ${path}, which cannot be read`);
  }
}

/**
 * Make a run's folder ready, with nothing left of an earlier run in it. Throws, before making any of it, when a plugin the worker needs would
 * not load in the folder its agent starts in, or a plugin's declared contract does not match the host's keys.
 * A worker without its plugins runs without the skills and guards its brief counts on, so it is not started at all. Nor is one whose plugin declares a
 * contract this machine does not meet: the Settings page reads the same rows. An earlier run's outcome and stop count would end this run before it began,
 * and an earlier review or publish run's mark would lift a refusal for it. The files of an earlier run's pre-PR review log (A11-86) are not this run's either, nor is its stacked branch
 * (A11-116), nor are the pull requests and paths its planning brief and retries recorded (A11-207, A11-212), the count of
 * After-merge refusals sent back to its planner (A11-288), or the one send-back of a refused outcome (A11-489).
 * @param context The pool context.
 * @param folder The run's agent folder.
 * @param directory The run's folder.
 */
export function clearRunDirectory(context: PoolContext, folder: string, directory: string): void {
  refuseUnloadablePlugins(context, folder);
  mkdirSync(directory, { recursive: true });
  for (const file of EARLIER_RUN_FILES) {
    rmSync(join(directory, file), { force: true });
  }
}

/**
 * The pull requests each ticket of a planning run was told need a line in its plan, written beside the run's outcome file for the stop hook to check the plan against (A11-207).
 * @param directory The run's folder.
 * @param given What was given.
 */
function writeFindingsGiven(directory: string, given: FindingsGiven): void {
  writeFileSync(join(directory, FINDINGS_GIVEN_FILE), `${JSON.stringify(given)}\n`);
}

/**
 * The paths other tickets held when a planning brief was written, beside the run's outcome file for the stop hook and the settle step to check the plan's folder claims against (A11-212).
 * @param directory The run's folder.
 * @param claims The paths other tickets held, as the claims list them.
 */
function writeClaimsGiven(directory: string, claims: readonly HeldClaim[]): void {
  writeFileSync(join(directory, CLAIMS_GIVEN_FILE), `${JSON.stringify(claims)}\n`);
}

/**
 * Beside a run's brief, its copy of this machine's refusals and its connectors, and in the folder its agent starts in, its settings file. Exported for a talk session whose pinned version folder was
 * pruned while the run was finished: its hooks must name a folder that exists (A11-169). A talk session has a person in its terminal, so its stop is not held to the escalation list (A11-257); no other run is.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param given The run's agent folder and folder.
 * @param given.folder The run's agent folder.
 * @param given.dir The run's folder.
 */
export async function writeRunFiles(context: PoolContext, entry: Entry, given: RunFolders): Promise<void> {
  const { folder, dir: directory } = given;
  writeRefusalFiles(context, entry, directory);
  writeTalkMark(entry, directory);
  await writeStandoffMarks(context, entry, directory);
  writeCapMark(entry, directory);
  writeCycleMark(entry, directory);
  writeGateFiles(context, entry, directory);
  mkdirSync(join(folder, ".claude"), { recursive: true });
  const settingsText = JSON.stringify(workerSettings({ model: runChoice(context, entry).model, ticketDir: directory, readDirs: Object.values(context.settings.clones), hook: context.hook, plugins: context.settings.plugins }), null, 2);
  writeFileSync(join(folder, SETTINGS_FILE), `${settingsText}\n`);
}

function writeTalkMark(entry: Entry, directory: string): void {
  if (entry.talk === true) writeFileSync(join(directory, TALK_FILE), "\n");
  else rmSync(join(directory, TALK_FILE), { force: true });
}

function writeRefusalFiles(context: PoolContext, entry: Entry, directory: string): void {
  const { settings } = context;
  writeFileSync(join(directory, DENY_FILE), `${JSON.stringify(isPlanning(context, entry) || isStandoffPlanner(entry) || isCapPlanner(entry) ? [...settings.deny, ...PLANNING_DENY] : settings.deny)}\n`);
  writeFileSync(join(directory, CONNECTORS_FILE), `${JSON.stringify(settings.connectors)}\n`);
  writeFileSync(join(directory, PROTECTED_FILE), `${JSON.stringify(protectedPaths(settings.binDir))}\n`);
  writeFileSync(join(directory, SEARCH_ROOTS_FILE), `${JSON.stringify(searchRootsOf(settings))}\n`);
}

/**
 * The marks that let a run's pull requests through the gates. A ticket run on a machine with `tickets.drafts: false` may open its pull request ready, and mark
 * its own ready, in a round that answers feedback too (A11-358): A11-254's worker opened toolchain#60 in one, and the hook made it a draft. No planning run,
 * and no machine that keeps drafts, may. `pr:open` refuses a create until the reviewer ran on the local diff at the current commit, on a machine that turns
 * that review on (A11-440); only a worker's first start is briefed to run it (step 5b of `briefText`), so a feedback round is not held to it. The record of
 * the pull requests the run opened is the run's own, what the entry holds, which a round carries, and not an earlier run's (A11-358). The pre-PR review
 * skill is the gate's for a worker's pushes and a review run's, which push fixes; a planning run pushes nothing.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param directory The run's folder.
 */
function writeGateFiles(context: PoolContext, entry: Entry, directory: string): void {
  const { settings } = context;
  if (!settings.drafts && doesOpenPullRequests(context, entry)) writeFileSync(join(directory, READY_FILE), "\n");
  else rmSync(join(directory, READY_FILE), { force: true });
  if (settings.localReview === true && entry.review === undefined && doesOpenPullRequests(context, entry)) writeFileSync(join(directory, LOCAL_REVIEW_FILE), "\n");
  else rmSync(join(directory, LOCAL_REVIEW_FILE), { force: true });
  if (entry.opened === undefined || entry.opened.length === 0) rmSync(join(directory, OPENED_FILE), { force: true });
  else writeFileSync(join(directory, OPENED_FILE), entry.opened.map((pull) => `${JSON.stringify(pull)}\n`).join(""));
  if (settings.prReview === null || isPlanning(context, entry)) {rmSync(join(directory, PR_REVIEW_FILE), { force: true });}
  else {writeFileSync(join(directory, PR_REVIEW_FILE), `${JSON.stringify(settings.prReview)}\n`);}
}

/**
 * A batch's run folder, its brief and its files, for the tickets in `members`, the first of which is in the batch. Each ticket's files are
 * downloaded into its own {@link ticketDir}, as a run of its own would have them. Throws, with the reason, when any of it cannot be made.
 * @param context The pool context.
 */
export async function prepareBatch(context: PoolContext, members: readonly Entry[]): Promise<RunFolders> {
  const { settings } = context;
  const [lead] = members;
  const { dir: directory, folder } = runPlace(context, lead);
  if (settings.planner === null) throw new Error("this machine names no planner");
  clearRunDirectory(context, folder, directory);
  const tickets = await batchTickets(context, members);
  await writeBatchBrief({ context, members, tickets, dir: directory, planner: settings.planner });
  await writeRunFiles(context, lead, { folder, dir: directory });
  recordPluginCopies(context, members.map((member) => member.ticket.key), folder);
  return { folder, dir: directory };
}

async function batchTickets(context: PoolContext, members: readonly Entry[]): Promise<ReadBatchTicket[]> {
  const tickets: ReadBatchTicket[] = [];
  for (const member of members) {
    tickets.push(await batchTicketOf(context, member));
  }
  return tickets;
}

async function batchTicketOf(context: PoolContext, member: Entry): Promise<ReadBatchTicket> {
  const { settings, source } = context;
  const ticket = await current(context, member.ticket);
  const own = ticketDirectory(settings, ticket.key);
  mkdirSync(own, { recursive: true });
  const attachments = await source.download(ticket, own);
  const parent = await parentOf(context, ticket, own);
  const read = ticketReadOf(ticket, context.now());
  const comments = await readTicketComments(source, ticket.key);
  return { ticket, attachments, parent, read, comments, blockers: member.blockers, findings: findingsOf(member), closed: closedWorkOf(own) };
}

async function writeBatchBrief({ context, members, tickets, dir: directory, planner }: BatchBriefGiven): Promise<void> {
  const planDirectory = emptyPlanDirectory(directory);
  const claims = heldClaims(context.store.get().entries, members);
  const uncloned = await unclonedNames(context);
  const notes = notesFile(context.settings.brief, "tickets.brief");
  writeFileSync(join(directory, BRIEF_FILE), batchBrief(context, { members, tickets, planner, dir: directory, planDir: planDirectory, claims, uncloned, notes }));
  writeClaimsGiven(directory, claims);
  writeFindingsGiven(directory, tickets.map(({ ticket, findings = [] }) => ({ key: ticket.key, planDir: join(planDirectory, ticket.key), urls: findings.map(({ url }) => url) })));
  for (const { ticket, read, findings } of tickets) {
    update(context, (queue) => recordFindingsGiven(recordBriefed(queue, [ticket.key], read), ticket.key, (findings ?? []).map(({ url }) => url)));
  }
}

/**
 * The files a run the board starts for itself (a publish or a new-ticket run) is given beside its brief: its refusals, this machine's connectors, the
 * host's protected programs, and its settings file in the folder its agent starts in, which gives the worker the `readDirs`, `model` and `writer` it is passed. The caller writes its own mark first.
 * @param context The pool context.
 * @param place The run's place.
 * @param deny The deny rules.
 * @param deny.deny The deny rules the worker is given.
 * @param deny.readDirs The directories the worker may read.
 * @param deny.model The model the run starts with.
 * @param deny.writer The tracker writer, when the run may write to it.
 */
export function writeBoardRunFiles(context: PoolContext, place: RunPlace, { deny, readDirs, model, writer }: BoardRunFilesGiven): void {
  const { hook, settings } = context;
  writeFileSync(join(place.dir, DENY_FILE), `${JSON.stringify(deny)}\n`);
  writeFileSync(join(place.dir, CONNECTORS_FILE), `${JSON.stringify(settings.connectors)}\n`);
  writeFileSync(join(place.dir, PROTECTED_FILE), `${JSON.stringify(protectedPaths(settings.binDir))}\n`);
  writeFileSync(join(place.dir, SEARCH_ROOTS_FILE), `${JSON.stringify(searchRootsOf(settings))}\n`);
  mkdirSync(join(place.folder, ".claude"), { recursive: true });
  writeFileSync(join(place.folder, SETTINGS_FILE),
    `${JSON.stringify(workerSettings({ model, ticketDir: place.dir, readDirs, hook, plugins: settings.plugins, writer }), null, 2)}\n`);
}
