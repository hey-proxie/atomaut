// @ts-check
/**
 * Noticing that a clone's repository has moved (HEY-109): the board's own check, made in the background start reads, never a gate on a start.
 *
 * A TRANSFERRED REPOSITORY KEEPS ITS OLD NAME AS A REDIRECT, and a push to the old name is refused. After a11ign/agent-org moved to hey-proxie/atomaut the a11ign board kept starting atomaut tickets, and each did its hours of work and
 * failed its push. For each clone the board asks the code host what the repository named by the clone's origin is called now (`currentRepositoryName`, which follows the redirect). An answer that differs from the origin's own name
 * (ignoring case) is a transfer: the clone is held (`holds.ts`) with where it went, so a person can move its tickets to the board that owns it. An origin repointed at the new name releases the hold. A host that cannot be asked, or does
 * not answer, changes nothing. It is asked at most once an hour for each clone: a transfer is rare and the call is one REST read. THE ANSWER IS RECORDED, NEVER AWAITED BY A PASS (A11-364): `nextStarts` reads the hold from the queue.
 *
 * A MOVE IS RECORDED AS WELL AS A HOLD, AND OUTLIVES THE HOLD (HEY-152). The hold is about starting runs and clears once the origin is repointed. The move (`queue.repoMoves`, `repo-moves/moves.ts`) is about identity: a run that recorded a pull request under
 * the old name must still be found when the code host lists it under the new one, which is as true after the repointing as before it, so nothing here clears a move. A clone whose origin was repointed before the board ever saw the old name
 * would never teach it, so each repository that a pull request held on the queue names, and that no clone's origin names, is asked about too, at most once an hour. It records a move and holds nothing, for no clone stands behind it.
 * Once the answers are recorded, `applyMoves` (`repo-moves/apply.ts`) rewrites the old addresses the board still keeps.
 */
import { repositoryOfRemoteUrl } from "../../project/declared-clone.ts";
import { log, update } from "../pool/pool-state.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { StartReadsState } from "../pool-start/pool-start-reads.ts";
import type { OriginReader } from "../reviewer-port/reviewer-port.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { repositorySlugOf } from "../board-view/pull-url.ts";
import { applyMoves } from "../repo-moves/apply.ts";
import { forgetMove, recordMove } from "../repo-moves/moves.ts";
import { holdRepo, holdWords, releaseRepo } from "./holds.ts";
import { checkPushAccess, noteRepositoryName } from "./push-access.ts";

/** How long an answer for a clone is kept before the code host is asked again. */
export const TRANSFER_CHECK_EVERY_MS = 60 * 60_000;

/** What the code host answered for a clone: the clone's key, the repository its origin names, and what the host calls it now (null when it could not say). */
type Answer = Readonly<{ clone: string; configured: string; current: string | null }>;

/** When each pool's clones were last asked about, by clone key, and each repository a held pull request names, by `repo:<owner/name>`: kept per pool (its `startReads`), so a second pool, or a test, does not borrow another's answers. */
const askedAt = new WeakMap<StartReadsState, Map<string, number>>();

/** The repositories each pool's clones' origins named when last read, by clone key, lower-cased: a repository a clone names is asked about with the clone, and not a second time for its pull requests. */
const originsOf = new WeakMap<StartReadsState, Map<string, string>>();

/** The key {@link askedAt} keeps the last question about the repository `slug` under. */
const askedKey = (slug: string): string => `repo:${slug}`;

/**
 * Ask the code host what each clone that is due names its repository now, and hold the clone whose origin names another, or release the hold of one whose origin names it again. A clone whose origin is unread or is not a GitHub
 * address, and a host that does not answer, change nothing. The same read then asks whether the board can push where it and its queued runs work (HEY-392, `push-access.ts`). Returns once the answers are recorded.
 *
 * @param ctx the pool
 * @param remote the reader of the clones' origins, as `warmOrigins` answers it
 */
export async function checkTransfers(ctx: PoolContext, remote: OriginReader): Promise<void> {
  const due = clonesDueForTransferCheck(ctx);
  for (const clone of due) lastAsked(ctx).set(clone, ctx.now());
  await Promise.all(due.map((clone) => checkClone(ctx, clone, remote(ctx.settings.clones[clone]))));
  await checkRepositories(ctx);
  await checkPushAccess(ctx, remote);
  applyMoves(ctx);
}

/**
 * Ask the code host about each repository a held pull request names that is due, which is judged after the clones were asked: they record the names their origins carry, and a repository one of them names was asked with it.
 *
 * @param ctx the pool
 */
async function checkRepositories(ctx: PoolContext): Promise<void> {
  const named = repositoriesDueForMoveCheck(ctx);
  for (const slug of named) lastAsked(ctx).set(askedKey(slug), ctx.now());
  await Promise.allSettled(named.map((slug) => checkRepository(ctx, slug)));
}

/**
 * The clones of the pool whose repository was last asked about an hour ago or more, or never: the keys {@link checkTransfers} would ask the code host about now. Empty for a code host that cannot be asked.
 *
 * @param ctx the pool
 */
export function clonesDueForTransferCheck(ctx: PoolContext): string[] {
  if (ctx.codeHost.currentRepositoryName === undefined) return [];
  const asked = lastAsked(ctx);
  return Object.keys(ctx.settings.clones).filter((clone) => ctx.now() - (asked.get(clone) ?? -Infinity) >= TRANSFER_CHECK_EVERY_MS);
}

/**
 * The repositories that a pull request held on the queue names, that no clone's origin is known to name and the board holds no move for, and that were last asked about an hour ago or more, or never: the `owner/name`s
 * (lower-cased) {@link checkTransfers} would ask the code host about now, after the clones. Empty for a code host that cannot be asked.
 *
 * @param ctx the pool
 */
