/**
 * Split out of `src/ticket-mode/pool-settle.ts` so every part stays within 500 lines (max-lines burndown, module 39 declarations).,Moved: Moving, PlanChecks, Refused, ResultWriteFailure, Taking, attachMoved, attachParked, attachTaken, checksFor, claimsFor, completeInTracker, decisionsRefusal, doneRefusal, endUndecided, endsWhenUnsent, entryOf, fixableByPlanner, handBackOfEdit, handedBackForWrite, movedOn, planClaimsRungs, planDirOf, planFiles, planMovesRungs, planTextRungs, plannedTickets, recordReplacedRound, recordedOf, refuseOnce, resettle, restoreStranded, resultWriteFailed, retriedFor, sentBackRefusal, settlePlannerOf, settleWrongRepo, stillParked, unfinishedStepOf, writeMoves. The reasoning each declaration carries moved with it.
 */
// @ts-check

import {
  clearMove, type Entry, replace, type Outcome, type Queue,
} from "./queue/queue-entries-and-outcomes.ts";
import { type PlannedAgainst, recordStampedPlan } from "./queue/queue-ticket-text.ts";
import { join } from "node:path";
import {
  forgetRun, isPlanning, log, messageOf, runMembers, runPlace, sameRun, update, updateEach,
} from "./pool-state.ts";
import { FINDINGS_RETRIED_FILE, PLAN_DIR } from "./worker-files.ts";
import { isTransient, MS_PER_SECOND } from "./attach-retry.ts";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { findingsMiss, findingsRefusal, retriedUrls } from "./blocker-findings-check.ts";
import { accountRefusal, closedWorkOf, type KeptClosedWork } from "./closed-work-account.ts";
import {
  CLAIMS_GIVEN_FILE, CLAIMS_RETRIED_FILE, folderClaimMisses, folderClaimRefusal,
  folderClaimRetriedRefusal, type HeldClaim, parseClaimsGiven, planClaimPaths,
} from "./path-claims.ts";
import { descriptionHash, ticketReadOf, type TicketRead } from "./ticket-read.ts";
import { type Move, plannedMoves, withMoves } from "./after-merge-move.ts";
import { afterMergeChecksRefusal } from "./after-merge/plan-section.ts";
import {
  type FormatRefusal, formatRefusalOf, ofAfterMerge, sendBacksLeft,
} from "./pool-plan-send-back.ts";
import { dateOf } from "./pool-answer.ts";
import { recordAnswer } from "./queue/queue-answer.ts";
import { blockersOfPlan, writePlanBlockers } from "./pool-plan-blockers.ts";
import { recordPlanBlockers } from "./queue/queue-plan-blockers.ts";
import { noteWorking, planDone } from "./queue/queue-transitions.ts";
import { PLAN_FILE_BYTES } from "./pool-outcome.ts";
import { escalationReason } from "./escalation.ts";
import { type RefusedOutcome, sendBackBeforeParking } from "./pool-outcome-send-back.ts";
import {
  isRetryableWrite, WRITE_GIVE_UP_MS, WRITE_RETRY_NOTE, writeWait,
} from "./result-write-retry.ts";
import { logEvent, shortReason, type TrackerWriteStep } from "./queue/run-log.ts";
import { type Ticket } from "./source.ts";
import { ticketDir } from "./ticket-paths.ts";
import { missingBehaviour } from "./open-decisions.ts";
import { statesConflict, ticketDecisionsDefect } from "./plan-ticket-decisions.ts";
import { closeWorkspaceLater } from "./pool-close.ts";
import { freshAgentOnce } from "./pool-fresh-agent.ts";
import { HANDED_BACK } from "./board-view/view-types-and-filters.ts";
import { type RoundEnd } from "./outcomes/round-end.ts";
import { isParked } from "./board-view/pull-status-and-notes.ts";
import { repeatingStepOf, stepNamed } from "./board-view/plan-steps.ts";
import { cloneOrNull, movable, wrongRepoTarget } from "./pool-org-repos.ts";
import { type PoolContext } from "./pool-context.ts";
import { attemptAsync } from "../lib/attempt.ts";
import {
  appendOutcomes, completeOrComment, end, finishRun, recordedRound, replanRefused,
  reportedUnread, restoreAndLog, roundEndsAt, settleFailed, stampPlan, whileHolding,
} from "./pool-settle-m1.ts";

