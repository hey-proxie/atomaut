// @ts-check
/**
 * Who owns each red check a held pull request waits on: the ticket its body or its log names, else the board's fix ticket for it, and the record the
 * hold is kept in at the pull request's head (A11-179, A11-428).
 */
import { isEndJobAmong, isRollUpCheck } from "../../ci/newest-check-run.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { type CheckHead } from "../board-view/view-types-and-filters.ts";
import { MAX_LINES } from "../dependency-updates/ticket-request.ts";
import type { FixOwner } from "../main-red/fix-owners.types.ts";
import { repositoryOfPull } from "../main-red/fix-request.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { SETTLED } from "../queue/queue-entries-and-outcomes.ts";
import { ownerOfRed } from "../ticket-source/ticket-references/reference-lines.ts";
import { readCheck } from "./check-log-reading.ts";
import { heldNote } from "./held-pull-update.ts";
import type { HeldCheckInput, HeldOwners, HeldOwnersPr, HeldRead, HeldReadsInput, NamedCheck, NotOursAnswerInput, NotOursHeadPr, OwnersFixInput } from "./not-ours-answer.types.ts";

/**
 * The record for a head whose red checks are all ones the run cannot mend (A11-179): they fail on the default branch, or on pull requests that touch none of the run's files. No round is started and
 * nothing is rerun. The card is told so, with the ticket that owns each check when one is named. Made again on every watch, and said in the log when it changes. It records which of the checks are red on
 * the default branch (`waitingOnMain`, A11-215), and keeps those an earlier record at this head recorded, so a watch that cannot read main does not forget what the pull request waits on. When the board files
 * fixes (A11-428), the checks no ticket owns are recorded with their error lines (`unowned`), which the dependency sweep asks the writer to fix, and the card names the board's fix ticket for each (`fixes`).
 * A roll-up that failed, and a job that ended the run, are red for the same reason as the jobs behind them, so they take their ticket.

 * @param given the pool's context, the run, the pull request, the outside checks, the record at this head, and the readings of red on main
 * @param given.ctx the pool's context: the code host, the clock and the log
 * @param given.entry the run of the pull request
 * @param given.pull the pull request, with what the board read of it
 * @param given.head the pull request's head commit
 * @param given.outside the failing checks that fail where the run's files are not
 * @param given.known the record the board holds for the pull request at its head, if any
 * @param given.reds what the board read of the checks red where the run's files are not
 */
export async function notOursAnswer({ ctx: context, entry, pull, head, outside, known, reds }: NotOursAnswerInput): Promise<CheckHead> {
  const { url, read } = pull;
  const isSameHead = known?.head === head && known.step === "not-ours";
  const reads = context.fixes?.();
  const { owners, unowned } = await heldOwnersOf({ ctx: context, key: entry.ticket.key, body: read.body ?? "", outside, previous: isSameHead ? known : undefined, reads });
  const owner = Object.values(owners).find((name) => name !== null) ?? null;
  for (const name of read.failing) if (isFollower(name, read.failing) && !Object.hasOwn(owners, name)) owners[name] = owner;
  const answer = notOursHead({ url, head, outside, known, reds, owners, unowned, reads, sameHead: isSameHead });
  const before = known === undefined ? undefined : withoutKeys(known, "rerun", "reruns", "redAgain");
  if (JSON.stringify(before) !== JSON.stringify(answer)) log(`${entry.ticket.key}: ${answer.note}`);
  return answer;
}

/** Whether the red check `name` follows others of `failing`: the roll-up `gate`, or the job that ended the run for one of them. PURE. */
const isFollower = (name: string, failing: readonly string[]): boolean => isRollUpCheck(name) || isEndJobAmong(name, failing);

/**
 * The owner of each check outside the run's files, read at this head -- the record at `previous` answers a check again when the head is the same one -- and the error
 * lines of those no ticket owns, when the board files fixes (A11-428).
 * @param pr the pool, the ticket's key, the pull request's body, the outside checks, the record at this head, and the board's fix tickets
 */
