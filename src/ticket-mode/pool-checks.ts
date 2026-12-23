// @ts-check
import { withoutKeys } from "../lib/without-keys.ts";
import { updateRefusal } from "./merge-holds/person.ts";
import { CI_CLASS, errorLinesOfLog, LOG_TIMESTAMP, rateLimitOrLostRunner, READS_OUTSIDE, withoutColour } from "../ci-log-lines.ts";
import { rerunOn5xx } from "../ci-rerun-on-5xx.ts";
import { isRollUpCheck } from "../newest-check-run.ts";
import type { FailingCheck, PullFeedback, UpdateBranchResult } from "../plugins/contracts/code-host.ts";
import type { Flake } from "./flakes.ts";
import { callsUnrelated, saysUnrelated } from "./failure-words.ts";
import { decisionsOf } from "./ticket-decisions.ts";
import { SETTLED, type Entry } from "./queue/queue-entries-and-outcomes.ts";
import { type CheckHead } from "./board-view/view-types-and-filters.ts";
import { NO_FOREIGN_REDS, type ForeignReds, type ForeignRedsRead } from "./pool-foreign-checks.ts";
import { log, messageOf } from "./pool-state.ts";
import { ownerOfRed } from "./ticket-references.ts";
import { conflictLine } from "./worker-files.ts";
import { type PoolContext } from "./pool-context.ts";
import { MAX_LINES } from "./dependency-updates/ticket-request.ts";
import type { FixOwner, FixReads } from "./main-red/fix-owners.ts";
import { repositoryOfPull } from "./main-red/fix-request.ts";
import { answerOverrun, type WatchedPull } from "./overrun/answer-overrun.ts";
import { carryOverrun, overrunAt, withoutAnotherRerun, withoutHold } from "./overrun/overrun-step.ts";
import { NO_RERUN_ADVICE } from "./overrun/overrun-words.ts";
import { checkNames, checkStep, shortHead, takenRerun, type CheckStep, type ReadCheck } from "./pr-state-machine.ts";

/** The most error lines a round's brief quotes from the logs of all the checks that failed at a head, and the most characters of each: a brief names the failure, it is not the log. */
export const QUOTED_LINES = 40;
const LINE_CHARS = 160;

/** How many of a log's last error lines are read for the cause of a failure: it is at the log's end, and an early line that mentions a rate limit or a refused connection is the code's own output. */
const CAUSE_WINDOW = 5;

/** A failing check with what its job's log says of it, as `pr-state-machine.ts` defines it: exported here too, where the log is read. */
export type { ReadCheck };

/** What a pass over a run's red checks found: the feedback a round answers, or null, and the heads the checks were answered at. */
export type CheckAnswer = Readonly<{
  /** The failing checks and their log lines for the round that answers them, or null when no check needs a worker. */
  feedback: string | null;
  /** Everything the board has answered, for the pull requests still open, with this pass's answers added: the whole record, as the entry should hold it. */
  heads: Readonly<Record<string, CheckHead>>;
  /** The same without the answers that are a round: what is recorded when no round is queued, so a rerun already made is not made again. */
  withoutRound: Readonly<Record<string, CheckHead>>;
  /** Whether every round this pass starts answers only checks that count toward no cap (A11-343): the ticket's Decisions call them unrelated, or a rerun already found them red again. False when no round starts. */
  uncounted: boolean;
}>;

/**
 * A job log without the colour codes and the runner's timestamps. PURE.
 * @param log the job's log, as the runner printed it
 */
const plainLog = (log: string): string => withoutColour(log).split("\n").map((line) => line.replace(LOG_TIMESTAMP, "")).join("\n");

/** How many of a log's last lines are read for a registry error: npm prints its `code`, a few explanatory lines and the path of its debug log, in that order, at the end. */
const REGISTRY_WINDOW = 10;

/** An install that fails on the registry's side, by the lines npm and pnpm print: a version the registry does not list (yet), or a server error. */
const REGISTRY_ERROR = /^(?:npm error\s+(?:code\s+)?(?:ETARGET|notarget|E5\d\d|5\d\d\s)|\s*ERR_PNPM_(?:NO_MATCHING_VERSION|FETCH_5\d\d))/i;

/**
 * Why a failing job's log shows the package registry and not the code failing, or null: the install asked for a version the registry does not list (`ETARGET`, a version published minutes ago that
 * the runner's mirror has not seen yet) or the registry answered with a server error. Read from the log's last lines ({@link REGISTRY_WINDOW}), as {@link infrastructureCause} reads the end of a log, and not
 * from its error lines, which leave out pnpm's. PURE.
 * @param log the job's log, as the runner printed it
 */
export function registryCause(log: string): string | null {
  const tail = plainLog(log).split("\n").map((line) => line.trim()).filter((line) => line !== "").slice(-REGISTRY_WINDOW);
  return tail.some((line) => REGISTRY_ERROR.test(line)) ? "the package registry did not serve a version the install asked for" : null;
}

/**
 * The line that names the checks a round is not about because they fail where the run's files are not (A11-179). PURE.
 * @param url the pull request's address
 * @param names the checks that fail where the run's files are not
 */
const foreignLine = (url: string, names: readonly string[]): string =>
  `${names.join(", ")} also failed on the head commit of ${url}, but ${names.length === 1 ? "fails" : "fail"} on the default branch or on pull requests that touch none of your files: that is not a fault in your change, so leave ${names.length === 1 ? "it" : "them"}.`;

/**
 * The line that names a check that failed for an infrastructure reason in a round that is not about it. PURE.
 * @param url the pull request's address
 * @param check the check that failed, with its infrastructure cause
 */
const infrastructureLine = (url: string, check: ReadCheck): string =>
  `${check.name} also failed on the head commit of ${url} for an infrastructure reason (${check.infrastructure}): that is not a fault in your change, so leave it; the next push runs it again.`;

/** A held check as the watch reads it: the ticket a `Blocked-by:` line or its refusal names as its owner, or null, and, when the log was read, its last error lines (A11-428), else null. */
type HeldRead = Readonly<{ owner: string | null; lines: readonly string[] | null }>;

