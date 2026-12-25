// @ts-check
import type { FailingCheck, PullFeedback } from "../../plugins/contracts/code-host.ts";
import { readBodyRed } from "../body-checks/read.ts";
import type { Flake } from "../pull-reading/flakes.ts";
import { callsUnrelated, saysUnrelated } from "../pr-state-machine/failure-words.ts";
import { levelLine } from "../../lib/level-line.ts";
import { decisionsOf } from "../decisions/ticket-decisions.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { type CheckHead } from "../board-view/view-types-and-filters.ts";
import { NO_FOREIGN_REDS, type ForeignReds, type ForeignRedsRead } from "./pool-foreign-checks.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { answerOverrun, type WatchedPull } from "../overrun/answer-overrun.ts";
import { carryOverrun, overrunAt, withoutAnotherRerun, withoutHold } from "../overrun/overrun-step.ts";
import { NO_RERUN_ADVICE } from "../overrun/overrun-words.ts";
import { checkNames, checkStep, shortHead, takenRerun, type CheckStep, type ReadCheck } from "../pr-state-machine/pr-state-machine.ts";
import { QUOTED_LINES, readCheck } from "./check-log-reading.ts";
import { askUpdate, checksToAnswer, updateHeld, updateOnFix } from "./held-pull-update.ts";
import { notOursAnswer } from "./held-check-owners.ts";

export { QUOTED_LINES, readCheck };
export { askUpdate };
export { infrastructureCause, registryCause } from "./check-log-reading.ts";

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
 * @param given the open pull requests and the checks that fail where the run's files are not
 * @param given.open the open pull requests, with what the board read of each
 * @param given.foreign the checks that fail where the run's files are not
 */
export async function answerChecks(ctx: PoolContext, entry: Entry, given: Readonly<{ open: readonly Readonly<{ url: string; read: PullFeedback }>[]; foreign?: ForeignReds }>): Promise<CheckAnswer> {
  const { open, foreign = NO_FOREIGN_REDS } = given;
  let answers: PassAnswers = { lines: [], heads: {}, withoutRound: {}, rounds: [] };
  for (const pull of open) answers = await addPullAnswer(answers, { ctx, entry, pull, foreign });
  return { feedback: answers.lines.length === 0 ? null : answers.lines.join("\n"), heads: answers.heads, withoutRound: answers.withoutRound, uncounted: answers.rounds.length > 0 && answers.rounds.every(({ uncounted }) => uncounted === true) };
}

/** What one pass over the open pull requests has answered so far, as {@link answerChecks} returns it. */
type PassAnswers = { lines: string[]; heads: Record<string, CheckHead>; withoutRound: Record<string, CheckHead>; rounds: CheckHead[]; };

/**
 * Adds the answer of one open pull request to the pass: its lines, its rounds, and its record in both the whole record and the one without rounds. The
 * effects are those of {@link answerPull}.
 * @param answers what the pass has answered so far, which this adds to
 * @param given the pool's context, the run, the open pull request and the checks that fail where the run's files are not
 * @param given.ctx the pool's context
 * @param given.entry the run whose pull request is answered
 * @param given.pull the open pull request, with what the board read of it
 * @param given.foreign the checks that fail where the run's files are not
 */
async function addPullAnswer(answers: PassAnswers, given: { ctx: PoolContext; entry: Entry; pull: Readonly<{ url: string; read: PullFeedback }>; foreign: ForeignReds; }): Promise<PassAnswers> {
  const { ctx, entry, pull, foreign } = given;
  const known = entry.checkHeads?.[pull.url];
  const stays = isKept(known, pull.read) ? { [pull.url]: keptRecord(known, pull.read) } : {};
  const { lines: found, answer: answered } = await answerPull({ ctx, entry, ...pull }, known, foreign);
  const answer = withRedAgain(answered, known);
  answers.lines.push(...found);
  if (answer?.step === "round") answers.rounds.push(answer);
  return { lines: answers.lines, rounds: answers.rounds, heads: { ...answers.heads, ...stays, ...(answer === null ? {} : { [pull.url]: answer }) }, withoutRound: { ...answers.withoutRound, ...stays, ...(answer === null || answer.step === "round" ? {} : { [pull.url]: answer }) } };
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
  const { lines, answer } = await answerReds({ ctx, entry, pull: { url, read }, known: overrun.known, foreign });
  return { lines, answer: carryOverrun(answer, known, ctx.now()) };
}