async function heldOwnersOf(pr: HeldOwnersPr): Promise<HeldOwners> {
  const { ctx: context, key, body, outside, previous, reads } = pr;
  const owners: Record<string, string | null> = {};
  const unowned: Record<string, readonly string[]> = {};
  const heldReads = await heldReadsOf({ ctx: context, key, body, outside, previous });
  for (const { name, owner, lines } of heldReads) {
    owners[name] = owner;
    if (reads !== undefined && owner === null) unowned[name] = lines === null ? [] : lines;
  }
  return { owners, unowned };
}

async function heldReadsOf({ ctx: context, key, body, outside, previous }: HeldReadsInput): Promise<(HeldRead & NamedCheck)[]> {
  const reads: (HeldRead & NamedCheck)[] = [];
  for (const check of outside) reads.push({ name: check.name, ...(await heldCheckOf({ ctx: context, key, body, check, previous })) });
  return reads;
}

/**
 * The record for a head whose red checks are all ones the run cannot mend: the owners the held checks read, the fixes the board filed for the checks no ticket owns,
 * the checks red on the default branch that an earlier record at this head did not forget, and the note the card reads. PURE.
 * @param pr the pull request and its head, the outside checks, the record at this head, the readings of red on main, what the held checks read, and the board's fix tickets
 */
function notOursHead(pr: NotOursHeadPr): CheckHead {
  const { url, head, outside, known, reds, owners, unowned, reads, sameHead } = pr;
  const applied = known?.applied ?? [];
  const fixes = fixOwnersOf({ reads, url, unowned: Object.keys(unowned), applied });
  const filed = Object.fromEntries(Object.entries(fixes).flatMap(([name, fix]) => ("ticket" in fix ? [[name, fix.ticket]] : [])));
  const note = heldNote(outside.map(({ name }) => name), owners, fixes);
  const waiting = [...new Set([...(sameHead ? known?.waitingOnMain ?? [] : []), ...Object.keys(owners).filter((name) => reds.onMain.has(name))])].filter((name) => Object.hasOwn(owners, name));
  return {
    head, step: "not-ours", note, notOurs: owners, ...(waiting.length > 0 && { waitingOnMain: waiting }),
    ...(Object.keys(unowned).length > 0 && { unowned }), ...(Object.keys(filed).length > 0 && { fixes: filed }), ...(applied.length > 0 && { applied }),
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
function fixOwnersOf({ reads, url, unowned, applied }: OwnersFixInput): Record<string, FixOwner> {
  const repository = repositoryOfPull(url);
  if (reads === undefined || repository === null) return {};
  return Object.fromEntries(unowned.flatMap((name) => {
    const merged = reads.lastMerged(repository, name);
    const fix = reads.ownerOf(repository, name) ?? (merged === null || applied.includes(merged) ? null : { ticket: merged });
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
async function heldCheckOf({ ctx: context, key, body, check, previous }: HeldCheckInput): Promise<HeldRead> {
  const viaBody = ownerOfRed(key, body, []);
  if (viaBody !== null) return { owner: viaBody, lines: null };
  const owners = previous?.notOurs ?? {};
  const known = previous?.unowned?.[check.name] ?? null;
  const isAnsweredBefore = Object.hasOwn(owners, check.name) && (owners[check.name] !== null || known !== null || context.fixes === undefined);
  const before = owners[check.name] ?? null;
  const isStillOwned = liveOwner(context, before) === before;
  if (isAnsweredBefore && isStillOwned) return { owner: before, lines: known };
  const read = await readCheck(context, check);
  return { owner: liveOwner(context, ownerOfRed(key, "", read.refusals)), lines: read.lines.slice(-MAX_LINES) };
}

/**
 * An owner the error lines name, kept only while the board does not hold that ticket as settled (completed, canceled or a duplicate). A failing test's title names the ticket it was written for (`… (A11-211)`), and that
 * ticket was done long ago: held under it, the check got no fix ticket (A11-428 files one only for a check with no owner), and the hold was never let go, because a done ticket never merges again (A11-429). A ticket the
 * board does not hold is kept as named: the board cannot say it is done. A context built without the queue knows of no ticket as settled.
 * @param context the pool's context, which holds the queue
 * @param named the ticket the error lines name, or null
 */
function liveOwner(context: PoolContext, named: string | null): string | null {
  if (named === null) return null;
  const held = (context.store as PoolContext["store"] | undefined)?.get().entries.find((entry) => entry.ticket.key === named);
  return held !== undefined && SETTLED.has(held.trackerState ?? "") ? null : named;
}