export function repositoriesDueForMoveCheck(ctx: PoolContext): string[] {
  if (ctx.codeHost.currentRepositoryName === undefined) return [];
  const { entries, repoMoves } = ctx.store.get();
  const asked = lastAsked(ctx);
  const origins = new Set(originsKept(ctx).values());
  const named = new Set(entries.flatMap((entry) => pullsOf(entry).map((pull) => repositorySlugOf(pull.url)?.toLowerCase())).filter((slug): slug is string => slug !== undefined));
  return [...named].filter((slug) => !origins.has(slug) && !Object.hasOwn(repoMoves ?? {}, slug) && ctx.now() - (asked.get(askedKey(slug)) ?? -Infinity) >= TRANSFER_CHECK_EVERY_MS);
}

/**
 * The pool's record of the names its clones' origins carry.
 *
 * @param ctx the pool
 */
function originsKept(ctx: PoolContext): Map<string, string> {
  const kept = originsOf.get(ctx.startReads) ?? new Map<string, string>();
  originsOf.set(ctx.startReads, kept);
  return kept;
}

/**
 * The pool's record of when each clone was asked about.
 *
 * @param ctx the pool
 */
function lastAsked(ctx: PoolContext): Map<string, number> {
  const kept = askedAt.get(ctx.startReads) ?? new Map<string, number>();
  askedAt.set(ctx.startReads, kept);
  return kept;
}

/**
 * Ask the code host about one clone, from the origin it was read to have, and record the answer.
 *
 * @param ctx the pool
 * @param clone the clone's key
 * @param origin the clone's `origin` URL, or undefined when it could not be read
 */
async function checkClone(ctx: PoolContext, clone: string, origin: string | undefined): Promise<void> {
  const configured = origin === undefined ? undefined : repositoryOfRemoteUrl(origin);
  if (configured === undefined) return;
  originsKept(ctx).set(clone, configured.toLowerCase());
  const current = (await ctx.codeHost.currentRepositoryName?.(configured)) ?? null;
  noteRepositoryName(ctx, configured, current);
  recordAnswer(ctx, { clone, configured, current });
}

/**
 * Ask the code host what a repository that a held pull request names, and no clone's origin does, is called now, and record the move when it differs. No hold: no clone stands behind it.
 *
 * @param ctx the pool
 * @param slug the repository's `owner/name`, lower-cased
 */
async function checkRepository(ctx: PoolContext, slug: string): Promise<void> {
  const current = (await ctx.codeHost.currentRepositoryName?.(slug)) ?? null;
  if (current !== null) learnMove(ctx, slug, current);
}

/**
 * Record what the code host answered: a hold and a move for a different name, a release for the same one, nothing for none.
 *
 * @param ctx the pool
 * @param answer the clone, the name its origin carries, and the name the host gave
 */
function recordAnswer(ctx: PoolContext, answer: Answer): void {
  if (answer.current === null) return;
  if (answer.current.toLowerCase() === answer.configured.toLowerCase()) return forgetStaleMoveAndRelease(ctx, answer);
  learnMove(ctx, answer.configured, answer.current);
  holdTransfer(ctx, answer);
}

/**
 * The code host says the name the clone's origin carries is a repository of its own: a redirect would have answered the name it moved to. So the move recorded for that name is forgotten, and the clone's transfer hold is released.
 *
 * @param ctx the pool
 * @param answer what the host answered
 */
function forgetStaleMoveAndRelease(ctx: PoolContext, answer: Answer): void {
  const before = ctx.store.get();
  const after = forgetMove(before, answer.configured);
  if (after !== before) {
    update(ctx, () => after);
    log(`${answer.configured} is a repository of its own again, so it no longer stands for ${before.repoMoves?.[answer.configured.toLowerCase()]}`);
  }
  releaseTransfer(ctx, answer);
}

/**
 * Record that `from` is called `to` now, and say so in the log when that is new.
 *
 * @param ctx the pool
 * @param from the name that was asked about
 * @param to the name the code host gave
 */
function learnMove(ctx: PoolContext, from: string, to: string): void {
  const before = ctx.store.get();
  const after = recordMove(before, from, to);
  if (after === before) return;
  update(ctx, () => after);
  log(`${from} is called ${to} now; the pull requests held under the old name are found under the new one`);
}

/**
 * Release the clone's transfer hold, which its origin no longer stands behind; a hold of another kind is a passing push check's to clear.
 *
 * @param ctx the pool
 * @param answer what the host answered
 */
function releaseTransfer(ctx: PoolContext, answer: Answer): void {
  const { clone, configured } = answer;
  if (ctx.store.get().repoHolds?.[clone]?.kind !== "transfer") return;
  update(ctx, (queue) => releaseRepo(queue, clone));
  log(`${clone}: its origin ${configured} is the repository's name again, so it is no longer held`);
}

/**
 * Hold the clone whose origin names a repository that moved, and say where it went in the log when that is new.
 *
 * @param ctx the pool
 * @param answer what the host answered
 */
function holdTransfer(ctx: PoolContext, answer: Answer): void {
  const { clone, configured, current } = answer;
  const hold = { kind: "transfer" as const, reason: `${configured} now redirects to ${current}`, since: ctx.now(), configured, movedTo: current ?? undefined };
  const standing = ctx.store.get().repoHolds?.[clone];
  update(ctx, (queue) => holdRepo(queue, clone, hold));
  if (standing?.configured !== configured || standing.movedTo !== current) log(`${clone}: its origin ${configured} now redirects to ${current}; held (${holdWords(clone, hold)})`);
}