/**
 * The card's note for checks held as red on main, with the ticket that owns each when one is named, or the board's fix ticket for it (A11-428). PURE.
 * @param names the checks held as red on main
 * @param owners the ticket that owns each check, or null when none is named
 * @param fixes the board's fix ticket for each check that has one
 */
const heldNote = (names: readonly string[], owners: Readonly<Record<string, string | null>>, fixes: Readonly<Record<string, FixOwner>> = {}): string =>
  names.map((name) => `${name} is red on main / not this run's${ownerWords(owners[name] ?? null, fixes[name])}`).join("; ");

/**
 * What the card says of a held check's owner: the ticket named, else the board's fix ticket (A11-428), or that one is being filed, else nothing. PURE.
 * @param named the ticket the check's log or pull request names, or null
 * @param fix the board's fix for the check, when it has one
 */
function ownerWords(named: string | null, fix: FixOwner | undefined): string {
  if (named !== null) return `; owned by ${named}`;
  if (fix === undefined) return "";
  return "ticket" in fix ? `; owned by ${fix.ticket}` : "; a fix ticket is being filed";
}

/**
 * The line that tells a worker what to do with a failure that is not its change's, so the board can rerun it (A11-300). PURE.
 * @param url the pull request's address
 */
const unrelatedAdvice = (url: string): string =>
  `If a check above failed for a reason that is not your change (it fails without your change too), push nothing for it, and reply on ${url} saying the failure is unrelated to your change and why: the board then reruns the failed jobs once.`;

/** An open pull request and what the board read of it. */
type OpenPull = Readonly<{ url: string; read: PullFeedback }>;

/** What the board does about one pull request's red checks: the lines a round answers, and the record for its head, or null. */
type PullAnswer = { lines: string[]; answer: CheckHead | null };

const UNANSWERED: PullAnswer = { lines: [], answer: null };

/** What the board said on the card of a pull request it brought up to date with main (A11-215). */
const UPDATED_NOTE = "main is green again: updated from main";

/**
 * Whether the known record is the hold (`not-ours`) at the pull request's head, with checks recorded as waited on main. PURE.
 * @param known the record the board holds for the pull request, if any
 * @param head the pull request's head commit now
 */
const isHeldOnMain = (known: CheckHead | undefined, head: string): known is CheckHead & { waitingOnMain: readonly string[] } =>
  known?.step === "not-ours" && known.head === head && (known.waitingOnMain ?? []).length > 0;

/**
 * Whether the known record is the hold (`not-ours`) at the pull request's head, naming a fix of the board's (A11-428). PURE.
 * @param known the record the board holds for the pull request, if any
 * @param head the pull request's head commit now
 */
const isHeldOnFix = (known: CheckHead | undefined, head: string): known is CheckHead & { fixes: Readonly<Record<string, string>> } =>
  known?.step === "not-ours" && known.head === head && known.fixes !== undefined;

/**
 * Whether a held pull request waits before the board updates it: it conflicts (its conflict round is the answer), or its run holds a workspace. PURE.
 * @param entry the run of the pull request
 * @param read what the board read of the pull request
 */
const waitsToUpdate = (entry: Entry, read: PullFeedback): boolean => read.conflicting || entry.workspace !== undefined;

/**
 * What {@link updateOnFix} did: the answer for the pull request; or, for the hold made next, the merged fixes it found the pull request already has (`applied`), or why the board cannot update it (`why`), which its card says.
 */
type FixUpdate = { lines: string[]; answer: CheckHead } | Readonly<{ applied?: readonly string[]; why?: string }>;

/**
 * A hold with why the board cannot update it from main after its fix merged (A11-428) added to its card's note, when there is a why. PURE.
 * @param answer the record the card's note is added to
 * @param why why the board cannot update the pull request, or undefined when it can
 */
const withWhy = (answer: CheckHead, why: string | undefined): CheckHead => (why === undefined ? answer : { ...answer, note: `${answer.note}; ${why}` });

/**
 * The checks a rerun found red again, carried onto the record of the next answer for the pull request (A11-343), so a later head's round still knows them.
 * @param answer the record of the answer for the pull request, or null when there is none
 * @param known the record the board held for the pull request before this pass
 */
const withRedAgain = (answer: CheckHead | null, known: CheckHead | undefined): CheckHead | null =>
  (answer === null || known?.redAgain === undefined || answer.redAgain !== undefined ? answer : { ...answer, redAgain: known.redAgain });

/**
 * Whether the record of a pull request's checks is kept as it is: there is one, it is not one of checks red elsewhere (made again from each watch's reads, A11-179) unless it says that the head has had its one rerun (HEY-278), and the head has not moved. The record of an update
 * from main (A11-215) is also kept once the head has moved, while the new head's checks have not all concluded, so the card goes on saying why they run. PURE.
 * @param known the record the board holds for the pull request, if any
 * @param read what the board read of the pull request
 */
const isKept = (known: CheckHead | undefined, read: PullFeedback): known is CheckHead =>
  known !== undefined && (known.step !== "not-ours" || (read.head !== null && known.rerun !== undefined)) && (read.head === null || known.head === read.head || (known.step === "updated" && (read.pendingRequired ?? []).length > 0));

/**
 * Answer the red checks of a finished run's open pull requests (A11-154): each pull request whose head has checks failing that the board has not answered at that head. The pull
 * requests that are no longer open, and the heads a pull request has moved off, are dropped from the record. The effects are the rerun of a check that is red at a head, the flakes written when a rerun passes, the reads of the replies of a round that ended with its checks red, and the reads of the
 * logs of the checks that failed; the record is returned, for the caller to write with the round it queues. `foreign` says which checks fail where the run's files are not (A11-179).
 * @param ctx the pool's context: the code host, the clock and the log
 * @param entry the run whose pull requests are answered
 * @param open the open pull requests, with what the board read of each
 * @param foreign the checks that fail where the run's files are not
 */
