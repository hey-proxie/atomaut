// @ts-check
/**
 * A run's files, written before its agent starts: its brief, its refusals and connectors, and its settings file.
 */

import { boardRecordsOf, withoutBoardRecords } from "../decisions/board-records.ts";
import { heldName } from "../repo-holds/holds.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { listedOpenPulls } from "../board-view/listed-pulls.ts";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { closedWorkOf } from "../brief-text/closed-work-account.ts";
import { findingsOf } from "../pool-ticket-text/pool-ticket-text.ts";
import { CAP_DECISION_FILE, CAP_PLANNER_FILE } from "../round-limits/cap-files.ts";
import { isCapPlanner } from "../queue/queue-cap.ts";
import { isPlannersRound } from "../queue/queue-decisions.ts";
import { STANDOFF_DECISION_FILE, STANDOFF_PLANNER_FILE, STANDOFF_ROUND_FILE } from "../round-limits/standoff-files.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import { readTicketComments } from "../ticket-source/ticket-comments.ts";
import { findFolderSession, findTranscript } from "../pool/pool-transcripts.ts";
import { ticketDir, ticketFolder } from "../ticket-source/ticket-paths.ts";
import { DEFAULT_KEYWORDS, type Ticket, type TrackerWriting } from "../ticket-source/source.ts";
import { batchPlanBriefText, type BatchTicket, BRIEF_FILE, briefText, CONNECTORS_FILE, DENY_FILE, FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE, OUTCOME_FILE, type ParentTicket, planBriefText, PLANNING_DENY, PR_REVIEW_FILE, PR_REVIEW_LOG_FILE, PROTECTED_FILE, protectedPaths, OPENED_FILE, PUBLISH_FILE, READY_FILE, REVIEW_FILE, reviewBriefText, STOP_COUNT_FILE, TALK_FILE, workerSettings, WORKING_STOP_FILE } from "../worker-files/worker-files.ts";
import { join } from "node:path";
import { LOCAL_REVIEW_FILE } from "../pull-opening/local-review-record.ts";
import { unclonedNames } from "./pool-org-repos.ts";
import { isPlanning, runChoice, runPlace, update } from "../pool/pool-state.ts";
import { heldClaims } from "../board-view/overlap-hold.ts";
import { repoOf, stackedOn } from "../board-view/pull-status-and-notes.ts";
import { STACK_BASE_FILE } from "../stacked-pulls/stack-rebase.ts";
import { pluginProblems } from "../plugin-settings/plugins.ts";
import { hostFactsOf } from "../plugin-settings/plugin-contract.ts";
import { type RunPlace } from "../pool/pool-paths.ts";
import { type DenyRule } from "../settings/settings.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { openedPullsOf } from "../pull-reading/opened-pulls.ts";
import { pluginCopiesOf } from "./pool-pin.ts";
import { recordPluginCopy } from "../queue/queue-pins.ts";
import { resumesStoppedSession } from "../queue/queue-blocker-wait.ts";
import { lostBeforeThisStart } from "../queue/queue-readopt.ts";
import { replacedThisStart } from "../outside-calls/fallback-once.ts";
import { type FindingsGiven } from "../plan-claims/blocker-findings-check.ts";
import { CLAIMS_GIVEN_FILE, CLAIMS_RETRIED_FILE, type HeldClaim } from "../plan-claims/path-claims.ts";
import { SENT_BACK_FILE } from "../pool-ticket-text/pool-plan-send-back.ts";
import { OUTCOME_SENT_BACK_FILE } from "../pool-settle/pool-outcome-send-back.ts";
import { recordBriefed, recordFindingsGiven, recordPlannerRead } from "../queue/queue-ticket-text.ts";
import { DECISIONS_ROUND_FILE } from "../decisions/decisions-files.ts";
import { writeDecisionsMark } from "../pool-ticket-text/pool-decisions-change.ts";
import { briefLessons, type RepoLessons } from "../retro/lessons-brief.ts";
import { CYCLE_DECISION_FILE, CYCLE_PLANNER_FILE } from "../round-limits/cycle-files.ts";
import { addProcessesSection } from "../ticket-process/brief-section.ts";
import { emptyPlanDir, writeCapPlanBrief, writeCycleBrief, writeStandoffPlanBrief } from "./planner-round-briefs.ts";
import { writeCapMark, writeCycleMark, writeStandoffMarks } from "./round-marks.ts";

