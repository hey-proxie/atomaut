// @ts-check
/**
 * Noticing that a clone's repository has moved (HEY-109): the board's own check, made in the background start reads, never a gate on a start.
 *
 * A TRANSFERRED REPOSITORY KEEPS ITS OLD NAME AS A REDIRECT, and a push to the old name is refused. After a11ign/agent-org moved to hey-proxie/atomaut the a11ign board kept starting agent-org tickets, and each did its hours of work and
 * failed its push. For each clone the board asks the code host what the repository named by the clone's origin is called now (`currentRepositoryName`, which follows the redirect). An answer that differs from the origin's own name
 * (ignoring case) is a transfer: the clone is held (`holds.ts`) with where it went, so a person can move its tickets to the board that owns it. An origin repointed at the new name releases the hold. A host that cannot be asked, or does
 * not answer, changes nothing. It is asked at most once an hour for each clone: a transfer is rare and the call is one REST read. THE ANSWER IS RECORDED, NEVER AWAITED BY A PASS (A11-364): `nextStarts` reads the hold from the queue.
 */
import { repositoryOfRemoteUrl } from "../../declared-clone.ts";
import { log, update } from "../pool-state.ts";
import type { PoolContext } from "../pool-context.ts";
import type { StartReadsState } from "../pool-start-reads.ts";
import type { OriginReader } from "../reviewer-port.ts";
import { holdRepo, holdWords, releaseRepo } from "./holds.ts";

/** How long an answer for a clone is kept before the code host is asked again. */
export const TRANSFER_CHECK_EVERY_MS = 60 * 60_000;

/** What the code host answered for a clone: the clone's key, the repository its origin names, and what the host calls it now (null when it could not say). */
type Answer = Readonly<{ clone: string; configured: string; current: string | null }>;

/** When each pool's clones were last asked about, by clone key: kept per pool (its `startReads`), so a second pool, or a test, does not borrow another's answers. */
const askedAt = new WeakMap<StartReadsState, Map<string, number>>();

/**
 * Ask the code host what each clone that is due names its repository now, and hold the clone whose origin names another, or release the hold of one whose origin names it again. A clone whose origin is unread or is not a GitHub
 * address, and a host that does not answer, change nothing. Returns once the answers are recorded.
 *
 * @param ctx the pool
 * @param remote the reader of the clones' origins, as `warmOrigins` answers it
 */
export async function checkTransfers(ctx: PoolContext, remote: OriginReader): Promise<void> {
  const due = clonesDueForTransferCheck(ctx);
  for (const clone of due) lastAsked(ctx).set(clone, ctx.now());
  await Promise.all(due.map((clone) => checkClone(ctx, clone, remote(ctx.settings.clones[clone]))));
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
  const current = (await ctx.codeHost.currentRepositoryName?.(configured)) ?? null;
  recordAnswer(ctx, { clone, configured, current });
}

/**
 * Record what the code host answered: a hold for a different name, a release for the same one, nothing for none.
 *
 * @param ctx the pool
 * @param answer the clone, the name its origin carries, and the name the host gave
 */
function recordAnswer(ctx: PoolContext, answer: Answer): void {
  if (answer.current === null) return;
  if (answer.current.toLowerCase() === answer.configured.toLowerCase()) return releaseTransfer(ctx, answer);
  holdTransfer(ctx, answer);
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