export async function answerChecks(ctx: PoolContext, entry: Entry, open: readonly Readonly<{ url: string; read: PullFeedback }>[], foreign: ForeignReds = NO_FOREIGN_REDS): Promise<CheckAnswer> {
  const lines: string[] = [];
  let heads: Record<string, CheckHead> = {};
  let withoutRound: Record<string, CheckHead> = {};
  const rounds: CheckHead[] = [];
  for (const pull of open) {
    const known = entry.checkHeads?.[pull.url];
    const stays = isKept(known, pull.read) ? { [pull.url]: keptRecord(known, pull.read) } : {};
    const { lines: found, answer: answered } = await answerPull({ ctx, entry, ...pull }, known, foreign);
    const answer = withRedAgain(answered, known);
    lines.push(...found);
    if (answer?.step === "round") rounds.push(answer);
    heads = { ...heads, ...stays, ...(answer === null ? {} : { [pull.url]: answer }) };
    withoutRound = { ...withoutRound, ...stays, ...(answer === null || answer.step === "round" ? {} : { [pull.url]: answer }) };
  }
  return { feedback: lines.length === 0 ? null : lines.join("\n"), heads, withoutRound, uncounted: rounds.length > 0 && rounds.every(({ uncounted }) => uncounted === true) };
}

/**
 * A record the board keeps for a head it has answered. A name for a person, and a hold ({@link withoutHold}), is dropped once nothing fails on that head any more: it was fixed, and the head stays answered. What says that the head has had its one rerun is kept (HEY-278). PURE.
 * @param known the record the board holds for the pull request
 * @param read what the board read of the pull request
 */
function keptRecord(known: CheckHead, read: PullFeedback): CheckHead {
  if (read.failing.length > 0) return known;
  if (known.step === "not-ours") return withoutHold(known);
  return known.step === "named" ? { head: known.head, step: known.step, ...(known.rerun?.overrun === undefined ? {} : { rerun: known.rerun }) } : known;
}

/**
 * What the board does about the checks of the open pull request `watched` at its head, whose record is `known`: first the ones that run too long, which are stopped and rerun once (HEY-278, {@link answerOverrun}), else the red ones ({@link answerReds}), `foreign` saying which of them fail where the run's files are not.
 * @param watched the open pull request, with the run it belongs to
 * @param known the record the board holds for the pull request at its head, if any
 * @param foreign the checks that fail where the run's files are not
 */
async function answerPull(watched: WatchedPull, known: CheckHead | undefined, foreign: ForeignReds): Promise<PullAnswer> {
  const overrun = await answerOverrun(watched, known);
  if ("answer" in overrun) return overrun;
  const { ctx, entry, url, read } = watched;
  const { lines, answer } = await answerReds(ctx, entry, { url, read }, overrun.known, foreign);
  return { lines, answer: carryOverrun(answer, known, ctx.now()) };
}

/**
 * What the board does about the red checks of one open pull request at its head, once for each head (A11-154), as {@link checkStep} decides from the record it holds and what it reads: `heads` for the pull request with the answer added,
 * and the lines a round answers, if any. A pass on the rerun of the code's checks is recorded as a flake. A round that ended with the head where it was and the checks still red is answered by a rerun when the worker's reply says the
 * failure is not its change's ({@link answerUnrelatedReply}). Otherwise the logs are read: checks the code failed are rerun once (A11-300) and briefed only if red again; checks that failed for an infrastructure reason are rerun once and
 * named for a person if red again. A check that is red where the run's files are not (`foreign`, A11-179) starts no round and is not rerun, and it is looked at again on every watch, which is why it is the one record that does not end the
 * answer for its head. A pull request held as red on main whose checks main now passes is brought up to date with main instead ({@link updateHeld}), and so is one whose fix ticket, which the board filed, merged ({@link updateOnFix}, A11-428).
 * The fixes an update found the branch already has are taken, so the hold made next does not name them and its red is read afresh.
 * @param ctx the pool's context: the code host, the clock and the log
 * @param entry the run of the pull request
 * @param pull the open pull request, with what the board read of it
 * @param known the record the board holds for the pull request at its head, if any
 * @param foreign the checks that fail where the run's files are not
 */
async function answerReds(ctx: PoolContext, entry: Entry, pull: OpenPull, known: CheckHead | undefined, foreign: ForeignReds): Promise<PullAnswer> {
  const { url, read } = pull;
  let step = checkStep(known, { on: "watch", read, now: ctx.now() });
  if (step.do === "record-pass") {
    if (wroteFlakes(ctx, entry, url, step)) return { lines: [], answer: step.record };
    step = step.otherwise;
  }
  if (step.do === "read-replies") return answerUnrelatedReply(ctx, entry, pull, known, foreign);
  if (step.do !== "read-logs") return UNANSWERED;
  const reds = await foreign(entry, url);
  const fixed = await updateOnFix(ctx, entry, pull, known, reds);
  if (fixed !== null && "answer" in fixed) return fixed;
  const heldRecord = fixed?.applied === undefined ? known : { ...known!, applied: fixed.applied };
  const mended = await updateHeld(ctx, entry, pull, known, reds);
  if (mended !== null) return mended;
  const answered = checksToAnswer(read);
  const outside = answered.filter(({ name }) => reds.names.has(name));
  const checks: ReadCheck[] = [];
  for (const check of answered.filter(({ name }) => !reds.names.has(name))) checks.push(await readCheck(ctx, check));
  const own = checks.filter((check) => check.infrastructure === null);
  const infrastructure = checks.filter((check) => check.infrastructure !== null);
  const next = withoutAnotherRerun(checkStep(known, { on: "logs", head: read.head!, reds: { own, infrastructure, outside: outside.length }, now: ctx.now() }), known, read.head!);
  if (next.do === "hold") return { lines: [], answer: withWhy(await notOursAnswer(ctx, entry, pull, outside, heldRecord, reds), fixed?.why) };
  return finish(ctx, entry, { url, outside }, await perform(ctx, entry, known, next), known);
}

/**
 * One failing check, with its job's log read. A check with no Actions job, or whose log cannot be read, is `readable: false` and is the code's to answer. `causeOf` says why a log shows the infrastructure
 * and not the code ({@link infrastructureCause} unless the caller knows more).
 * @param ctx the pool's context: the code host, the clock and the log
 * @param check the failing check, as the pull request's checks read it
 * @param causeOf says why a log shows the infrastructure, or null
 */