const SETTINGS_FILE = ".claude/settings.local.json";

/**
 * The Claude session a talk session resumes: the one its run ended in, while its transcript is still there, or else the newest one Claude Code kept for the
 * folder the run's agent started in, which for a batch's run is the batch's folder. Undefined when there is none.
 * @param ctx The pool context.
 * @param entry The run's queue entry.
 */
export function talkSession(ctx: PoolContext, entry: Entry): string | undefined {
  const { transcripts } = ctx;
  if (entry.session !== undefined && findTranscript(transcripts, entry.session) !== null) return entry.session;
  return findFolderSession(transcripts, runPlace(ctx, entry).folder) ?? undefined;
}

/**
 * The ticket's folder, its brief, its copy of this machine's refusals and its settings file. The folder sits among the person's repositories
 * (under `worktreeRoot`), so the worker starts with the workspace's own `CLAUDE.md` around it, and it is no repository itself: the worker makes
 * its worktrees inside it with `ticket:worktree` once it has decided where the work lands. A fresh agent the board put in place of a stuck one (A11-490) resumes no session, not the run's nor the folder's last one, and its brief or its planner's feedback says why. Throws, with the reason, when any of it cannot be made, and before making any of it when a plugin the worker needs would not load in that folder.
 * @param ctx The pool context.
 * @param entry The run's queue entry.
 */
export async function prepare(ctx: PoolContext, entry: Entry): Promise<{ folder: string; dir: string; resume?: string }> {
  const run = await gatherRun(ctx, entry);
  const resume = await writeBrief(ctx, entry, run);
  addProcessesSection(join(run.dir, BRIEF_FILE), run.dir, { key: run.ticket.key, now: ctx.now() });
  update(ctx, (queue) => (isPlannersRound(entry) ? recordPlannerRead(queue, run.ticket.key, run.read) : recordBriefed(queue, [run.ticket.key], run.read)));
  await writeRunFiles(ctx, entry, { folder: run.folder, dir: run.dir });
  recordPluginCopies(ctx, [entry.ticket.key], run.folder);
  return { folder: run.folder, dir: run.dir, ...(resume ? { resume } : {}) };
}

/**
 * The text this brief is written from, and the findings of the blockers' merged pull requests the run has learned from (A11-167). The work pull requests
 * of this ticket held when they were closed without merging, which the board listed (A11-249), are accounted for by the plan and the pull request. A run the
 * board stopped resumes its own Claude session, whatever kind of run it was: on the new version after an update (A11-169), or once the tickets its worker
 * waited on are done (A11-272).
 * @param ctx The pool context.
 * @param entry The run's queue entry.
 */
async function gatherRun(ctx: PoolContext, entry: Entry) {
  const ticket = await current(ctx, entry.ticket);
  const read = ticketReadOf(ticket, ctx.now());
  const findings = findingsOf(entry);
  const { dir, folder, closed } = clearedRunFolder(ctx, ticket);
  const attachments = await ctx.source.download(ticket, dir);
  const parent = await parentOf(ctx, ticket, dir);
  const notes = notesFile(ctx.settings.brief, "tickets.brief");
  const replaced = replacedThisStart(entry);
  const resume = resumesStoppedSession(entry) ? sessionToResume(ctx, entry) : undefined;
  return { ticket, read, findings, dir, folder, closed, attachments, parent, notes, connectors: ctx.settings.connectors, replaced, resume };
}