/**
 * A run ended `wrong-repo` (A11-355). When it names a repository of the organisation, the board clones it if this machine has no clone, moves the run there and queues it again, with no person asked; any other `wrong-repo` ends as it
 * always did, handed to a person, in the same pass. Whatever goes wrong while the repository is cloned, the worker's own outcome is what the run ends on: it is never lost to a failure here. The run is held in `attaching` meanwhile, so a
 * tick that sees the same outcome file does not decide twice.
 */
export function settleWrongRepo(ctx: PoolContext, entry: Entry, outcome: Extract<Outcome, { kind: "wrong-repo" }>): void {
  // A clone under way holds the run: a tick that sees the same outcome file meanwhile asks nothing of the code host again.
  if (ctx.attaching.has(runPlace(ctx, entry).name)) return;
  // A run the board may not move ends in this pass, as any other outcome does; the code host is asked, without holding the loop, only for one it may (A11-282).
  if (!movable(ctx, entry)) return end(ctx, entry, outcome);
  void whileHolding(ctx, entry, async () => {
    const target = await wrongRepoTarget(ctx, entry, outcome.where);
    // Stopped, or stopped and started again, while the code host listed or the clone ran: the person's last word stands, and a newer run is not touched.
    if (!sameRun(ctx, entry)) return;
    if (target === null) return end(ctx, entry, outcome);
    const repo = await cloneOrNull(ctx, target);
    if (!sameRun(ctx, entry)) return;
    if (repo === null) end(ctx, entry, outcome);
    else finishRun(ctx, entry, { outcome, movedTo: repo });
  }).catch(settleFailed(entry));
}

/**
 * A planner's round ended `reviewed`: `decide` reads its decision and attaches an amended plan first; the round then ends as any review round does, and `record` writes the decision on the run. A decision that cannot be taken (none written, or an amended plan
 * the board refuses or cannot attach) starts the same planner's round once more with a fresh agent (A11-490), and the second time ends the round for a person with `what` and the reason.
 */
export async function settlePlannerOf<Decided>(ctx: PoolContext, entry: Entry, { what, decide, record }: Readonly<{
  what: string; decide: () => Promise<Readonly<{ decided: Decided } | { refused: string }>>; record: (key: string, decided: Decided) => void;
}>): Promise<void> {
  return whileHolding(ctx, entry, async () => {
    const settled = await decide();
    if (!sameRun(ctx, entry)) return;
    if ("refused" in settled) return endUndecided(ctx, entry, { what, refused: settled.refused });
    end(ctx, entry, { kind: "reviewed", prs: entry.review ?? [] });
    record(entry.ticket.key, settled.decided);
  });
}

/**
 * The planner's round `entry` (`what` names it) left no decision the board can take, for the reason `refused`: the same round starts once more with a fresh agent, told why (A11-490), and the second time it ends for a
 * person with `what` and the reason. `ctx` is the pool's.
 */
function endUndecided(ctx: PoolContext, entry: Entry, { what, refused }: Readonly<{ what: string; refused: string }>): void {
  if (!freshAgentOnce(ctx, entry, { site: "planner-no-decision", why: `${what} left no usable decision (${refused})` })) end(ctx, entry, { kind: "needs-human", reason: `${what}: ${refused}` });
}

/**
 * The ticket completed through the tracker's own `complete`, its record of its move cleared so nothing puts it back, and the run ended on the worker's `done`. The tracker's note, when it will not complete the ticket, hands the run to a
 * person under the access item. A run stopped meanwhile is left as it is. Whether the run ended `done` here.
 */
export async function completeInTracker(ctx: PoolContext, entry: Entry, outcome: Extract<Outcome, { kind: "done" }>): Promise<boolean> {
  const key = entry.ticket.key;
  const note = await completeOrComment(ctx, entry, outcome);
  // Stopped, or stopped and started again, while the tracker was asked: the person's last word stands, and a newer run is not touched.
  if (!sameRun(ctx, entry)) return false;
  if (note !== null) {
    end(ctx, entry, handedBackForWrite(`${key} was not completed (${note.trim()}): ${outcome.reason}`, "access"));
    return false;
  }
  update(ctx, (queue) => clearMove(queue, key));
  end(ctx, entry, outcome);
  return true;
}