export async function readCheck(ctx: PoolContext, check: FailingCheck, causeOf: (log: string) => string | null = infrastructureCause): Promise<ReadCheck> {
  const unread = { name: check.name, lines: [], refusals: [], infrastructure: null, readable: false, detailsUrl: check.detailsUrl } as const;
  if (check.detailsUrl === null) return unread;
  try {
    const text = await ctx.codeHost.readCheckLog(check.detailsUrl);
    if (text === null) return unread;
    return { ...unread, lines: errorLinesOfLog(text).slice(-QUOTED_LINES).map((line) => line.slice(0, LINE_CHARS)), refusals: refusalLinesOfLog(text), infrastructure: causeOf(text), readable: true };
  } catch (err) {
    log(`the log of ${check.name} on ${check.detailsUrl} could not be read: ${messageOf(err)}`);
    return unread;
  }
}

/**
 * The lines of a job log that say the check refused (A11-179), without the colour codes and the runner's timestamps, the last {@link QUOTED_LINES}. PURE.
 * @param log the job's log, as the runner printed it
 */
function refusalLinesOfLog(log: string): string[] {
  return withoutColour(log).split("\n").map((line) => line.replace(LOG_TIMESTAMP, "").trim()).filter((line) => /refus/i.test(line)).slice(-QUOTED_LINES);
}

/**
 * Why a failing check's log shows the infrastructure and not the code failing, or null: a lost runner or a rate limit, a GitHub server error, or a network error. The log is read
 * without the colour codes and the runner's timestamps, which the failing-assertion rule of the rate-limit read anchors its lines without. PURE.
 * The cause is read from the log's end, since a build whose log mentions a rate limit or a refused connection earlier is failing on the code.
 * @param log the job's log, as the runner printed it
 */
export function infrastructureCause(log: string): string | null {
  const plain = plainLog(log);
  const tail = errorLinesOfLog(plain).slice(-CAUSE_WINDOW);
  if (rateLimitOrLostRunner(tail.join("\n"), CI_CLASS)) return "a runner was lost or a rate limit was hit";
  if (rerunOn5xx({ log: plain, conclusion: "failure", rerunsOnThisHead: false }).action === "rerun") return "GitHub answered with a server error";
  if (tail.some((line) => READS_OUTSIDE.test(line))) return "a network error";
  return null;
}

/**
 * The record for a head whose red checks are all ones the run cannot mend (A11-179): they fail on the default branch, or on pull requests that touch none of the run's files. No round is started and
 * nothing is rerun. The card is told so, with the ticket that owns each check when one is named. Made again on every watch, and said in the log when it changes. It records which of the checks are red on
 * the default branch (`waitingOnMain`, A11-215), and keeps those an earlier record at this head recorded, so a watch that cannot read main does not forget what the pull request waits on. When the board files
 * fixes (A11-428), the checks no ticket owns are recorded with their error lines (`unowned`), which the dependency sweep asks the writer to fix, and the card names the board's fix ticket for each (`fixes`).
 * A roll-up that failed is red for the same reason as the jobs behind it, so it takes their ticket.
 * @param ctx the pool's context: the code host, the clock and the log
 * @param entry the run of the pull request
 * @param pull the pull request, with what the board read of it
 * @param outside the failing checks that fail where the run's files are not
 * @param known the record the board holds for the pull request at its head, if any
 * @param reds what the board read of the checks red where the run's files are not
 */
async function notOursAnswer(ctx: PoolContext, entry: Entry, pull: Readonly<{ url: string; read: PullFeedback }>, outside: readonly FailingCheck[], known: CheckHead | undefined, reds: ForeignRedsRead): Promise<CheckHead> {
  const { url, read } = pull;
  const sameHead = known?.head === read.head && known.step === "not-ours";
  const reads = ctx.fixes?.();
  const { owners, unowned } = await heldOwnersOf({ ctx, key: entry.ticket.key, body: read.body ?? "", outside, previous: sameHead ? known : undefined, reads });
  const owner = Object.values(owners).find((name) => name !== null) ?? null;
  for (const name of read.failing.filter((failing) => isRollUpCheck(failing) && !Object.hasOwn(owners, failing))) owners[name] = owner;
  const answer = notOursHead({ url, read, outside, known, reds, owners, unowned, reads, sameHead });
  const before = known === undefined ? undefined : withoutKeys(known, "rerun");
  if (JSON.stringify(before) !== JSON.stringify(answer)) log(`${entry.ticket.key}: ${answer.note}`);
  return answer;
}

/** What the held checks read: the owner of each outside check, and the error lines of those no ticket owns, when the board files fixes. */
type HeldOwners = Readonly<{ owners: Record<string, string | null>; unowned: Record<string, readonly string[]>; }>;

/** What the held owners read runs over: the pool, the ticket's key, the pull request's body, the outside checks, the record at this head that answers a check again, and the board's fix tickets. */
type HeldOwnersPr = Readonly<{ ctx: PoolContext; key: string; body: string; outside: readonly FailingCheck[]; previous: CheckHead | undefined; reads: FixReads | undefined; }>;

/**
 * The owner of each check outside the run's files, read at this head -- the record at `previous` answers a check again when the head is the same one -- and the error
 * lines of those no ticket owns, when the board files fixes (A11-428).
 * @param pr the pool, the ticket's key, the pull request's body, the outside checks, the record at this head, and the board's fix tickets
 */
async function heldOwnersOf(pr: HeldOwnersPr): Promise<HeldOwners> {
  const { ctx, key, body, outside, previous, reads } = pr;
  const owners: Record<string, string | null> = {};
  const unowned: Record<string, readonly string[]> = {};
  for (const check of outside) {
    const held = await heldCheckOf(ctx, key, body, check, previous);
    owners[check.name] = held.owner;
    if (reads !== undefined && held.owner === null) unowned[check.name] = held.lines ?? [];
  }
  return { owners, unowned };
}