/**
 * What the board does about the red checks of one open pull request at its head, once for each head (A11-154), as {@link checkStep} decides from the record it holds and what it reads: `heads` for the pull request with the answer added,
 * and the lines a round answers, if any. A pass on the rerun of the code's checks is recorded as a flake. A round that ended with the head where it was and the checks still red is answered by a rerun when the worker's reply says the
 * failure is not its change's ({@link answerUnrelatedReply}). Otherwise the logs are read: checks the code failed are rerun once (A11-300) and briefed only if red again; checks that failed for an infrastructure reason are rerun once and
 * named for a person if red again. A check that is red where the run's files are not (`foreign`, A11-179) starts no round and is not rerun, and it is looked at again on every watch, which is why it is the one record that does not end the
 * answer for its head. A pull request held as red on main whose checks main now passes is brought up to date with main instead ({@link updateHeld}), and so is one whose fix ticket, which the board filed, merged ({@link updateOnFix}, A11-428).
 * A head red on its description alone whose description was edited since waits for the rerun that reads it (HEY-369): nothing is read, rerun or briefed for it. The fixes an update found the branch already has are taken, so the hold made next does not name them and its red is read afresh.
 * @param watch the pool's context, the run, the open pull request with what the board read of it, the record the board holds for it at its head, and the checks that fail where the run's files are not
 */
async function answerReds(watch: RedsWatch): Promise<PullAnswer> {
  const { ctx, entry, pull, known } = watch;
  const step = checkStep(known, { on: "watch", read: pull.read, now: ctx.now() });
  if (step.do === "record-pass" && wroteFlakes({ ctx, entry, url: pull.url, step })) return { lines: [], answer: step.record };
  const next = step.do === "record-pass" ? step.otherwise : step;
  if (next.do !== "read-logs" && next.do !== "read-replies") return UNANSWERED;
  if ((await readBodyRed(ctx, pull.url, pull.read)).state === "waiting") return UNANSWERED;
  return next.do === "read-replies" ? answerUnrelatedReply(watch) : answerRedLogs(watch);
}

/** What a watch of one open pull request's red checks reads from: the pool, the run, the pull request, its record at this head and the foreign reds. */
type RedsWatch = { ctx: PoolContext; entry: Entry; pull: OpenPull; known: CheckHead | undefined; foreign: ForeignReds; };
type LogsRead = RedsWatch & { reds: ForeignRedsRead; heldRecord: CheckHead | undefined; why?: string; };

async function answerRedLogs(watch: RedsWatch): Promise<PullAnswer> {
  const { ctx, entry, pull, known, foreign } = watch;
  const reds = await foreign(entry, pull.url);
  const fixed = await updateOnFix({ ctx, entry, pull, known, reds });
  if (fixed !== null && "answer" in fixed) return fixed;
  const mended = await updateHeld({ ctx, entry, pull, known, reds });
  if (mended !== null) return mended;
  const heldRecord = fixed?.applied === undefined ? known : { ...known!, applied: fixed.applied };
  return answerFromLogs({ ...watch, reds, heldRecord, why: fixed?.why });
}

async function answerFromLogs(given: LogsRead): Promise<PullAnswer> {
  const { ctx, entry, pull, known, reds, heldRecord, why } = given;
  const { url, read } = pull;
  const answered = checksToAnswer(read);
  const outside = answered.filter(({ name }) => reds.names.has(name));
  const checks = await readChecksNotOutside(ctx, answered, reds);
  const own = checks.filter((check) => check.infrastructure === null);
  const infrastructure = checks.filter((check) => check.infrastructure !== null);
  const next = withoutAnotherRerun(checkStep(known, { on: "logs", head: read.head!, reds: { own, infrastructure, outside: outside.length }, now: ctx.now() }), known, read.head!);
  if (next.do === "hold") return { lines: [], answer: withWhy(await notOursAnswer({ ctx, entry, pull, outside, known: heldRecord, reds }), why) };
  return finish({ entry, url, outside, step: await perform({ ctx, entry, known, step: next }), previous: known });
}

async function readChecksNotOutside(ctx: PoolContext, answered: readonly FailingCheck[], reds: ForeignRedsRead): Promise<ReadCheck[]> {
  const checks: ReadCheck[] = [];
  for (const check of answered.filter(({ name }) => !reds.names.has(name))) checks.push(await readCheck(ctx, check));
  return checks;
}