/**
 * A write of a run's result to the tracker that failed: the error it threw, how the run's end words it (`reasonFor` puts the error's message in the sentence a person reads), and the outcome that hands the run to a person
 * when the write cannot succeed (`handBack` takes that sentence, and the list's item the failure is of).
 */
type ResultWriteFailure = Readonly<{ err: unknown; reasonFor: (error: string) => string; handBack: typeof handedBackForWrite }>;

/**
 * A write of the result of the run `entry` (the completion of its ticket, the recording of its proposed edit) threw `err`. The run's outcome is the worker's and is not rewritten for a tracker that is down: a failure on the network, a 5xx or a 429
 * ({@link isRetryableWrite}) is logged as an event of its own, the card says {@link WRITE_RETRY_NOTE}, the run stays running, and the board tries again on later ticks, after a wait that grows ({@link writeWait}). Only a request the tracker refuses
 * (anything else it answers or throws), or a write that kept failing for {@link WRITE_GIVE_UP_MS}, ends the run for a person, with the tracker's words: a refusal under the access item, and the give-up off the list, since a
 * network that stays down is no question of access. A run stopped meanwhile is left as it is.
 */
export function resultWriteFailed(ctx: PoolContext, entry: Entry, { err, reasonFor, handBack }: ResultWriteFailure): void {
  if (!sameRun(ctx, entry)) return;
  const { now, writeRetries } = ctx;
  const { name } = runPlace(ctx, entry);
  const at = now();
  const failures = (writeRetries.get(name)?.failures ?? 0) + 1;
  const firstAt = writeRetries.get(name)?.firstAt ?? at;
  const logged = (step: TrackerWriteStep) => update(ctx, (queue) => logEvent(queue, entry.ticket.key, at, { kind: "tracker-write", step, failures, error: shortReason(messageOf(err)) ?? "no message" }));
  if (!isRetryableWrite(err)) {
    logged("refused");
    return end(ctx, entry, handBack(reasonFor(messageOf(err)), "access"));
  }
  if (at - firstAt >= WRITE_GIVE_UP_MS) {
    logged("gave-up");
    return end(ctx, entry, handBack(reasonFor(`${messageOf(err)}; it has failed since ${new Date(firstAt).toISOString()}, more than an hour`), undefined));
  }
  logged("retrying");
  writeRetries.set(name, { failures, firstAt, nextAt: at + writeWait(failures) });
  updateEach(ctx, runMembers(ctx, entry), (queue, member) => noteWorking(queue, member, WRITE_RETRY_NOTE, at, at));
  log(`${entry.ticket.key}'s result could not be recorded in the tracker (${messageOf(err)}): trying again in ${writeWait(failures) / MS_PER_SECOND} seconds, failure ${failures}`);
}

/**
 * The outcome that hands a run whose proposed edit could not be recorded to a person: a worker's own stop keeps the item it named (its reason already starts with that item's label), and any other outcome is the tracker's, as {@link handedBackForWrite} words it. PURE.
 */
export function handBackOfEdit(outcome: Extract<Outcome, { kind: "checked" | "done" | "needs-human" }>): typeof handedBackForWrite {
  if (outcome.kind !== "needs-human") return handedBackForWrite;
  return (reason) => ({ kind: "needs-human", reason, ...(outcome.escalation === undefined ? {} : { escalation: outcome.escalation }) });
}

/**
 * The outcome that hands a run to a person because the tracker cannot take its result, with the tracker's own words in `reason`: under the escalation list's `item` when the tracker refused the write (a permission, a secret),
 * and off the list when `item` is undefined, a write that only kept failing on the network (HEY-136). PURE.
 */
export const handedBackForWrite = (reason: string, item: "access" | undefined): Outcome => ({ kind: "needs-human", reason: escalationReason(item, reason), ...(item === undefined ? {} : { escalation: item }) });

/** Why the board does not complete a ticket on its worker's `done`, or null when it may (A11-91): not a planning run, not a review round of a plan step with steps after it (A11-173), and no open sub-issues. A review round's `done` is judged by its pull requests ({@link settleReviewDone}). */
export function doneRefusal(ctx: PoolContext, entry: Entry): string | null {
  if (isPlanning(ctx, entry)) return `the worker wrote done in a planning run, which completes no ticket`;
  const unfinished = entry.review === undefined ? null : unfinishedStepOf(entry.partial ?? "");
  if (unfinished !== null) return `the worker wrote done in a review round of ${unfinished}`;
  const children = entry.ticket.children ?? [];
  return children.length === 0 ? null : `${entry.ticket.key} has open sub-issues (${children.join(", ")}), which complete it, not its own done`;
}

