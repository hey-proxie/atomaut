// @ts-check
/**
 * A run's files, written before its agent starts: its brief, its refusals and connectors, and its settings file.
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { DEFAULT_KEYWORDS } from "../../plugins/contracts/tracker-records.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { listedOpenPulls } from "../board-view/listed-pulls.ts";
import { heldClaims } from "../board-view/overlap-hold.ts";
import { stackedOn } from "../board-view/pull-status-and-notes/status-and-holds.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { repositoryOf } from "../board-view/waits-on.ts";
import { closedWorkOf } from "../brief-text/closed-work-account.ts";
import { LIMITS_FILE, LIMITS_STAMP } from "../claude-limits/status-line.ts";
import { boardRecordsOf, withoutBoardRecords } from "../decisions/board-records.ts";
import { DECISIONS_ROUND_FILE } from "../decisions/decisions-files.ts";
import { replacedThisStart } from "../outside-calls/fallback-once.ts";
import type { FindingsGiven } from "../plan-claims/blocker-findings-check.types.ts";
import { CLAIMS_GIVEN_FILE, CLAIMS_RETRIED_FILE } from "../plan-claims/path-claims.ts";
import type { HeldClaim } from "../plan-claims/path-claims.types.ts";
import { hostFactsOf } from "../plugin-settings/plugin-contract.ts";
import { pluginProblems } from "../plugin-settings/plugins.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import { isPlanning, runChoice, runPlace, update } from "../pool/pool-state.ts";
import { findFolderSession, findTranscript } from "../pool/pool-transcripts.ts";
import { OUTCOME_SENT_BACK_FILE } from "../pool-settle/pool-outcome-send-back.ts";
import { writeDecisionsMark } from "../pool-ticket-text/pool-decisions-change.ts";
import { SENT_BACK_FILE } from "../pool-ticket-text/pool-plan-send-back.ts";
import { findingsOf } from "../pool-ticket-text/pool-ticket-text.ts";
import { LOCAL_REVIEW_FILE } from "../pull-opening/local-review-record.ts";
import { openedPullsOf } from "../pull-reading/opened-pulls.ts";
import { doesResumeStoppedSession } from "../queue/queue-blocker-wait.ts";
import { isCapPlanner } from "../queue/queue-cap.ts";
import { isPlannersRound } from "../queue/queue-decisions.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { recordPluginCopy } from "../queue/queue-pins.ts";
import { lostBeforeThisStart } from "../queue/queue-readopt.ts";
import { recordBriefed, recordFindingsGiven, recordPlannerRead } from "../queue/queue-ticket-text.ts";
import { heldName } from "../repo-holds/holds.ts";
import { briefLessons } from "../retro/lessons-brief.ts";
import type { RepositoryLessons } from "../retro/lessons-brief.types.ts";
import { CAP_DECISION_FILE, CAP_PLANNER_FILE } from "../round-limits/cap-files.ts";
import { CYCLE_DECISION_FILE, CYCLE_PLANNER_FILE } from "../round-limits/cycle-files.ts";
import { STANDOFF_DECISION_FILE, STANDOFF_PLANNER_FILE, STANDOFF_ROUND_FILE } from "../round-limits/standoff-files.ts";
import { keepingStackBase, STACK_BASE_FILE } from "../stacked-pulls/stack-rebase/stack-base-file.ts";
import { addProcessesSection } from "../ticket-process/brief-section.ts";
import { readTicketComments } from "../ticket-source/ticket-comments.ts";
import { ticketDirectory, ticketFolder } from "../ticket-source/ticket-paths.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import { searchRootsOf } from "../wide-search/search-roots.ts";
import type { ParentTicket } from "../worker-files/worker-files.ts";
import { batchPlanBriefText, BRIEF_FILE, briefText, CONNECTORS_FILE, DENY_FILE, FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE, OPENED_FILE, OUTCOME_FILE, planBriefText, PLANNING_DENY, PR_REVIEW_FILE, PR_REVIEW_LOG_FILE, PROTECTED_FILE, protectedPaths, PUBLISH_FILE, READY_FILE, RELEASED_FILE, REVIEW_FILE, reviewBriefText, SEARCH_ROOTS_FILE, STOP_COUNT_FILE, TALK_FILE, workerSettings, WORKING_STOP_FILE } from "../worker-files/worker-files.ts";
import { emptyPlanDirectory, writeCapPlanBrief, writeCycleBrief, writeStandoffPlanBrief } from "./planner-round-briefs.ts";
import { unclonedNames } from "./pool-org-repos.ts";
import { pluginCopiesOf, toolCommandOf } from "./pool-pin.ts";
import type { BatchBriefGiven, BoardRunFilesGiven, DescriptionChange, GatheredRun, PlannerRoundGiven, PreparedRun, ReadBatchTicket, RunFolders } from "./pool-prepare.types.ts";
import { writeCapMark, writeCycleMark, writeStandoffMarks } from "./round-marks.ts";

const SETTINGS_FILE = ".claude/settings.local.json";

/**
 * The Claude session a talk session resumes: the one its run ended in, while its transcript is still there, or else the newest one Claude Code kept for the
 * folder the run's agent started in, which for a batch's run is the batch's folder. Undefined when there is none.
 * @param context The pool context.
 * @param entry The run's queue entry.
 */
