// @ts-check
/**
 * The rule that brings a pull request held as red on main up to date with main (A11-215), and the update that follows once the fix ticket the board filed for
 * its check merges (A11-428): what the held pull request waits on, and the update the code host is asked for.
 */
import { isRollUpCheck } from "../../ci/newest-check-run.ts";
import type { FailingCheck, PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { UpdateBranchResult } from "../../plugins/contracts/code-host.types.ts";
import type { FixOwner } from "../main-red/fix-owners.ts";
import { type CheckHead } from "../board-view/view-types-and-filters.ts";
import { type ForeignRedsRead } from "./pool-foreign-checks.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { updateRefusal } from "../merge-holds/person.ts";
import { conflictLine } from "../worker-files/worker-files.ts";

/**
 * The card's note for checks held as red on main, with the ticket that owns each when one is named, or the board's fix ticket for it (A11-428). PURE.
 * @param names the checks held as red on main
 * @param owners the ticket that owns each check, or null when none is named
 * @param fixes the board's fix ticket for each check that has one
 */
export const heldNote = (names: readonly string[], owners: Readonly<Record<string, string | null>>, fixes: Readonly<Record<string, FixOwner>> = {}): string =>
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
 * THE RULE OF A11-428: a pull request held as red on main on a check the board filed a fix ticket for is brought up to date with main once that ticket's pull request merges, whether or not main runs the check, so its checks run
 * again with the fix in them. It applies when the known record is the hold (`not-ours`) at the pull request's head and names a fix (`fixes`) the board's read says merged, and it has not taken that fix yet (`applied`). The updated
 * record says why the checks run again, and carries the fixes taken. An update that finds nothing to take answers the fixes as taken: the branch has them, and its red is read afresh. A pull request that conflicts, whose run
 * holds a workspace, whose default branch was not read, or whose update the host refused, is answered as any hold is, still naming the fix, and asked again next watch. One the board cannot update (no update on the host, a
 * stacked base) is too, and its card says why, for a person. Null when the rule does not apply.
 * @param given the pool's context, the run, the pull request with what the board read of it, the record the board holds for it at its head, and what the board read of the checks red where the run's files are not
 * @param given.ctx the pool's context: the code host, the clock and the board's fix tickets
 * @param given.entry the run of the pull request
 * @param given.pull the pull request's address, with what the board read of it
 * @param given.known the record the board holds for the pull request at its head, if any
 * @param given.reds what the board read of the checks red where the run's files are not
 */
export async function updateOnFix({ ctx, entry, pull, known, reds }: { ctx: PoolContext; entry: Entry; pull: Readonly<{ url: string; read: PullFeedback }>; known: CheckHead | undefined; reds: ForeignRedsRead; }): Promise<FixUpdate | null> {
  const { read } = pull;
  if (read.head === null || !isHeldOnFix(known, read.head)) return null;
  const reads = ctx.fixes?.();
  if (reads === undefined) return null;
  const merged = Object.entries(known.fixes).filter(([, ticket]) => reads.merged(ticket) && !(known.applied ?? []).includes(ticket));
  const { mainBranch } = reds;
  if (merged.length === 0 || mainBranch === null || waitsToUpdate(entry, read)) return null;
  return updateForMergedFixes({ ctx, entry, pull, head: read.head, known, merged, mainBranch });
}

async function updateForMergedFixes({ ctx, entry, pull, head, known, merged, mainBranch }: { ctx: PoolContext; entry: Entry; pull: Readonly<{ url: string; read: PullFeedback }>; head: string; known: CheckHead; merged: [string, string][]; mainBranch: string; }): Promise<FixUpdate> {
  const { url, read } = pull;
  const tickets = [...new Set(merged.map(([, ticket]) => ticket))];
  const applied = [...(known.applied ?? []), ...tickets];
  const blocked = cannotUpdate(ctx, read, mainBranch);
  if (blocked !== null) return { why: `${tickets.join(", ")} merged, but the board cannot update from main (${blocked}): a person updates it` };
  return answerOfFixUpdate({ entry, url, head, read, known, merged, tickets, applied, result: await askUpdate(ctx, url, head) });
}

function answerOfFixUpdate({ entry, url, head, read, known, merged, tickets, applied, result }: { entry: Entry; url: string; head: string; read: PullFeedback; known: CheckHead; merged: [string, string][]; tickets: string[]; applied: string[]; result: UpdateBranchResult; }): FixUpdate {
  if (result.kind === "updated") return updatedFixAnswer({ entry, url, head, merged, tickets, applied });
  if (result.kind === "up-to-date") return { applied };
  if (result.kind === "refused") return { why: `${tickets.join(", ")} merged, but the board could not update from main (${result.reason}), asked again next watch` };
  log(`${entry.ticket.key}: ${url} could not be updated from main after ${tickets.join(", ")} merged: it conflicts with its base`);
  return { lines: [conflictLine(url, read.base)], answer: known };
}

function updatedFixAnswer({ entry, url, head, merged, tickets, applied }: { entry: Entry; url: string; head: string; merged: [string, string][]; tickets: string[]; applied: string[]; }): FixUpdate {
  const note = `${tickets.join(", ")} merged with the fix for ${merged.map(([name]) => name).join(", ")}: updated from main, so the checks run again`;
  log(`${entry.ticket.key}: ${note} (${url})`);
  return { lines: [], answer: { head, step: "updated", note, applied } };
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
 * @param given the pool's context, the run, the pull request with what the board read of it, the record the board holds for it at its head, and what the board read of the checks red where the run's files are not
 * @param given.ctx the pool's context: the code host, the clock and the board's fix tickets
 * @param given.entry the run of the pull request
 * @param given.pull the pull request's address, with what the board read of it
 * @param given.known the record the board holds for the pull request at its head
 * @param given.reds what the board read of the checks red where the run's files are not
 */
export async function updateHeld({ ctx, entry, pull, known, reds }: { ctx: PoolContext; entry: Entry; pull: Readonly<{ url: string; read: PullFeedback }>; known: CheckHead | undefined; reds: ForeignRedsRead; }): Promise<{ lines: string[]; answer: CheckHead | null } | null> {
  const { read } = pull;
  if (read.head === null || !isHeldOnMain(known, read.head) || ctx.codeHost.updateBranch === undefined) return null;
  const checks = checksToAnswer(read);
  if (checks.length === 0 || !checks.every(({ name }) => known.waitingOnMain.includes(name))) return null;
  return heldMainAnswer({ ctx, entry, pull, known, checks, reds });
}

async function heldMainAnswer({ ctx, entry, pull, known, checks, reds }: { ctx: PoolContext; entry: Entry; pull: Readonly<{ url: string; read: PullFeedback }>; known: CheckHead & { waitingOnMain: readonly string[] }; checks: readonly FailingCheck[]; reds: ForeignRedsRead; }): Promise<{ lines: string[]; answer: CheckHead | null } | null> {
  const says = mainSays(checks, reds);
  if (says === "failing" || says === "unsaid" || says === "absent") return null;
  if (says === "unsettled" || pull.read.conflicting) return { lines: [], answer: known };
  if (pull.read.base !== reds.mainBranch) return null;
  if (entry.workspace !== undefined) return { lines: [], answer: known };
  return updateFromMain({ ctx, entry, pull, known, checks });
}

/**
 * The failing checks a round is about: the ones the board answers (`failing`), except that a roll-up `gate` among them reports other jobs' results and names no cause, so the jobs
 * behind it are named in its place, with the logs that do. PURE.
 * @param read what the board read of the pull request
 */
export function checksToAnswer(read: PullFeedback): readonly FailingCheck[] {
  const counted = read.failures.filter(({ name }) => read.failing.includes(name));
  const behind = counted.some(({ name }) => isRollUpCheck(name)) ? read.failures.filter(({ name }) => !isRollUpCheck(name)) : counted;
  return behind.length > 0 ? behind : counted;
}

/**
 * The update from main of a held pull request that main's checks have mended, answered by what the code host did: `null` is an update that found nothing to take, which leaves the failure the run's own.
 * @param given the pool's context, the run, the pull request, the record it waits on main, and the checks the pull request has red
 * @param given.ctx the pool's context: the code host, the clock and the log
 * @param given.entry the run of the pull request
 * @param given.pull the pull request's address, with what the board read of it
 * @param given.known the record the board holds for the pull request, waiting on main
 * @param given.checks the checks the pull request has red, which main's checks must mend
 */
async function updateFromMain({ ctx, entry, pull, known, checks }: { ctx: PoolContext; entry: Entry; pull: Readonly<{ url: string; read: PullFeedback }>; known: CheckHead & { waitingOnMain: readonly string[] }; checks: readonly FailingCheck[]; }): Promise<{ lines: string[]; answer: CheckHead } | null> {
  const { url, read } = pull;
  const head = read.head!;
  return answerOfMainUpdate({ entry, url, head, read, known, checks, result: await askUpdate(ctx, url, head) });
}

function answerOfMainUpdate({ entry, url, head, read, known, checks, result }: { entry: Entry; url: string; head: string; read: PullFeedback; known: CheckHead & { waitingOnMain: readonly string[] }; checks: readonly FailingCheck[]; result: UpdateBranchResult; }): { lines: string[]; answer: CheckHead } | null {
  if (result.kind === "updated") {
    log(`${entry.ticket.key}: ${UPDATED_NOTE} (${url})`);
    return { lines: [], answer: { head, step: "updated", note: UPDATED_NOTE } };
  }
  if (result.kind === "conflict") {
    log(`${entry.ticket.key}: ${url} could not be updated from main: it conflicts with its base`);
    return { lines: [conflictLine(url, read.base)], answer: known };
  }
  if (result.kind === "up-to-date") return null;
  return refusedMainUpdate({ entry, known, checks, reason: result.reason });
}

function refusedMainUpdate({ entry, known, checks, reason }: { entry: Entry; known: CheckHead; checks: readonly FailingCheck[]; reason: string; }): { lines: string[]; answer: CheckHead } {
  const note = `${heldNote(checks.map(({ name }) => name), known.notOurs ?? {})}; could not update from main (${reason}), asked again next watch`;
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