/** The plan step the `partial` declaration leaves work after, worded for a refusal, or null when it leaves none: a numbered step before the last, or a repeating one, which no pass ends (HEY-140). PURE. */
function unfinishedStepOf(partial: string): string | null {
  const repeating = repeatingStepOf(partial);
  if (repeating !== null) return `repeating step ${repeating.step}, which no pass ends`;
  const named = stepNamed(partial);
  return named === null || named.step >= named.of ? null : `step ${named.step} of ${named.of}, which leaves the steps after it to do`;
}

/**
 * An outcome the board cannot end `entry`'s run on, the board's words in `refused`, read by the pool in `ctx`: sent back to its live worker once, and on the run's second refused outcome (or a send-back that cannot
 * be made) the run ends `needs-human` with the refusal's words, as it always did (A11-489). The `refused` mark of a kind `parseOutcome` refused is not recorded.
 */
export function refuseOnce(ctx: PoolContext, entry: Entry, refused: RefusedOutcome): void {
  void sendBackBeforeParking(ctx, entry, { ...refused, park: (current) => end(ctx, current, { kind: "needs-human", reason: refused.refusal }) }).catch(settleFailed(entry));
}

/**
 * What a plan is checked against besides its files being plain markdown: the pull requests its brief listed and the addresses the stop hook's one automatic retry named for them (A11-207), and the paths other
 * tickets held when the brief was written and whether the retry for a folder claim was made (A11-212), and the description the planner read, which the plan is held to follow the Decisions of (A11-250).
 */
type PlanChecks = Readonly<{ given?: readonly string[]; retried?: readonly string[]; claims?: readonly HeldClaim[]; claimsProblem?: string; claimsRetried?: boolean; description?: string; screen?: Pick<Ticket, "description" | "labels">; closed?: readonly KeptClosedWork[] }>;

/**
 * A refused plan: the board's words, and `planner` when its planner can fix it, with the plan's moves when the refusal is of its `## After-merge checks` section (A11-288). `contradicts` marks a plan that states a conflict
 * with a person's decision, which ends naming that item of the escalation list (A11-492).
 */
export type Refused = Readonly<{ refusal: string; planner?: Readonly<{ moves?: readonly Move[] }>; contradicts?: true }>;

/** What a plan moves to After merge: ticket `key`, the moves its plan names, and the text the planner read (`briefed`), when the run recorded one. */
type Moving = Readonly<{ key: string; moves: readonly Move[]; briefed: TicketRead | undefined }>;

/** What {@link attachTaken} asks of its caller: whether the run is still the one whose plan is attached, and the record of the round that ends with it. */
type Taking = Readonly<{ current: () => boolean; ends: () => Map<string, RoundEnd> }>;

/**
 * Whether a send-back herdr could not prompt ends the run: an After-merge checks refusal waits for the next pass to prompt again (A11-288); any other refusal ended the run before it went back to the planner, and
 * still does when it cannot, so a pane that is gone never leaves the run retrying for ever (A11-484). PURE.
 */
export const endsWhenUnsent = (back: readonly FormatRefusal[]): boolean => !ofAfterMerge(back);

/** Check the parked card `entry`'s plan again on `release`, recorded first, so the card is checked once per release whatever the check finds. */
export async function resettle(ctx: PoolContext, entry: Entry, release: string): Promise<void> {
  const key = entry.ticket.key;
  update(ctx, (queue) => replace(queue, key, (each) => ({ ...each, resettledOn: release })));
  await whileHolding(ctx, entry, async () => {
    const found = planFiles(planDirOf(ctx, key), checksFor(runPlace(ctx, entry).dir, key, entry.findingsGiven, entry.briefedAgainst, entry.ticket, closedWorkOf(ticketDir(ctx.settings, key))));
    if (!("refusal" in found)) return attachParked(ctx, entry, found);
    if (sentBackRefusal(entry, found) === null || !sendBacksLeft(ctx, entry)) return log(`${key}'s parked plan is still refused on ${release} (${found.refusal}), so its card stays as it is`);
    replanRefused(ctx, entry, found.refusal, release);
  });
}