function clearedRunFolder(ctx: PoolContext, ticket: Ticket) {
  const { settings } = ctx;
  const dir = ticketDir(settings, ticket.key);
  const closed = closedWorkOf(dir);
  const folder = ticketFolder(settings, ticket.key);
  clearRunDir(ctx, folder, dir);
  return { dir, folder, closed };
}

type GatheredRun = Awaited<ReturnType<typeof gatherRun>>;

/**
 * Writes the brief of the round the run starts as, and returns the Claude session the run resumes. A planner's round for a wait cycle of blockers alone
 * (A11-497), for a run at the board's round cap (A11-343) and for a stand-off (A11-290) is a planner of its own and resumes no session. The planner's round
 * for a run at the round cap is a planner and not the worker resumed.
 * @param ctx The pool context.
 * @param entry The run's queue entry.
 * @param run The run as gatherRun read it.
 */
async function writeBrief(ctx: PoolContext, entry: Entry, run: GatheredRun): Promise<string | undefined> {
  if (entry.cycleRound !== undefined) {
    writeCycleBrief(ctx, entry.cycleRound, run);
    return undefined;
  }
  if (entry.review !== undefined && isCapPlanner(entry)) return capRoundBrief(ctx, entry, run);
  if (entry.review !== undefined && isStandoffPlanner(entry)) return standoffRoundBrief(ctx, entry, run);
  if (entry.review !== undefined) return reviewRound(ctx, entry, run);
  if (isPlanning(ctx, entry) && ctx.settings.planner) await plannerRound({ ctx, entry, run, planner: ctx.settings.planner });
  else await workerRound(ctx, entry, run);
  return run.resume;
}

async function reviewRound(ctx: PoolContext, entry: Entry, run: GatheredRun): Promise<string | undefined> {
  const { settings } = ctx;
  const { ticket, folder, dir, notes, connectors, read, replaced } = run;
  const resumed = replaced === undefined ? sessionToResume(ctx, entry) : undefined;
  writeFileSync(join(dir, BRIEF_FILE), reviewBriefText({ ticket, folder, ticketDir: dir, prs: openPulls(entry), notes, reviewNotes: notesFile(settings.review, "tickets.review"),
    connectors, resumed: resumed !== undefined, feedback: entry.feedback, asked: entry.asked === true, decisions: entry.decisions === true, standoff: entry.standoff?.stage === "worker", conflict: entry.conflict, prReview: settings.prReview, read, previous: entry.briefedAgainst, held: entry.ciHold?.reason ?? entry.ciTold, released: entry.stoppedForBlocker?.released, replaced, boardRecords: boardRecordsOf(ctx.store.get(), ticket.key) }));
  await writeDecisionsMark(ctx, entry, { dir, text: { briefed: entry.briefedAgainst, read } });
  writeFileSync(join(dir, REVIEW_FILE), `${JSON.stringify(listedOpenPulls(entry))}\n`);
  return resumed;
}

async function capRoundBrief(ctx: PoolContext, entry: Entry, run: GatheredRun): Promise<undefined> {
  await writeCapPlanBrief(ctx, entry, run);
  writeFileSync(join(run.dir, REVIEW_FILE), `${JSON.stringify(entry.review)}\n`);
  return undefined;
}

async function standoffRoundBrief(ctx: PoolContext, entry: Entry, run: GatheredRun): Promise<undefined> {
  await writeStandoffPlanBrief(ctx, entry, run);
  writeFileSync(join(run.dir, REVIEW_FILE), `${JSON.stringify(entry.review)}\n`);
  return undefined;
}

/** A description's change, `from` one text `to` the next, as a planner is shown it: the board's own entries (`records`) are no part of what changed. */
const withoutRecordsIn = ({ from, to }: Readonly<{ from: string; to: string }>, records: readonly string[]): Readonly<{ from: string; to: string }> =>
  ({ from: withoutBoardRecords(from, records), to: withoutBoardRecords(to, records) });