/** What the not-ours record runs over: the pull request, the outside checks, the record at this head, the readings of red on main, what the held checks read, and the board's fix tickets. */
type NotOursHeadPr = Readonly<{ url: string; read: PullFeedback; outside: readonly FailingCheck[]; known: CheckHead | undefined; reds: ForeignRedsRead; owners: Record<string, string | null>; unowned: Record<string, readonly string[]>; reads: FixReads | undefined; sameHead: boolean; }>;

/**
 * The record for a head whose red checks are all ones the run cannot mend: the owners the held checks read, the fixes the board filed for the checks no ticket owns,
 * the checks red on the default branch that an earlier record at this head did not forget, and the note the card reads. PURE.
 * @param pr the pull request, the outside checks, the record at this head, the readings of red on main, what the held checks read, and the board's fix tickets
 */
function notOursHead(pr: NotOursHeadPr): CheckHead {
  const { url, read, outside, known, reds, owners, unowned, reads, sameHead } = pr;
  const applied = known?.applied ?? [];
  const fixes = fixOwnersOf(reads, url, Object.keys(unowned), applied);
  const filed = Object.fromEntries(Object.entries(fixes).flatMap(([name, fix]) => ("ticket" in fix ? [[name, fix.ticket]] : [])));
  const note = heldNote(outside.map(({ name }) => name), owners, fixes);
  const waiting = [...new Set([...(sameHead ? known?.waitingOnMain ?? [] : []), ...Object.keys(owners).filter((name) => reds.onMain.has(name))])].filter((name) => Object.hasOwn(owners, name));
  return {
    head: read.head!, step: "not-ours", note, notOurs: owners, ...(waiting.length === 0 ? {} : { waitingOnMain: waiting }),
    ...(Object.keys(unowned).length === 0 ? {} : { unowned }), ...(Object.keys(filed).length === 0 ? {} : { fixes: filed }), ...(applied.length === 0 ? {} : { applied }),
  };
}

/**
 * The board's fixes for the held checks no ticket owns (A11-428), by check, from one read of its fix tickets, `applied` being the fixes the pull request has taken. None when the board files none, or the pull request's repository is not one of github.com's. PURE.
 * A fix that merged and that the pull request has not taken yet still owns its check, since the pull request is brought up to date with main for it.
 * @param reads the board's read of its fix tickets, or undefined when it files none
 * @param url the pull request's address
 * @param unowned the held checks that no ticket owns
 * @param applied the fix tickets the pull request has taken
 */
function fixOwnersOf(reads: FixReads | undefined, url: string, unowned: readonly string[], applied: readonly string[]): Record<string, FixOwner> {
  const repository = repositoryOfPull(url);
  if (reads === undefined || repository === null) return {};
  return Object.fromEntries(unowned.flatMap((name) => {
    const merged = reads.lastMerged(repository, name);
    const fix = reads.ownerOf(repository, name) ?? (merged !== null && !applied.includes(merged) ? { ticket: merged } : null);
    return fix === null ? [] : [[name, fix]];
  }));
}

/**
 * The ticket that owns a red check the run cannot mend: the one the pull request's `Blocked-by:` line names, else the one the check's own refusal text names (A11-179): a failing test's title names tickets too, and is no owner. A check that was named at this head
 * already has its answer in `previous`, so its log is not read again on every watch, unless the board files fixes (`fixes`) and the record holds no error lines for a check no ticket owns (one made before A11-428).
 * An owner named at this head is the answer, and so is no owner once its error lines are recorded or the board files no fixes. An owner recorded before is read again only when the board has since settled it (A11-429): then the check has no owner, and its log is read for the fix ticket.
 * @param ctx the pool's context: the code host, the clock, the log and the board's fix tickets
 * @param key the ticket key of the run
 * @param body the pull request's body
 * @param check the failing check
 * @param previous the record at this head, if any
 */
async function heldCheckOf(ctx: PoolContext, key: string, body: string, check: FailingCheck, previous: CheckHead | undefined): Promise<HeldRead> {
  const viaBody = ownerOfRed(key, body, []);
  if (viaBody !== null) return { owner: viaBody, lines: null };
  const owners = previous?.notOurs ?? {};
  const known = previous?.unowned?.[check.name] ?? null;
  const answeredBefore = Object.hasOwn(owners, check.name) && (owners[check.name] !== null || known !== null || ctx.fixes === undefined);
  const before = owners[check.name] ?? null;
  const stillOwned = liveOwner(ctx, before) === before;
  if (answeredBefore && stillOwned) return { owner: before, lines: known };
  const read = await readCheck(ctx, check);
  return { owner: liveOwner(ctx, ownerOfRed(key, "", read.refusals)), lines: read.lines.slice(-MAX_LINES) };
}

/**
 * An owner the error lines name, kept only while the board does not hold that ticket as settled (completed, canceled or a duplicate). A failing test's title names the ticket it was written for (`… (A11-211)`), and that
 * ticket was done long ago: held under it, the check got no fix ticket (A11-428 files one only for a check with no owner), and the hold was never let go, because a done ticket never merges again (A11-429). A ticket the
 * board does not hold is kept as named: the board cannot say it is done. A context built without the queue knows of no ticket as settled.
 * @param ctx the pool's context, which holds the queue
 * @param named the ticket the error lines name, or null
 */
function liveOwner(ctx: PoolContext, named: string | null): string | null {
  if (named === null) return null;
  const held = (ctx.store as PoolContext["store"] | undefined)?.get().entries.find((entry) => entry.ticket.key === named);
  return held !== undefined && SETTLED.has(held.trackerState ?? "") ? null : named;
}

/**
 * The failing checks a round is about: the ones the board answers (`failing`), except that a roll-up `gate` among them reports other jobs' results and names no cause, so the jobs
 * behind it are named in its place, with the logs that do. PURE.
 * @param read what the board read of the pull request
 */
function checksToAnswer(read: PullFeedback): readonly FailingCheck[] {
  const counted = read.failures.filter(({ name }) => read.failing.includes(name));
  const behind = counted.some(({ name }) => isRollUpCheck(name)) ? read.failures.filter(({ name }) => !isRollUpCheck(name)) : counted;
  return behind.length > 0 ? behind : counted;
}