/** A refusal of ticket `entry`'s plan as the send-back carries it, or null when its planner cannot fix it. PURE. */
export const sentBackRefusal = (entry: Entry, { refusal, planner }: Refused): FormatRefusal | null => (planner === undefined ? null : formatRefusalOf(entry, refusal, planner.moves));

/** What the plan of the ticket `key`, written by the run whose files are in `runDir`, is checked against; `given` are the pull requests its entry was briefed with. */
export const checksFor = (runDir: string, key: string, given: readonly string[] | undefined, read: TicketRead | undefined, ticket: Ticket, closed: readonly KeptClosedWork[]): PlanChecks =>
  ({ closed, ...(given === undefined ? {} : { given }), retried: retriedFor(runDir, key), ...claimsFor(runDir), claimsRetried: existsSync(join(runDir, CLAIMS_RETRIED_FILE)), ...(read === undefined ? {} : { description: read.description }),
    screen: { description: read?.description ?? ticket.description, labels: ticket.labels } });

/**
 * The paths other tickets held when the run's brief was written (A11-212), from the list beside its outcome file in `runDir`. None when the file is missing: a run briefed before it, or one that was not a planning
 * run, is not checked. A file that is there but cannot be read, or is not a list, is a problem the plan is refused for, since the board wrote it and the folder claims cannot be checked without it.
 */
function claimsFor(runDir: string): Pick<PlanChecks, "claims" | "claimsProblem"> {
  const path = join(runDir, CLAIMS_GIVEN_FILE);
  if (!existsSync(path)) return {};
  try {
    const claims = parseClaimsGiven(readFileSync(path, "utf8"));
    return claims === null ? { claimsProblem: `the list of paths other tickets held (${path}) is not a list, so the plan's folder claims cannot be checked` } : { claims };
  } catch (err) {
    return { claimsProblem: `the list of paths other tickets held (${path}) cannot be read (${messageOf(err)}), so the plan's folder claims cannot be checked` };
  }
}

/**
 * The addresses the stop hook's one automatic retry named for the ticket `key` (A11-207), from the mark it left beside the run's outcome file in `runDir`. None when it made no retry, or the mark cannot be read:
 * the refusal is then the plain one.
 */
function retriedFor(runDir: string, key: string): readonly string[] {
  const path = join(runDir, FINDINGS_RETRIED_FILE);
  try {
    return existsSync(path) ? retriedUrls(readFileSync(path, "utf8"))[key] ?? [] : [];
  } catch {
    return [];
  }
}

/**
 * The files a planning run left in `planDir` to attach, and the Before-merge lines the plan moves to After merge (A11-275), or why they cannot be. Only plain markdown files are taken: a planning run is
 * unattended, so a link in its folder could point the board at a secret it would then upload. A plan that claims a folder another queued or running ticket writes into is refused, naming the narrower paths (A11-212),
 * and so is a move the board cannot write: a line the ticket does not hold under `### Before merge`, a reason that is not one of the three, or a missing or over-long `who`. So is a plan that leaves an After-merge line
 * naming nobody out of its `## After-merge checks` section, or names a runner there the board cannot record (A11-277). A refusal the planner can fix carries `planner`: it is sent back to the planner (A11-288, A11-484),
 * not ended on, and the After-merge checks one carries the plan's moves too. A plan folder the board cannot read, a claims file it cannot read and a plan that says it conflicts with a person's decision are not the planner's.
 */
export function planFiles(planDir: string, { given = [], retried = [], claims = [], claimsProblem, claimsRetried = false, description, screen, closed = [] }: PlanChecks = {}): { files: string[]; moves: Move[] } | Refused {
  const names = existsSync(planDir) ? readdirSync(planDir).sort() : [];
  if (names.length === 0) return { refusal: `the planning run wrote no plan in ${planDir}` };
  const odd = names.find((name) => {
    const info = lstatSync(join(planDir, name));
    return !info.isFile() || !name.endsWith(".md") || info.size > PLAN_FILE_BYTES;
  });
  if (odd !== undefined) return { refusal: `the plan folder ${planDir} holds ${odd}, which is not a markdown file of 1 MB or less, so nothing was attached` };
  const texts = names.map((name) => readFileSync(join(planDir, name), "utf8"));
  const textRung = planTextRungs(texts, { screen, given, retried, closed });
  if (textRung !== null) return textRung;
  const movesRung = planMovesRungs(texts, { description, screen });
  if ("refusal" in movesRung) return movesRung;
  const claimsRung = planClaimsRungs(texts, { claims, claimsProblem, claimsRetried });
  if (claimsRung !== null) return claimsRung;
  return { files: names.map((name) => join(planDir, name)), moves: movesRung.moves };
}