async function plannerRound({ ctx, entry, run, planner }: Readonly<{ ctx: PoolContext; entry: Entry; run: GatheredRun; planner: NonNullable<PoolContext["settings"]["planner"]> }>): Promise<void> {
  const { ticket, dir, attachments, parent, notes, connectors, read, findings, closed, replaced } = run;
  const planDir = emptyPlanDir(dir);
  const replan = entry.previousPlan === undefined ? undefined : { files: entry.previousPlan, ...(entry.ticketChange ? { change: withoutRecordsIn(entry.ticketChange, boardRecordsOf(ctx.store.get(), ticket.key)) } : {}), ...(entry.planRefused === undefined ? {} : { refused: entry.planRefused }), findings: findings.length > 0 };
  const claims = heldClaims(ctx.store.get().entries, [entry]);
  writeFileSync(join(dir, BRIEF_FILE), planBriefText({ ticket, ticketDir: dir, planDir, attachments, parent, clones: ctx.settings.clones, uncloned: await unclonedNames(ctx), run: planner.run,
    notes, connectors, read, comments: await readTicketComments(ctx.source, ticket.key), blockers: entry.blockers, findings, closed, claims, ...(replan ? { replan } : {}), replaced, lessons: lessonsFor(ctx, [repoOf(entry)]) }));
  writeClaimsGiven(dir, claims);
  const urls = findings.map(({ url }) => url);
  writeFindingsGiven(dir, [{ key: ticket.key, planDir, urls }]);
  update(ctx, (queue) => recordFindingsGiven(queue, ticket.key, urls));
}

/**
 * The review of the worker's local diff before its pull request opens (A11-440) is asked for only on a machine that turns it on.
 * @param ctx The pool context.
 * @param entry The run's queue entry.
 * @param run The run as gatherRun read it.
 */
async function workerRound(ctx: PoolContext, entry: Entry, run: GatheredRun): Promise<void> {
  const { hook, settings, source, store } = ctx;
  const { ticket, folder, dir, attachments, parent, notes, connectors, read, findings, closed, replaced } = run;
  const worktreeCommand = `${hook.node} ${hook.bin} ticket:worktree`;
  const prOpenCommand = `${hook.node} ${hook.bin} pr:open`;
  const localReviewCommand = settings.localReview === true ? { localReviewCommand: `${hook.node} ${hook.bin} ticket:review-local` } : {};
  writeFileSync(join(dir, BRIEF_FILE), briefText({ ticket, folder, ticketDir: dir, attachments, parent, blockers: entry.blockers,
    stackedOn: stackedOn(entry, store.get().entries), ...(entry.overlapStack === undefined ? {} : { overlapStack: entry.overlapStack }), steps: entry.steps, ...(entry.continues === undefined ? {} : { continues: entry.continues }), ...(entry.stepBase === undefined ? {} : { stepBase: entry.stepBase }), clones: settings.clones, worktreeCommand, prOpenCommand, repo: repoOf(entry), unpushable: unpushableClones(store.get()),
    notes, connectors, planned: entry.planned === true, drafts: settings.drafts, designTools: settings.designTools, capture: settings.capture, prReview: settings.prReview, keywords: source.keywords ?? DEFAULT_KEYWORDS,
    read, comments: await readTicketComments(source, ticket.key), findings, closed, numberedSteps: startedSteps(store.get().entries, entry), opened: await openedPullsOf(ctx, entry), held: entry.ciHold?.reason ?? entry.ciTold, released: entry.stoppedForBlocker?.released, lost: lostBeforeThisStart(entry), replaced, ...localReviewCommand,
    lessons: lessonsFor(ctx, [repoOf(entry), ...entry.repos]) }));
}

/**
 * The ticket this one is part of, with its files in `<dir>/parent`, or `null`. A child's binding decisions are often in its parent's plan. A run queued before tickets carried a parent has none recorded.
 * @param ctx The pool context.
 * @param ticket The ticket the run is for.
 * @param dir The run's folder.
 */