export function talkSession(context: PoolContext, entry: Entry): string | undefined {
  const { transcripts } = context;
  if (entry.session !== undefined && findTranscript(transcripts, entry.session) !== null) return entry.session;
  return findFolderSession(transcripts, runPlace(context, entry).folder) ?? undefined;
}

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
  const { settings } = context;
  const { ticket, folder, dir: directory, notes, connectors, read, replaced } = run;
  const resumed = replaced === undefined ? sessionToResume(context, entry) : undefined;
  const boardRecords = boardRecordsOf(context.store.get(), ticket.key);
  writeFileSync(join(directory, BRIEF_FILE), reviewBriefText({ ticket, folder, ticketDir: directory, toolCommand: toolCommandOf(context), prs: openPulls(entry), notes, reviewNotes: notesFile(settings.review, "tickets.review"),
    connectors, resumed: resumed !== undefined, feedback: entry.feedback, asked: entry.asked === true, decisions: entry.decisions === true, standoff: entry.standoff?.stage === "worker", conflict: entry.conflict, prReview: settings.prReview ?? undefined, read, previous: entry.briefedAgainst, held: entry.ciHold?.reason ?? entry.ciTold, released: entry.stoppedForBlocker?.released, replaced, boardRecords }));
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

/** A description's change, `from` one text `to` the next, as a planner is shown it: the board's own entries (`records`) are no part of what changed. */
const withoutRecordsIn = ({ from, to }: DescriptionChange, records: readonly string[]): DescriptionChange =>
  ({ from: withoutBoardRecords(from, records), to: withoutBoardRecords(to, records) });