function planTextRungs(texts: readonly string[], { screen, given, retried, closed }: { screen: PlanChecks["screen"]; given: readonly string[]; retried: readonly string[]; closed: readonly KeptClosedWork[]; }): Refused | null {
  // A screen's behaviour is settled by the planner, in the plan, when the ticket's own Grill did not (A11-257): a plan that does not say so is not attached.
  const behaviour = screen === undefined ? null : missingBehaviour(texts, screen);
  if (behaviour !== null) return fixableByPlanner(behaviour);
  const miss = findingsMiss(texts, given);
  if (miss !== null) return fixableByPlanner(findingsRefusal(miss, given, retried));
  // The work a closed pull request of this ticket held is carried over or dropped, item by item, in the plan (A11-249).
  const account = accountRefusal(texts, closed);
  if (account !== null) return fixableByPlanner(account);
  return null;
}

function planMovesRungs(texts: readonly string[], { description, screen }: { description: string | undefined; screen: PlanChecks["screen"]; }): Refused | { moves: Move[] } {
  // A decision a person made overrides the plan: a plan that says it conflicts with one, or that does not say whether it follows them, is not attached (A11-250).
  const defect = description === undefined ? null : ticketDecisionsDefect(texts, description);
  // A plan that says it conflicts with a person's decision is the person's; one that leaves out the section is the planner's to add.
  if (defect !== null) return statesConflict(defect) ? { refusal: decisionsRefusal(defect), contradicts: true } : fixableByPlanner(decisionsRefusal(defect));
  // With no text of the ticket to check them against (a batch member no longer on the board), no line is moved: the reviewer's rule still keeps such a line from blocking.
  const planned = description ?? screen?.description;
  const moved = planned === undefined ? { moves: [] } : plannedMoves(texts, planned);
  if ("refusal" in moved) return fixableByPlanner(moved.refusal);
  // Each After-merge line that names nobody to run it is given a runner by the plan, and every runner the plan names is one the board can send a check to (A11-277).
  const checks = planned === undefined ? null : afterMergeChecksRefusal(texts, planned, moved.moves);
  if (checks !== null) return { refusal: checks, planner: { moves: moved.moves } };
  return { moves: moved.moves };
}

/** The refusal of a plan that does not follow the ticket's Decisions, `defect` saying how. PURE. */
const decisionsRefusal = (defect: string): string => `the plan does not follow the ticket's Decisions: ${defect}`;

function planClaimsRungs(texts: readonly string[], { claims, claimsProblem, claimsRetried }: { claims: readonly HeldClaim[]; claimsProblem: string | undefined; claimsRetried: boolean; }): Refused | null {
  // A claims file that is there and cannot be read is no list of nothing: the plan is not attached unchecked.
  if (claimsProblem !== undefined) return { refusal: claimsProblem };
  const folders = folderClaimMisses(texts.flatMap(planClaimPaths), claims);
  if (folders.length > 0) return fixableByPlanner(claimsRetried ? folderClaimRetriedRefusal(folders) : folderClaimRefusal(folders));
  return null;
}

/** A refusal the planner can fix, which goes back to it (A11-484). PURE. */
const fixableByPlanner = (refusal: string): Refused => ({ refusal, planner: {} });

/** The plan folder of ticket `key`. */
export const planDirOf = (ctx: PoolContext, key: string): string => join(ticketDir(ctx.settings, key), PLAN_DIR);

/** Attach the parked card `entry`'s plan, which the board takes now. A tracker that fails the attach leaves the card as it is until the next release: it is never asked again on every pass. */
async function attachParked(ctx: PoolContext, entry: Entry, found: Readonly<{ files: string[]; moves: Move[] }>): Promise<void> {
  const key = entry.ticket.key;
  if (ctx.source.attachPlan === undefined) return log(`${key}'s parked plan passes the board's checks, but this tracker takes no plans: its card stays as it is`);
  const attached = await attemptAsync(async () => {
    await attachTaken(ctx, entry, found, { current: () => stillParked(ctx, entry), ends: () => new Map() });
    log(`${key}'s parked plan passes this release's checks: it is attached and the ticket queued to be worked`);
  });
  if (!attached.ok) log(`${key}'s parked plan could not be attached (${messageOf(attached.error)}), so its card stays as it is until the next release`);
}