/**
 * The answer a step comes to: a rerun or a name for a person is logged and recorded; a round briefs the code's own red checks with their log lines, names the infrastructure failures and the checks red elsewhere (`outside`) it is not about,
 * and is uncounted when every check it answers is (A11-343); any other step leaves the head unanswered.
 * @param ctx the pool's context: the log
 * @param entry the run of the pull request
 * @param target the pull request's address, and the checks that fail where the run's files are not
 * @param target.url the pull request's address
 * @param target.outside the checks that fail where the run's files are not
 * @param step the step the board takes for the pull request
 * @param previous the record the board held for the pull request at its head, if any
 */
function finish(ctx: PoolContext, entry: Entry, { url, outside }: Readonly<{ url: string; outside: readonly FailingCheck[] }>, step: CheckStep, previous?: CheckHead): PullAnswer {
  if (step.do === "rerun" || step.do === "name") {
    log(`${entry.ticket.key}: ${step.record.note}`);
    return { lines: [], answer: step.record };
  }
  if (step.do !== "round") return UNANSWERED;
  const { own, infrastructure, record } = step;
  const others = outside.length > 0 ? [foreignLine(url, outside.map(({ name }) => name))] : [];
  const uncounted = own.every(({ name }) => isUncounted(entry, name, previous));
  return { lines: [...ownLines(url, own), ...infrastructure.map((check) => infrastructureLine(url, check)), overrunAt(previous, record.head) === undefined ? unrelatedAdvice(url) : NO_RERUN_ADVICE, ...others], answer: { ...record, ...(uncounted ? { uncounted: true as const } : {}) } };
}

/**
 * Whether a round that answers the red check `name` counts toward no cap (A11-343): the ticket's Decisions call it unrelated to the change (a line of them names it and says so), or the board reran it for a worker's "not mine" and it was red again, which the
 * record of this pull request keeps (`redAgain`) from head to head. The round is still asked: a worker may meet the check after all. It is the cap that does not count it, so the board's rounds are not used up on a failure that is no one's to fix here. PURE.
 * @param entry the run whose ticket's Decisions are read
 * @param name the red check the round answers
 * @param record the record the board holds for the pull request, if any
 */
function isUncounted(entry: Entry, name: string, record: CheckHead | undefined): boolean {
  if (record?.redAgain?.includes(name) === true) return true;
  const decisions = decisionsOf(entry.ticket.description);
  return decisions !== null && decisions.split("\n").some((line) => callsUnrelated(line, name));
}

/**
 * The lines of the feedback that name one check the code failed, with the error lines of its log: at most {@link QUOTED_LINES} for all of them. PURE.
 * @param url the pull request's address
 * @param checks the checks the code failed, with their logs read
 */
function ownLines(url: string, checks: readonly ReadCheck[]): string[] {
  const share = Math.max(1, Math.floor(QUOTED_LINES / checks.length));
  return checks.flatMap((check) => {
    const quoted = check.lines.slice(-share);
    if (!check.readable) return [`${check.name} failed on the head commit of ${url}; its log could not be read.`];
    if (quoted.length === 0) return [`${check.name} failed on the head commit of ${url}; its log names no error.`];
    return [`${check.name} failed on the head commit of ${url}:`, ...quoted.map((line) => `  ${line}`)];
  });
}

/**
 * Makes the rerun a step names, and returns the step as the host took it ({@link takenRerun}), or what {@link checkStep} makes of the host's refusal. Any other step is returned as it is.
 * @param ctx the pool's context: the code host, the clock and the log
 * @param entry the run of the pull request
 * @param known the record the board holds for the pull request at its head, if any
 * @param step the step the board takes for the pull request
 */
async function perform(ctx: PoolContext, entry: Entry, known: CheckHead | undefined, step: CheckStep): Promise<CheckStep> {
  if (step.do !== "rerun") return step;
  const refused = await rerun(ctx, step.checks);
  if (refused === null) return takenRerun(step, ctx.now());
  const { head } = step.record;
  if (step.for === "code") log(`${entry.ticket.key}: ${checkNames(step.own)} failed on ${shortHead(head)} and could not be rerun (${refused}): a worker is asked`);
  return checkStep(known, { on: "refused", head, rerun: step, why: refused });
}

/**
 * Rerun the failed jobs of the runs behind `checks`. Returns why the code host refused, or null once they are rerun.
 * @param ctx the pool's context: the code host
 * @param checks the checks whose runs are rerun
 */
function rerun(ctx: PoolContext, checks: readonly ReadCheck[]): Promise<string | null> {
  return ctx.codeHost.rerunFailedChecks(checks.flatMap(({ detailsUrl }) => (detailsUrl === null ? [] : [detailsUrl])));
}

/**
 * THE RERUN AFTER A "NOT MINE" (A11-300). A round for the code's red checks ended with the head where it was, and the worker's reply on the pull request says the failure is not its change's: the red checks that are not red elsewhere
 * are read, and {@link checkStep} reruns them once, rather than leaving the pull request red and unreviewed. A head on which a check ran too long has had its one rerun, whatever the reply says (HEY-278).
 * @param ctx the pool's context: the code host, the clock and the log
 * @param entry the run of the pull request
 * @param pull the open pull request, with what the board read of it
 * @param known the record the board holds for the pull request at its head, if any
 * @param foreign the checks that fail where the run's files are not
 */
async function answerUnrelatedReply(ctx: PoolContext, entry: Entry, pull: OpenPull, known: CheckHead | undefined, foreign: ForeignReds): Promise<PullAnswer> {
  const { url, read } = pull;
  if (overrunAt(known, read.head) !== undefined) return UNANSWERED;
  if (!(await repliesSayUnrelated(ctx, entry, pull))) return UNANSWERED;
  const reds = await foreign(entry, url);
  const checks: ReadCheck[] = [];
  for (const check of checksToAnswer(read).filter(({ name }) => !reds.names.has(name))) checks.push(await readCheck(ctx, check));
  const step = checkStep(known, { on: "unrelated-reply", head: read.head!, checks, now: ctx.now() });
  return finish(ctx, entry, { url, outside: [] }, await perform(ctx, entry, known, step));
}