async function plannerRound({ context, entry, run, planner }: PlannerRoundGiven): Promise<void> {
  const { ticket, dir: directory, attachments, parent, notes, connectors, read, findings, closed: isClosed, replaced } = run;
  const planDirectory = emptyPlanDirectory(directory);
  const replan = entry.previousPlan === undefined ? undefined : { files: entry.previousPlan, ...(entry.ticketChange && { change: withoutRecordsIn(entry.ticketChange, boardRecordsOf(context.store.get(), ticket.key)) }), ...(entry.planRefused !== undefined && { refused: entry.planRefused }), ...(entry.planHeld && { held: entry.planHeld }), ...(entry.movedFor !== undefined && { moved: entry.movedFor }), findings: findings.length > 0 };
  const claims = heldClaims(context.store.get().entries, [entry]); const lessonRepos = [repositoryOf(entry)];
  writeFileSync(join(directory, BRIEF_FILE), planBriefText({ ticket, ticketDir: directory, planDir: planDirectory, attachments, parent: parent ?? undefined, clones: context.settings.clones, uncloned: await unclonedNames(context), run: planner.run,
    notes, connectors, read, comments: await readTicketComments(context.source, ticket.key), blockers: entry.blockers, findings, closed: isClosed, claims, ...(replan && { replan }), replaced, lessons: lessonsFor(context, lessonRepos) }));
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
  const { settings, source, store } = context;
  const { ticket, folder, dir: directory, attachments, parent, notes, connectors, read, findings, closed: isClosed, replaced } = run;
  const tool = toolCommandOf(context); const worktreeCommand = `${tool} ticket:worktree`; const prOpenCommand = `${tool} pr:open`;
  const localReviewCommand = settings.localReview === true ? { localReviewCommand: `${tool} ticket:review-local` } : {};
  const snapshot = store.get(); const lessonRepos = [repositoryOf(entry), ...entry.repos];
  writeFileSync(join(directory, BRIEF_FILE), briefText({ ticket, folder, ticketDir: directory, attachments, parent: parent ?? undefined, blockers: entry.blockers,
    stackedOn: stackedOn(entry, snapshot.entries), ...(entry.overlapStack !== undefined && { overlapStack: entry.overlapStack }), steps: entry.steps, ...(entry.continues !== undefined && { continues: entry.continues }), ...(entry.stepBase !== undefined && { stepBase: entry.stepBase }), clones: settings.clones, worktreeCommand, prOpenCommand, repo: repositoryOf(entry) ?? undefined, unpushable: unpushableClones(snapshot),
    notes, connectors, planned: entry.planned === true, drafts: settings.drafts, designTools: settings.designTools, capture: settings.capture, prReview: settings.prReview ?? undefined, keywords: source.keywords ?? DEFAULT_KEYWORDS,
    read, ...(await lateReadsOf(context, entry, ticket.key)), findings, closed: isClosed, held: entry.ciHold?.reason ?? entry.ciTold, released: entry.stoppedForBlocker?.released, lost: lostBeforeThisStart(entry), replaced, ...localReviewCommand,
    lessons: lessonsFor(context, lessonRepos) }));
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
 * The ticket as the tracker has it now, so an edit made after it was queued reaches the worker. Its branch stays the one it was queued with,
 * which a retry's worktree is already on. A ticket the tracker no longer has is briefed as it was queued.
 * @param context The pool context.
 * @param queued The ticket as it was queued.
 */
export async function current(context: PoolContext, queued: Ticket): Promise<Ticket> {
  const { source } = context;
  const fresh = await source.read(queued.key);
  return fresh === null ? queued : { ...fresh, branch: queued.branch };
}

/**
 * The Claude session a review run resumes: the one its last run ended in, while its transcript is still there, or else the newest one Claude
 * Code kept for the ticket's folder. Undefined when there is none, and the review run starts a fresh worker.
 * @param context The pool context.
 * @param entry The run's queue entry.
 */
export function sessionToResume(context: PoolContext, entry: Entry): string | undefined {
  const { settings, transcripts } = context;
  if (entry.session !== undefined && findTranscript(transcripts, entry.session) !== null) return entry.session;
  return findFolderSession(transcripts, ticketFolder(settings, entry.ticket.key)) ?? undefined;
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
 * The lessons a worker or planner brief carries for `repos` (A11-432): each one's lessons file, read now so a person's edit or delete on the board is in it, and none while `tickets.lessons` is off.
 * A file that cannot be read is said on the board's log and left out.
 * @param settings The machine's settings.
 * @param settings.settings The machine's settings.
 */
function lessonsFor({ settings }: PoolContext, repos: readonly (string | null)[]): RepositoryLessons[] {
  if (settings.lessons !== true) return [];
  return briefLessons({ stateDir: settings.stateDir, repos: repos.filter((repository): repository is string => repository !== null), log: (line) => process.stderr.write(`ticket:serve: ${line}\n`) });
}

/**
 * Whether the run being prepared recorded numbered plan steps as it started (A11-219): the entry the start was given is the queued one, so the queue's is read. PURE.
 * @param entries The queue's entries.
 * @param ticket The ticket the run is for.
 * @param ticket.ticket The ticket the run is for.
 */
const hasStartedSteps = (entries: readonly Entry[], { ticket }: Entry): boolean => (entries.find((error) => error.ticket.key === ticket.key)?.plannedSteps ?? []).length > 0;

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
  const { deps: dependencies, settings } = context;
  const { unreachable, rows } = pluginProblems({ wanted: settings.plugins, folder, host: hostFactsOf(settings) }, { record: dependencies.pluginRecord, agentOrgVersion: dependencies.agentOrgVersion });
  const problems = [...unreachable, ...rows.map(({ why }) => why)];
  if (problems.length > 0) throw new Error(problems.join(" "));
  mkdirSync(directory, { recursive: true });
  for (const file of [OUTCOME_FILE, STOP_COUNT_FILE, WORKING_STOP_FILE, FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE, CLAIMS_GIVEN_FILE, CLAIMS_RETRIED_FILE, SENT_BACK_FILE, OUTCOME_SENT_BACK_FILE, REVIEW_FILE, PUBLISH_FILE, OPENED_FILE, TALK_FILE, PR_REVIEW_FILE, PR_REVIEW_LOG_FILE, STACK_BASE_FILE, STANDOFF_PLANNER_FILE, STANDOFF_ROUND_FILE, STANDOFF_DECISION_FILE, CAP_PLANNER_FILE, CAP_DECISION_FILE, CYCLE_PLANNER_FILE, CYCLE_DECISION_FILE, DECISIONS_ROUND_FILE, RELEASED_FILE, LIMITS_FILE, LIMITS_STAMP]) {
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
 * Whether the run is the planner's round for a stand-off (A11-290): a review round of the ticket's pull requests that starts as the planner, not as the worker.
 * @param entry The run's queue entry.
 */
export const isStandoffPlanner = (entry: Entry): boolean => entry.standoff?.stage === "planner" && entry.review !== undefined;

/**
 * The conventions plugins' installs this start's session gets, noted on the run for `doctor` (A11-169). Best effort: the install record is read, and never refuses a start.
 * @param context The pool context.
 * @param keys The keys of the tickets the run is recorded for.
 * @param folder The run's agent folder.
 */
function recordPluginCopies(context: PoolContext, keys: readonly string[], folder: string): void {
  const { deps: dependencies, settings } = context;
  update(context, (queue) => recordPluginCopy(queue, keys, pluginCopiesOf(settings.plugins, folder, dependencies.pluginRecord)));
}

/**
 * Whether a run is one that opens pull requests: a worker's, in a first run or a round, and no planner's of any kind.
 * @param context The pool context.
 * @param entry The run's queue entry.
 */
const doesOpenPullRequests = (context: PoolContext, entry: Entry): boolean => !isPlanning(context, entry) && !isStandoffPlanner(entry) && !isCapPlanner(entry);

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
  const { settings, store } = context;
  const planDirectory = emptyPlanDirectory(directory);
  const claims = heldClaims(store.get().entries, members); const batchRepos = members.map(repositoryOf);
  writeFileSync(join(directory, BRIEF_FILE), batchPlanBriefText({ tickets, runDir: directory, planDir: planDirectory, clones: settings.clones, uncloned: await unclonedNames(context), run: planner.run,
    notes: notesFile(settings.brief, "tickets.brief"), connectors: settings.connectors, claims, lessons: lessonsFor(context, batchRepos) }));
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

/**
 * The repositories the board holds because it cannot push to them (HEY-392), each with its `owner/name`. PURE.
 *
 * @param queue the queue holding the repositories
 */
const unpushableClones = (queue: Queue): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(queue.repoHolds ?? {}).flatMap(([repository, hold]) => (hold.kind === "access" ? [[repository, heldName(repository, hold)]] : [])));