/**
 * Attach the plan `found` the board takes for the single-ticket planning run `entry`, close its workspace, and queue the ticket again to be worked: the Before-merge lines it moves are written into the ticket first, and the
 * tickets its work waits on are the tracker's blockers before the ticket is queued again, so no run of it starts before they are there to be read (A11-272). Nothing more is done once `current` says the run is no longer
 * the one whose plan this is. A plan that moves nothing awaits nothing before its attach, so the slot it frees is filled in this same pass.
 */
export async function attachTaken(ctx: PoolContext, entry: Entry, found: Readonly<{ files: string[]; moves: Move[] }>, { current, ends: endsOf }: Taking): Promise<void> {
  const { settings, source } = ctx;
  const key = entry.ticket.key;
  if (!current()) return;
  const moving = { key, moves: found.moves, briefed: entry.briefedAgainst };
  const stamped = found.moves.length === 0 ? moving.briefed : await writeMoves(ctx, moving);
  const stamp = stampPlan(ctx, found.files, stamped);
  const note = await source.attachPlan!(key, found.files, settings.planner?.state ?? null);
  if (note !== null) log(note);
  if (!current()) return;
  const named = blockersOfPlan(found.files, key);
  const blockers = named.length === 0 ? named : await writePlanBlockers(ctx, key, named);
  if (!current()) return;
  const ends = endsOf();
  if (entry.workspace) closeWorkspaceLater(ctx, entry.workspace);
  forgetRun(ctx, runPlace(ctx, entry).name);
  update(ctx, (queue) => recordPlanBlockers(planDone(reportedUnread(recordedOf(moving, stamped, stamp)?.(queue) ?? queue, ends, key, ctx.now()), key, { now: ctx.now() }), key, blockers));
  appendOutcomes(ctx, ends);
  // The ticket is queued again after the pass that saw the outcome decided, so a pass is asked for: the run starts at once, not at the next interval (A11-364).
  ctx.wake.run();
}

/** Whether the card `entry` is still the one parked: nobody retried, dismissed or answered it meanwhile. */
const stillParked = (ctx: PoolContext, entry: Entry): boolean => {
  const now = entryOf(ctx, entry.ticket.key);
  return now?.phase === "finished" && now.finishedAt === entry.finishedAt;
};

/**
 * Write the lines the plan moves into its ticket ({@link writeMoves}), stamp the plan with the text the ticket then holds, and attach `files` to the ticket, on a tracker that takes plans. Returns what the queue records of it: the
 * stamp, and the run's copy of the ticket moved on to the board's rewrite, or null when there is neither. Throws what the tracker throws, for the caller to retry or hand back.
 */
export async function attachMoved(ctx: PoolContext, files: readonly string[], moving: Moving): Promise<((queue: Queue) => Queue) | null> {
  const { settings, source } = ctx;
  const stamped = await writeMoves(ctx, moving);
  const stamp = stampPlan(ctx, files, stamped);
  const note = await source.attachPlan!(moving.key, files, settings.planner?.state ?? null);
  if (note !== null) log(note);
  return recordedOf(moving, stamped, stamp);
}

/** What the queue records of an attached plan: its stamp, and the run's copy of the ticket moved on to the board's rewrite (`stamped`), or null when there is neither. PURE. */
function recordedOf(moving: Moving, stamped: TicketRead | undefined, stamp: PlannedAgainst | null): ((queue: Queue) => Queue) | null {
  if (stamp === null && stamped === moving.briefed) return null;
  return (queue) => {
    const moved = movedOn(queue, moving, stamped);
    return stamp === null ? moved : recordStampedPlan(moved, moving.key, stamp);
  };
}

/**
 * The run's copy of ticket `key` moved on to `stamped`, the text its plan was stamped with, when that is the board's own rewrite and not the text the run was briefed with (`briefed`). What the run was briefed
 * against stays the planner's read: a batch's attach tried again checks each plan against the text its planner read, and the board's own Decisions entry must not make it ask for a `## Ticket decisions` section. PURE.
 */
const movedOn = (queue: Queue, { key, briefed }: Pick<Moving, "key" | "briefed">, stamped: TicketRead | undefined): Queue =>
  (stamped === undefined || stamped === briefed ? queue : recordAnswer(queue, key, stamped));