/**
 * Whether the worker's replies at the end of a round say the failure is not its change's (A11-300). A round's replies are read once: afresh, since a reply the worker posted just before it ended must not be missed for good (A11-365).
 * The replies that count are the board's own login's and, on a host that declares one, the workers' App's ({@link replyingAccounts}).
 * False when no reply says so, they could not be read, they were read already, or the round's start is unknown, without which there is no telling which replies are the round's.
 * @param ctx the pool's context: the code host, the board's own login and the replies read
 * @param entry the run of the pull request
 * @param pull the open pull request, with what the board read of it
 * @param pull.url the pull request's address
 * @param pull.read what the board read of the pull request
 */
async function repliesSayUnrelated(ctx: PoolContext, entry: Entry, { url, read }: OpenPull): Promise<boolean> {
  const self = ctx.ownLogin.value;
  const asked = `${url}@${read.head}`;
  if (self === null || entry.startedAt === undefined) return false;
  if (ctx.repliesRead.has(asked) || typeof ctx.codeHost.readReplies !== "function") return false;
  ctx.codeHost.refreshPull?.(url);
  const replies = await ctx.codeHost.readReplies(url, { since: entry.startedAt, authors: await replyingAccounts(self) });
  if (replies === null) return false;
  ctx.repliesRead.add(asked);
  return replies.some(({ text }) => saysUnrelated(text));
}

/**
 * The accounts a worker may reply as: the board's own (`self`), and the workers' App where the host's roles are separate Apps (HEY-256). `review-trust.ts` is imported only here, not at the top: on a host with no readable
 * declaration, or one with no `primary`, it throws as it loads, which would stop such a board from starting. A host like that declares no role Apps, so the board's own login is the whole answer.
 * @param self the board's own login
 */
async function replyingAccounts(self: string): Promise<string[]> {
  const trust = await import("../review/review-trust.ts").catch(() => null);
  const workers = trust?.workersAppLogin() ?? null;
  return workers === null ? [self] : [self, workers];
}

/**
 * Writes the flakes of a rerun that came out green (A11-300). False when the flake log cannot be written: the record is not marked passed, and the next watch writes it again (an unreadable log is mended by hand, never written over).
 * @param ctx the pool's context, which holds the flake log and the clock
 * @param entry the run of the pull request
 * @param url the pull request's address
 * @param step the record-pass step whose flakes are written
 */
function wroteFlakes(ctx: PoolContext, entry: Entry, url: string, step: Extract<CheckStep, { do: "record-pass" }>): boolean {
  const at = ctx.now();
  try {
    ctx.flakes.record(step.flakes.map((candidate): Flake => ({ ...candidate, head: step.record.head, pull: url, at })));
  } catch (err) {
    log(`${entry.ticket.key}: the flakes of ${url} could not be recorded: ${messageOf(err)}`);
    return false;
  }
  log(`${entry.ticket.key}: ${step.record.note}`);
  return true;
}

/**
 * THE RULE OF A11-428: a pull request held as red on main on a check the board filed a fix ticket for is brought up to date with main once that ticket's pull request merges, whether or not main runs the check, so its checks run
 * again with the fix in them. It applies when the known record is the hold (`not-ours`) at the pull request's head and names a fix (`fixes`) the board's read says merged, and it has not taken that fix yet (`applied`). The updated
 * record says why the checks run again, and carries the fixes taken. An update that finds nothing to take answers the fixes as taken: the branch has them, and its red is read afresh. A pull request that conflicts, whose run
 * holds a workspace, whose default branch was not read, or whose update the host refused, is answered as any hold is, still naming the fix, and asked again next watch. One the board cannot update (no update on the host, a
 * stacked base) is too, and its card says why, for a person. Null when the rule does not apply.
 * @param ctx the pool's context: the code host, the clock and the board's fix tickets
 * @param entry the run of the pull request
 * @param pull the pull request's address, with what the board read of it
 * @param known the record the board holds for the pull request at its head, if any
 * @param reds what the board read of the checks red where the run's files are not
 */
async function updateOnFix(ctx: PoolContext, entry: Entry, pull: Readonly<{ url: string; read: PullFeedback }>, known: CheckHead | undefined, reds: ForeignRedsRead): Promise<FixUpdate | null> {
  const { url, read } = pull;
  if (read.head === null || !isHeldOnFix(known, read.head)) return null;
  const reads = ctx.fixes?.();
  if (reads === undefined) return null;
  const merged = Object.entries(known.fixes).filter(([, ticket]) => reads.merged(ticket) && !(known.applied ?? []).includes(ticket));
  const { mainBranch } = reds;
  if (merged.length === 0 || mainBranch === null || waitsToUpdate(entry, read)) return null;
  const tickets = [...new Set(merged.map(([, ticket]) => ticket))];
  const applied = [...(known.applied ?? []), ...tickets];
  const blocked = cannotUpdate(ctx, read, mainBranch);
  if (blocked !== null) return { why: `${tickets.join(", ")} merged, but the board cannot update from main (${blocked}): a person updates it` };
  const result = await askUpdate(ctx, url, read.head);
  if (result.kind === "updated") {
    const note = `${tickets.join(", ")} merged with the fix for ${merged.map(([name]) => name).join(", ")}: updated from main, so the checks run again`;
    log(`${entry.ticket.key}: ${note} (${url})`);
    return { lines: [], answer: { head: read.head, step: "updated", note, applied } };
  }
  if (result.kind === "up-to-date") return { applied };
  if (result.kind === "refused") return { why: `${tickets.join(", ")} merged, but the board could not update from main (${result.reason}), asked again next watch` };
  log(`${entry.ticket.key}: ${url} could not be updated from main after ${tickets.join(", ")} merged: it conflicts with its base`);
  return { lines: [conflictLine(url, read.base)], answer: known };
}

/**
 * Why the board cannot bring a held pull request up to date with main itself, or null when it can: the host has no update, or the pull request is stacked on another branch, which an update would give it in place of main. PURE.
 * @param ctx the pool's context: the code host
 * @param read what the board read of the pull request
 * @param mainBranch the default branch's name
 */
