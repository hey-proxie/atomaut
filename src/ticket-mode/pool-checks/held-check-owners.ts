// @ts-check
/**
 * Who owns each red check a held pull request waits on: the ticket its body or its log names, else the board's fix ticket for it, and the record the
 * hold is kept in at the pull request's head (A11-179, A11-428).
 */
import { withoutKeys } from "../../lib/without-keys.ts";
import { MAX_LINES } from "../dependency-updates/ticket-request.ts";
import { isRollUpCheck } from "../../ci/newest-check-run.ts";
import type { FailingCheck, PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { FixOwner, FixReads } from "../main-red/fix-owners.types.ts";
import { repositoryOfPull } from "../main-red/fix-request.ts";
import { type CheckHead } from "../board-view/view-types-and-filters.ts";
import { type ForeignRedsRead } from "./pool-foreign-checks.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { SETTLED, type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { ownerOfRed } from "../ticket-source/ticket-references.ts";
import { heldNote } from "./held-pull-update.ts";
import { readCheck } from "./check-log-reading.ts";

/** A held check as the watch reads it: the ticket a `Blocked-by:` line or its refusal names as its owner, or null, and, when the log was read, its last error lines (A11-428), else null. */
type HeldRead = Readonly<{ owner: string | null; lines: readonly string[] | null }>;

/**
 * The record for a head whose red checks are all ones the run cannot mend (A11-179): they fail on the default branch, or on pull requests that touch none of the run's files. No round is started and
 * nothing is rerun. The card is told so, with the ticket that owns each check when one is named. Made again on every watch, and said in the log when it changes. It records which of the checks are red on
 * the default branch (`waitingOnMain`, A11-215), and keeps those an earlier record at this head recorded, so a watch that cannot read main does not forget what the pull request waits on. When the board files
 * fixes (A11-428), the checks no ticket owns are recorded with their error lines (`unowned`), which the dependency sweep asks the writer to fix, and the card names the board's fix ticket for each (`fixes`).
 * A roll-up that failed is red for the same reason as the jobs behind it, so it takes their ticket.

 * @param given the pool's context, the run, the pull request, the outside checks, the record at this head, and the readings of red on main
 * @param given.ctx the pool's context: the code host, the clock and the log
 * @param given.entry the run of the pull request
 * @param given.pull the pull request, with what the board read of it
 * @param given.outside the failing checks that fail where the run's files are not
 * @param given.known the record the board holds for the pull request at its head, if any
 * @param given.reds what the board read of the checks red where the run's files are not
 */
export async function notOursAnswer({ ctx, entry, pull, outside, known, reds }: { ctx: PoolContext; entry: Entry; pull: Readonly<{ url: string; read: PullFeedback }>; outside: readonly FailingCheck[]; known: CheckHead | undefined; reds: ForeignRedsRead; }): Promise<CheckHead> {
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
  for (const { name, owner, lines } of await heldReadsOf({ ctx, key, body, outside, previous })) {
    owners[name] = owner;
    if (reads !== undefined && owner === null) unowned[name] = lines ?? [];
  }
  return { owners, unowned };
}

async function heldReadsOf({ ctx, key, body, outside, previous }: { ctx: PoolContext; key: string; body: string; outside: readonly FailingCheck[]; previous: CheckHead | undefined; }): Promise<(HeldRead & { name: string })[]> {
  const reads: (HeldRead & { name: string })[] = [];
  for (const check of outside) reads.push({ name: check.name, ...(await heldCheckOf({ ctx, key, body, check, previous })) });
  return reads;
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
  const fixes = fixOwnersOf({ reads, url, unowned: Object.keys(unowned), applied });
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

 * @param given the board's read of its fix tickets, the pull request's address, the held checks no ticket owns, and the fix tickets the pull request has taken
 * @param given.reads the board's read of its fix tickets, or undefined when it files none
 * @param given.url the pull request's address
 * @param given.unowned the held checks that no ticket owns
 * @param given.applied the fix tickets the pull request has taken
 */
function fixOwnersOf({ reads, url, unowned, applied }: { reads: FixReads | undefined; url: string; unowned: readonly string[]; applied: readonly string[]; }): Record<string, FixOwner> {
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

 * @param given the pool's context, the ticket's key, the pull request's body, the failing check, and the record at this head, if any
 * @param given.ctx the pool's context: the code host, the clock, the log and the board's fix tickets
 * @param given.key the ticket key of the run
 * @param given.body the pull request's body
 * @param given.check the failing check
 * @param given.previous the record at this head, if any
 */
async function heldCheckOf({ ctx, key, body, check, previous }: { ctx: PoolContext; key: string; body: string; check: FailingCheck; previous: CheckHead | undefined; }): Promise<HeldRead> {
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