async function parentOf(ctx: PoolContext, ticket: Ticket, dir: string): Promise<ParentTicket | null> {
  const { source } = ctx;
  if (!ticket.parent) return null;
  const parent = await source.read(ticket.parent);
  if (parent === null) return null;
  const parentDir = join(dir, "parent");
  mkdirSync(parentDir, { recursive: true });
  return { ticket: parent, attachments: await source.download(parent, parentDir) };
}

/**
 * The ticket as the tracker has it now, so an edit made after it was queued reaches the worker. Its branch stays the one it was queued with,
 * which a retry's worktree is already on. A ticket the tracker no longer has is briefed as it was queued.
 * @param ctx The pool context.
 * @param queued The ticket as it was queued.
 */
export async function current(ctx: PoolContext, queued: Ticket): Promise<Ticket> {
  const { source } = ctx;
  const fresh = await source.read(queued.key);
  return fresh === null ? queued : { ...fresh, branch: queued.branch };
}

/**
 * The Claude session a review run resumes: the one its last run ended in, while its transcript is still there, or else the newest one Claude
 * Code kept for the ticket's folder. Undefined when there is none, and the review run starts a fresh worker.
 * @param ctx The pool context.
 * @param entry The run's queue entry.
 */
export function sessionToResume(ctx: PoolContext, entry: Entry): string | undefined {
  const { settings, transcripts } = ctx;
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
function lessonsFor({ settings }: PoolContext, repos: readonly (string | null)[]): RepoLessons[] {
  if (settings.lessons !== true) return [];
  return briefLessons({ stateDir: settings.stateDir, repos, log: (line) => process.stderr.write(`ticket:serve: ${line}\n`) });
}

/**
 * Whether the run being prepared recorded numbered plan steps as it started (A11-219): the entry the start was given is the queued one, so the queue's is read. PURE.
 * @param entries The queue's entries.
 * @param ticket The ticket the run is for.
 * @param ticket.ticket The ticket the run is for.
 */
const startedSteps = (entries: readonly Entry[], { ticket }: Entry): boolean => (entries.find((e) => e.ticket.key === ticket.key)?.plannedSteps ?? []).length > 0;

/**
 * Make a run's folder ready, with nothing left of an earlier run in it. Throws, before making any of it, when a plugin the worker needs would
 * not load in the folder its agent starts in, or a plugin's declared contract does not match the host's keys.
 * A worker without its plugins runs without the skills and guards its brief counts on, so it is not started at all. Nor is one whose plugin declares a
 * contract this machine does not meet: the Settings page reads the same rows. An earlier run's outcome and stop count would end this run before it began,
 * and an earlier review or publish run's mark would lift a refusal for it. The files of an earlier run's pre-PR review log (A11-86) and its stacked branch
 * (A11-116) are not this run's either, nor are the pull requests and paths its planning brief and retries recorded (A11-207, A11-212), the count of
 * After-merge refusals sent back to its planner (A11-288), or the one send-back of a refused outcome (A11-489).
 * @param ctx The pool context.
 * @param folder The run's agent folder.
 * @param dir The run's folder.
 */
export function clearRunDir(ctx: PoolContext, folder: string, dir: string): void {
  const { deps, settings } = ctx;
  const { unreachable, rows } = pluginProblems({ wanted: settings.plugins, folder, host: hostFactsOf(settings) }, { record: deps.pluginRecord, agentOrgVersion: deps.agentOrgVersion });
  const problems = [...unreachable, ...rows.map(({ why }) => why)];
  if (problems.length > 0) throw new Error(problems.join(" "));
  mkdirSync(dir, { recursive: true });
  for (const file of [OUTCOME_FILE, STOP_COUNT_FILE, WORKING_STOP_FILE, FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE, CLAIMS_GIVEN_FILE, CLAIMS_RETRIED_FILE, SENT_BACK_FILE, OUTCOME_SENT_BACK_FILE, REVIEW_FILE, PUBLISH_FILE, OPENED_FILE, TALK_FILE, PR_REVIEW_FILE, PR_REVIEW_LOG_FILE, STACK_BASE_FILE, STANDOFF_PLANNER_FILE, STANDOFF_ROUND_FILE, STANDOFF_DECISION_FILE, CAP_PLANNER_FILE, CAP_DECISION_FILE, CYCLE_PLANNER_FILE, CYCLE_DECISION_FILE, DECISIONS_ROUND_FILE]) {
    rmSync(join(dir, file), { force: true });
  }
}

/**
 * The pull requests each ticket of a planning run was told need a line in its plan, written beside the run's outcome file for the stop hook to check the plan against (A11-207).
 * @param dir The run's folder.
 * @param given What was given.
 */
function writeFindingsGiven(dir: string, given: FindingsGiven): void {
  writeFileSync(join(dir, FINDINGS_GIVEN_FILE), `${JSON.stringify(given)}\n`);
}

/**
 * The paths other tickets held when a planning brief was written, beside the run's outcome file for the stop hook and the settle step to check the plan's folder claims against (A11-212).
 * @param dir The run's folder.
 * @param claims The paths other tickets held, as the claims list them.
 */
function writeClaimsGiven(dir: string, claims: readonly HeldClaim[]): void {
  writeFileSync(join(dir, CLAIMS_GIVEN_FILE), `${JSON.stringify(claims)}\n`);
}

/**
 * Whether the run is the planner's round for a stand-off (A11-290): a review round of the ticket's pull requests that starts as the planner, not as the worker.
 * @param entry The run's queue entry.
 */
export const isStandoffPlanner = (entry: Entry): boolean => entry.standoff?.stage === "planner" && entry.review !== undefined;

/**
 * The conventions plugins' installs this start's session gets, noted on the run for `doctor` (A11-169). Best effort: the install record is read, and never refuses a start.
 * @param ctx The pool context.
 * @param keys The keys of the tickets the run is recorded for.
 * @param folder The run's agent folder.
 */
function recordPluginCopies(ctx: PoolContext, keys: readonly string[], folder: string): void {
  const { deps, settings } = ctx;
  update(ctx, (queue) => recordPluginCopy(queue, keys, pluginCopiesOf(settings.plugins, folder, deps.pluginRecord)));
}

/**
 * Whether a run is one that opens pull requests: a worker's, in a first run or a round, and no planner's of any kind.
 * @param ctx The pool context.
 * @param entry The run's queue entry.
 */
const opensPullRequests = (ctx: PoolContext, entry: Entry): boolean => !isPlanning(ctx, entry) && !isStandoffPlanner(entry) && !isCapPlanner(entry);

/**
 * Beside a run's brief, its copy of this machine's refusals and its connectors, and in the folder its agent starts in, its settings file. Exported for a talk session whose pinned version folder was
 * pruned while the run was finished: its hooks must name a folder that exists (A11-169). A talk session has a person in its terminal, so its stop is not held to the escalation list (A11-257); no other run is.
 * @param ctx The pool context.
 * @param entry The run's queue entry.
 * @param given The run's agent folder and folder.
 * @param given.folder The run's agent folder.
 * @param given.dir The run's folder.
 */
export async function writeRunFiles(ctx: PoolContext, entry: Entry, given: { folder: string; dir: string }): Promise<void> {
  const { folder, dir } = given;
  writeRefusalFiles(ctx, entry, dir);
  writeTalkMark(entry, dir);
  await writeStandoffMarks(ctx, entry, dir);
  writeCapMark(entry, dir);
  writeCycleMark(entry, dir);
  writeGateFiles(ctx, entry, dir);
  mkdirSync(join(folder, ".claude"), { recursive: true });
  writeFileSync(join(folder, SETTINGS_FILE),
    `${JSON.stringify(workerSettings({ model: runChoice(ctx, entry).model, ticketDir: dir, readDirs: Object.values(ctx.settings.clones), hook: ctx.hook, plugins: ctx.settings.plugins }), null, 2)}\n`);
}

function writeTalkMark(entry: Entry, dir: string): void {
  if (entry.talk === true) writeFileSync(join(dir, TALK_FILE), "\n");
  else rmSync(join(dir, TALK_FILE), { force: true });
}

function writeRefusalFiles(ctx: PoolContext, entry: Entry, dir: string): void {
  const { settings } = ctx;
  writeFileSync(join(dir, DENY_FILE), `${JSON.stringify(isPlanning(ctx, entry) || isStandoffPlanner(entry) || isCapPlanner(entry) ? [...settings.deny, ...PLANNING_DENY] : settings.deny)}\n`);
  writeFileSync(join(dir, CONNECTORS_FILE), `${JSON.stringify(settings.connectors)}\n`);
  writeFileSync(join(dir, PROTECTED_FILE), `${JSON.stringify(protectedPaths(settings.binDir))}\n`);
}

/**
 * The marks that let a run's pull requests through the gates. A ticket run on a machine with `tickets.drafts: false` may open its pull request ready, and mark
 * its own ready, in a round that answers feedback too (A11-358): A11-254's worker opened toolchain#60 in one, and the hook made it a draft. No planning run,
 * and no machine that keeps drafts, may. `pr:open` refuses a create until the reviewer ran on the local diff at the current commit, on a machine that turns
 * that review on (A11-440); only a worker's first start is briefed to run it (step 5b of `briefText`), so a feedback round is not held to it. The record of
 * the pull requests the run opened is the run's own, what the entry holds, which a round carries, and not an earlier run's (A11-358). The pre-PR review
 * skill is the gate's for a worker's pushes and a review run's, which push fixes; a planning run pushes nothing.
 * @param ctx The pool context.
 * @param entry The run's queue entry.
 * @param dir The run's folder.
 */
function writeGateFiles(ctx: PoolContext, entry: Entry, dir: string): void {
  const { settings } = ctx;
  if (!settings.drafts && opensPullRequests(ctx, entry)) writeFileSync(join(dir, READY_FILE), "\n");
  else rmSync(join(dir, READY_FILE), { force: true });
  if (settings.localReview === true && entry.review === undefined && opensPullRequests(ctx, entry)) writeFileSync(join(dir, LOCAL_REVIEW_FILE), "\n");
  else rmSync(join(dir, LOCAL_REVIEW_FILE), { force: true });
  if (entry.opened === undefined || entry.opened.length === 0) rmSync(join(dir, OPENED_FILE), { force: true });
  else writeFileSync(join(dir, OPENED_FILE), entry.opened.map((pull) => `${JSON.stringify(pull)}\n`).join(""));
  if (settings.prReview !== null && !isPlanning(ctx, entry)) writeFileSync(join(dir, PR_REVIEW_FILE), `${JSON.stringify(settings.prReview)}\n`);
  else rmSync(join(dir, PR_REVIEW_FILE), { force: true });
}

/**
 * A batch's run folder, its brief and its files, for the tickets in `members`, the first of which is in the batch. Each ticket's files are
 * downloaded into its own {@link ticketDir}, as a run of its own would have them. Throws, with the reason, when any of it cannot be made.
 * @param ctx The pool context.
 */
export async function prepareBatch(ctx: PoolContext, members: readonly Entry[]): Promise<{ folder: string; dir: string }> {
  const { settings } = ctx;
  const [lead] = members;
  const { dir, folder } = runPlace(ctx, lead);
  if (settings.planner === null) throw new Error("this machine names no planner");
  clearRunDir(ctx, folder, dir);
  const tickets = await batchTickets(ctx, members);
  await writeBatchBrief({ ctx, members, tickets, dir, planner: settings.planner });
  await writeRunFiles(ctx, lead, { folder, dir });
  recordPluginCopies(ctx, members.map((member) => member.ticket.key), folder);
  return { folder, dir };
}

async function batchTickets(ctx: PoolContext, members: readonly Entry[]): Promise<BatchTicket[]> {
  const tickets: BatchTicket[] = [];
  for (const member of members) {
    tickets.push(await batchTicketOf(ctx, member));
  }
  return tickets;
}

async function batchTicketOf(ctx: PoolContext, member: Entry): Promise<BatchTicket> {
  const { settings, source } = ctx;
  const ticket = await current(ctx, member.ticket);
  const own = ticketDir(settings, ticket.key);
  mkdirSync(own, { recursive: true });
  const attachments = await source.download(ticket, own);
  const parent = await parentOf(ctx, ticket, own);
  const read = ticketReadOf(ticket, ctx.now());
  const comments = await readTicketComments(source, ticket.key);
  return { ticket, attachments, parent, read, comments, blockers: member.blockers, findings: findingsOf(member), closed: closedWorkOf(own) };
}

async function writeBatchBrief({ ctx, members, tickets, dir, planner }: Readonly<{ ctx: PoolContext; members: readonly Entry[]; tickets: BatchTicket[]; dir: string; planner: NonNullable<PoolContext["settings"]["planner"]> }>): Promise<void> {
  const { settings, store } = ctx;
  const planDir = emptyPlanDir(dir);
  const claims = heldClaims(store.get().entries, members);
  writeFileSync(join(dir, BRIEF_FILE), batchPlanBriefText({ tickets, runDir: dir, planDir, clones: settings.clones, uncloned: await unclonedNames(ctx), run: planner.run,
    notes: notesFile(settings.brief, "tickets.brief"), connectors: settings.connectors, claims, lessons: lessonsFor(ctx, members.map(repoOf)) }));
  writeClaimsGiven(dir, claims);
  writeFindingsGiven(dir, tickets.map(({ ticket, findings = [] }) => ({ key: ticket.key, planDir: join(planDir, ticket.key), urls: findings.map(({ url }) => url) })));
  for (const { ticket, read, findings } of tickets) {
    update(ctx, (queue) => recordFindingsGiven(recordBriefed(queue, [ticket.key], read!), ticket.key, (findings ?? []).map(({ url }) => url)));
  }
}

/**
 * The files a run the board starts for itself (a publish or a new-ticket run) is given beside its brief: its refusals, this machine's connectors, the
 * host's protected programs, and its settings file in the folder its agent starts in, which gives the worker the `readDirs`, `model` and `writer` it is passed. The caller writes its own mark first.
 * @param ctx The pool context.
 * @param place The run's place.
 * @param deny The deny rules.
 * @param deny.deny The deny rules the worker is given.
 * @param deny.readDirs The directories the worker may read.
 * @param deny.model The model the run starts with.
 * @param deny.writer The tracker writer, when the run may write to it.
 */
export function writeBoardRunFiles(ctx: PoolContext, place: RunPlace, { deny, readDirs, model, writer = null }: Readonly<{
  deny: readonly DenyRule[]; readDirs: readonly string[]; model: string; writer?: Pick<TrackerWriting, "createTool"> | null;
}>): void {
  const { hook, settings } = ctx;
  writeFileSync(join(place.dir, DENY_FILE), `${JSON.stringify(deny)}\n`);
  writeFileSync(join(place.dir, CONNECTORS_FILE), `${JSON.stringify(settings.connectors)}\n`);
  writeFileSync(join(place.dir, PROTECTED_FILE), `${JSON.stringify(protectedPaths(settings.binDir))}\n`);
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
  Object.fromEntries(Object.entries(queue.repoHolds ?? {}).flatMap(([repo, hold]) => (hold.kind === "access" ? [[repo, heldName(repo, hold)]] : [])));