function cannotUpdate(ctx: PoolContext, read: PullFeedback, mainBranch: string): string | null {
  if (ctx.codeHost.updateBranch === undefined) return "the code host cannot update a branch";
  return read.base === mainBranch ? null : `it is based on ${read.base ?? "another branch"}, not on ${mainBranch}`;
}

/**
 * The update of a branch, as the code host answers it, or a refusal when the host throws, which the contract says it does not.
 * @param ctx the pool's context: the code host and the refusals of the repository
 * @param url the pull request's address
 * @param head the pull request's head commit that the update is read at
 */
export async function askUpdate(ctx: PoolContext, url: string, head: string): Promise<UpdateBranchResult> {
  const held = await updateRefusal(ctx, url);
  if (held !== null) return { kind: "refused", reason: held };
  return updateAnswerOf(ctx, url, head);
}

/** What the code host of `ctx` answers the update of the pull request at `url`, read at `head`: its refusal when it throws. */
async function updateAnswerOf(ctx: PoolContext, url: string, head: string): Promise<UpdateBranchResult> {
  try {
    return await ctx.codeHost.updateBranch!(url, head);
  } catch (err) {
    return { kind: "refused", reason: messageOf(err) };
  }
}

/**
 * THE RULE OF A11-215: a pull request held as red on main is brought up to date with main once main reports the checks it waits on passing, and not before. It applies when the known record is the hold (`not-ours`) at the pull
 * request's head with checks recorded as waited on main, every check the pull request has red now is one of them, and the host can update a branch. Main is read for those checks now ({@link mainSays}): still failing, or a host that cannot
 * say which checks pass, or main reports no run of one of them, and the pull request is answered as it was before A11-215; neither failing nor passing, and the hold is kept as it is with no round; every one passing, and the update is made, once for the head ({@link updateFromMain}).
 * A pull request that conflicts is not sent to the update: the conflict round the watch starts for it is the answer. One stacked on another branch, or whose run holds a workspace, is not updated either. Returns null when the rule does not apply or is done with the pull request.
 * A pull request stacked on another branch would be given that branch and not main, so it is answered as it was before A11-215.
 * The board does not push to the branch of a run whose worker holds its workspace, as the guard its own merge of a blocker's branch keeps: the worker's next push would be refused, so a person answers the parked question first.
 * @param ctx the pool's context: the code host, the clock and the board's fix tickets
 * @param entry the run of the pull request
 * @param pull the pull request's address, with what the board read of it
 * @param known the record the board holds for the pull request at its head
 * @param reds what the board read of the checks red where the run's files are not
 */
async function updateHeld(ctx: PoolContext, entry: Entry, pull: Readonly<{ url: string; read: PullFeedback }>, known: CheckHead | undefined, reds: ForeignRedsRead): Promise<{ lines: string[]; answer: CheckHead | null } | null> {
  const { read } = pull;
  if (read.head === null || !isHeldOnMain(known, read.head) || ctx.codeHost.updateBranch === undefined) return null;
  const checks = checksToAnswer(read);
  if (checks.length === 0 || !checks.every(({ name }) => known.waitingOnMain.includes(name))) return null;
  const says = mainSays(checks, reds);
  if (says === "failing" || says === "unsaid" || says === "absent") return null;
  if (says === "unsettled" || read.conflicting) return { lines: [], answer: known };
  if (read.base !== reds.mainBranch) return null;
  if (entry.workspace !== undefined) return { lines: [], answer: known };
  return updateFromMain(ctx, entry, pull, known, checks);
}

/**
 * The update from main of a held pull request that main's checks have mended, answered by what the code host did: `null` is an update that found nothing to take, which leaves the failure the run's own.
 * @param ctx the pool's context: the code host, the clock and the log
 * @param entry the run of the pull request
 * @param pull the pull request's address, with what the board read of it
 * @param known the record the board holds for the pull request, waiting on main
 * @param checks the checks the pull request has red, which main's checks must mend
 */
async function updateFromMain(ctx: PoolContext, entry: Entry, pull: Readonly<{ url: string; read: PullFeedback }>, known: CheckHead & { waitingOnMain: readonly string[] }, checks: readonly FailingCheck[]): Promise<{ lines: string[]; answer: CheckHead } | null> {
  const { url, read } = pull;
  const head = read.head!;
  const result = await askUpdate(ctx, url, head);
  if (result.kind === "updated") {
    log(`${entry.ticket.key}: ${UPDATED_NOTE} (${url})`);
    return { lines: [], answer: { head, step: "updated", note: UPDATED_NOTE } };
  }
  if (result.kind === "conflict") {
    log(`${entry.ticket.key}: ${url} could not be updated from main: it conflicts with its base`);
    return { lines: [conflictLine(url, read.base)], answer: known };
  }
  if (result.kind === "up-to-date") return null;
  const note = `${heldNote(checks.map(({ name }) => name), known.notOurs ?? {})}; could not update from main (${result.reason}), asked again next watch`;
  if (known.note !== note) log(`${entry.ticket.key}: ${note}`);
  return { lines: [], answer: { ...known, note } };
}

/**
 * What main says of the checks a held pull request has red: `failing` when any still fails on it, or on another run's pull request; `unsaid` when the host cannot say which checks pass, which is no evidence that any does;
 * `unsettled` when any is neither failing nor passing there and may still conclude (it is running, or main could not be read); `absent` when main was read and reports no run of one, so the pull request no longer waits on main for it;
 * and `passing` only when every one is reported passing. PURE.
 * @param checks the checks the held pull request has red
 * @param reds what the board read of the checks red where the run's files are not
 */
function mainSays(checks: readonly FailingCheck[], reds: ForeignRedsRead): "failing" | "unsaid" | "unsettled" | "absent" | "passing" {
  const { mainPassing, mainPending } = reds;
  if (checks.some(({ name }) => reds.names.has(name))) return "failing";
  if (mainPassing === null) return "unsaid";
  const notPassing = checks.filter(({ name }) => !mainPassing.has(name));
  if (notPassing.length === 0) return "passing";
  return reds.mainBranch === null || mainPending === null || notPassing.some(({ name }) => mainPending.has(name)) ? "unsettled" : "absent";
}