/**
 * Write the Before-merge lines a plan moves to After merge into ticket `key` (A11-275), read fresh, before the plan is stamped and attached, so a worker is never briefed with a line no branch can meet. Returns the read the plan
 * is stamped with: the rewritten text when the ticket held what the planner read (`briefed`), so the plan is not read as stale for the board's own write (A11-167), and else `briefed` as it was, so a person's edit meanwhile
 * still marks it stale. The Decisions entry is dated by the planner's read, so a retried attach rewrites the ticket to the same text and writes nothing twice. A tracker that cannot edit a ticket's text, a ticket it no longer has
 * and a write it refuses leave the ticket as it is, logged, and the plan is attached all the same: the reviewer's rule still keeps such a line from blocking. A network or server failure is thrown on, for the attach to be tried again.
 */
async function writeMoves(ctx: PoolContext, { key, moves, briefed }: Moving): Promise<TicketRead | undefined> {
  const { now, source } = ctx;
  if (moves.length === 0) return briefed;
  const unwritten = (why: string): TicketRead | undefined => {
    log(`${key}: ${why}, so the lines its plan moves to After merge stay under Before merge in the ticket`);
    return briefed;
  };
  if (source.updateTicketText === undefined) return unwritten("this tracker cannot edit a ticket's text");
  const date = dateOf(briefed?.readAt ?? now());
  let fresh: Ticket | null;
  let rewritten: string;
  try {
    fresh = await source.read(key);
    if (fresh === null) return unwritten(`the tracker has no ticket ${key}`);
    rewritten = withMoves(fresh.description, moves, date);
    if (rewritten !== fresh.description) await source.updateTicketText(key, { description: rewritten });
  } catch (err) {
    if (isTransient(err)) throw err;
    return unwritten(`the tracker refused to read or write the ticket (${messageOf(err)})`);
  }
  const planned = briefed === undefined ? null : withMoves(briefed.description, moves, date);
  return planned !== null && descriptionHash(planned) === descriptionHash(rewritten) ? ticketReadOf({ description: rewritten, updatedAt: fresh.updatedAt }, now()) : briefed;
}

/**
 * The tickets the batch's run has a folder for under `planDir` that are on the board: those it was planned with, including the ones planned and gone from the batch since.
 * A folder that is no ticket of the board's is nothing the order may name.
 */
export const plannedTickets = (ctx: PoolContext, planDir: string): string[] => (existsSync(planDir)
  ? readdirSync(planDir, { withFileTypes: true }).filter((item) => item.isDirectory() && entryOf(ctx, item.name) !== undefined).map((item) => item.name) : []);

/** The entry of the ticket `key`, as the queue has it now: the planning run's own, which holds the text it was briefed with. */
export const entryOf = (ctx: PoolContext, key: string): Entry | undefined => ctx.store.get().entries.find((e) => e.ticket.key === key);

/**
 * Record the round of the running `entry`, whose agent the board is replacing with a fresh one (A11-490), as any round's end is recorded: its turns go in the outcome log, and the run carries the round, so the fresh
 * agent's round counts only its own turns. `ctx` is the pool's. Called before the run is queued again, while herdr's session of its workspace is still known.
 */
export function recordReplacedRound(ctx: PoolContext, entry: Entry): void {
  const key = entry.ticket.key;
  const ends = roundEndsAt(ctx, entry, [entry], () => "replaced");
  update(ctx, (queue) => replace(reportedUnread(queue, ends, key, ctx.now()), key, (each) => ({ ...each, ...recordedRound(ends, key) })));
  appendOutcomes(ctx, ends);
}

/**
 * Put back the tickets of finished runs that ended without a pull request and still hold the record of a move: a restore the tracker refused, or a
 * run a restart crashed. A handed-back run keeps its ticket In Progress while a person may still answer its agent, so it is left alone here, and
 * Dismiss or a later retry settles it.
 */
export async function restoreStranded(ctx: PoolContext): Promise<void> {
  const { store } = ctx;
  const stranded = store.get().entries.filter((e) => e.phase === "finished" && e.movedFrom !== undefined && !isParked(e) && !HANDED_BACK.has(e.outcome?.kind ?? "") && e.outcome?.kind !== "done");
  for (const { ticket } of stranded) await restoreAndLog(ctx, ticket.key);
}