/**
 * The answer a step comes to: a rerun or a name for a person is logged and recorded; a round briefs the code's own red checks with their log lines, names the infrastructure failures and the checks red elsewhere (`outside`) it is not about,
 * and is uncounted when every check it answers is (A11-343); any other step leaves the head unanswered.
 * @param given the run of the pull request, the pull request's address and the checks that fail where the run's files are not, the step the board takes for it, and the record it held at its head
 * @param given.entry the run of the pull request
 * @param given.url the pull request's address
 * @param given.outside the checks that fail where the run's files are not
 * @param given.step the step the board takes for the pull request
 * @param given.previous the record the board held for the pull request at its head, if any
 */
function finish({ entry, url, outside, step, previous }: { entry: Entry; url: string; outside: readonly FailingCheck[]; step: CheckStep; previous?: CheckHead; }): PullAnswer {
  if (step.do === "rerun" || step.do === "name") {
    logAnswer(entry, step);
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
 * @param given the pool's context, the run of the pull request, the record the board holds for it at its head, if any, and the step the board takes for it
 * @param given.ctx the pool's context: the code host, the clock and the log
 * @param given.entry the run of the pull request
 * @param given.known the record the board holds for the pull request at its head, if any
 * @param given.step the step the board takes for the pull request
 */
async function perform({ ctx, entry, known, step }: { ctx: PoolContext; entry: Entry; known: CheckHead | undefined; step: CheckStep; }): Promise<CheckStep> {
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
 * @param watch the pool's context, the run, the open pull request with what the board read of it, the record the board holds for it at its head, and the checks that fail where the run's files are not
 */
async function answerUnrelatedReply(watch: RedsWatch): Promise<PullAnswer> {
  const { ctx, entry, pull, known, foreign } = watch;
  const { url, read } = pull;
  if (overrunAt(known, read.head) !== undefined) return UNANSWERED;
  if (!(await repliesSayUnrelated(ctx, entry, pull))) return UNANSWERED;
  const reds = await foreign(entry, url);
  const checks: ReadCheck[] = [];
  for (const check of checksToAnswer(read).filter(({ name }) => !reds.names.has(name))) checks.push(await readCheck(ctx, check));
  const step = checkStep(known, { on: "unrelated-reply", head: read.head!, checks, now: ctx.now() });
  return finish({ entry, url, outside: [], step: await perform({ ctx, entry, known, step }) });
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
  const trust = await import("../../review/review-trust.ts").catch(() => null);
  const workers = trust?.workersAppLogin() ?? null;
  return workers === null ? [self] : [self, workers];
}

/** Logs the note of `step`, the board's answer for the run `entry`: a rerun is the board's own work and no error, a name for a person keeps its words' level. */
function logAnswer(entry: Entry, step: Extract<CheckStep, { do: "rerun" | "name" }>): void {
  const said = `${entry.ticket.key}: ${step.record.note}`;
  log(step.do === "rerun" ? levelLine(said, "info") : said);
}

type FlakeWrite = { ctx: PoolContext; entry: Entry; url: string; step: Extract<CheckStep, { do: "record-pass" }>; };

/**
 * Writes the flakes of a rerun that came out green (A11-300). False when the flake log cannot be written: the record is not marked passed, and the next watch writes it again (an unreadable log is mended by hand, never written over).
 * @param given the pool, the run, the pull request and the record-pass step whose flakes are written
 * @param given.ctx the pool's context, which holds the flake log and the clock
 * @param given.entry the run of the pull request
 * @param given.url the pull request's address
 * @param given.step the record-pass step whose flakes are written
 */
function wroteFlakes(given: FlakeWrite): boolean {
  const recorded = recordFlakes(given);
  if (recorded) log(levelLine(`${given.entry.ticket.key}: ${given.step.record.note}`, "info"));
  return recorded;
}

function recordFlakes({ ctx, entry, url, step }: FlakeWrite): boolean {
  const at = ctx.now();
  try {
    ctx.flakes.record(step.flakes.map((candidate): Flake => ({ ...candidate, head: step.record.head, pull: url, at })));
    return true;
  } catch (err) {
    log(`${entry.ticket.key}: the flakes of ${url} could not be recorded: ${messageOf(err)}`);
    return false;
  }
}
