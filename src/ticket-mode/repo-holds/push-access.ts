// @ts-check
/**
 * HEY-392: asking the code host, before a run starts, whether the board can push where it works.
 *
 * A board started a ticket whose repository it could not push to, and the run found out at its push, 83 minutes later (A11-345). The access was missing by design, so no answer from a person could help.
 *
 * WHAT IS ASKED: every clone, and every repository a queued run is known to work in (`reposOfEntry`), one written as `owner/name` with no clone here included. It is asked under the name the host answers with, after a redirect.
 * A `true` or `false` is kept for an hour; a `null` ("could not ask") changes no hold and is asked again after ten minutes. A `true` never releases a `push` hold: a dry run does not test branch rules.
 *
 * ONLY THE FIRST ANSWER IS WAITED FOR ({@link isAwaitingPushAnswer}). After it, starts are decided from the holds on the queue.
 */
import { repositoryOfRemoteUrl } from "../../project/declared-clone.ts";
import { log, update } from "../pool/pool-state.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { StartReadsState } from "../pool-start/pool-start-reads.ts";
import type { Entry, RepoHold } from "../queue/queue-entries-and-outcomes.ts";
import type { OriginReader } from "../reviewer-port/reviewer-port.ts";
import { holdRepo, holdWords, isExemptFromHolds, releaseRepo, reposOfEntry } from "./holds.ts";

/** How long a yes or a no is kept before the code host is asked again. */
export const PUSH_CHECK_EVERY_MS = 60 * 60_000;

/** How long before a question that could not be asked is asked again. */
export const PUSH_CHECK_RETRY_MS = 10 * 60_000;

/** An `owner/name`. */
const SLUG = /^[\w.-]+\/[\w.-]+$/;

/** What was last heard of a repository: when, and the answer. */
type Reading = Readonly<{ at: number; answer: boolean | null }>;

/** What the host said of one repository: the name asked about, the name it has now, and whether the board can push there. */
type Heard = Readonly<{ configured: string; current: string; can: boolean }>;

/** How long a name the transfer check just read is used here: the two questions are one read's. */
const NAME_FRESH_MS = 60_000;

/** The names the transfer check last read for each pool, by the `owner/name` it asked about, lower-cased. */
const named = new WeakMap<StartReadsState, Map<string, Readonly<{ at: number; current: string | null }>>>();

/** What each pool last heard, by the key `reposOfEntry` names the repository. */
const readings = new WeakMap<StartReadsState, Map<string, Reading>>();

/**
 * The repositories {@link checkPushAccess} would ask the code host about now.
 *
 * @param ctx the pool
 */
export const repositoriesDueForPushCheck = (ctx: PoolContext): string[] => (ctx.codeHost.canPushTo === undefined ? [] : watched(ctx).filter((repo) => isAskable(ctx, repo) && isDue(ctx, repo)));

/**
 * The repositories the board keeps an answer for: every clone, what its queued runs work in, and what it holds for access.
 *
 * @param ctx the pool
 */
function watched(ctx: PoolContext): readonly string[] {
  const { entries, repoHolds } = ctx.store.get();
  const queued = entries.filter((entry) => entry.phase === "queued" && !isExemptFromHolds(entry)).flatMap(reposOfEntry);
  const held = Object.entries(repoHolds ?? {}).filter(([, hold]) => hold.kind === "access").map(([repo]) => repo);
  return [...new Set([...Object.keys(ctx.settings.clones), ...queued, ...held])];
}

/**
 * Whether `repo` can be asked about: a host that answers both questions, and a clone of it, or for an `owner/name` any clone to ask from.
 *
 * @param ctx the pool
 * @param repo a clone key or an `owner/name`
 */
function isAskable(ctx: PoolContext, repo: string): boolean {
  const { codeHost, settings: { clones } } = ctx;
  if (codeHost.canPushTo === undefined || codeHost.currentRepositoryName === undefined) return false;
  return Object.hasOwn(clones, repo) || (SLUG.test(repo) && Object.keys(clones).length > 0);
}

/**
 * Whether the last answer about `repo` is missing or too old to keep.
 *
 * @param ctx the pool
 * @param repo a clone key or an `owner/name`
 */
function isDue(ctx: PoolContext, repo: string): boolean {
  const last = heardBy(ctx).get(repo);
  return last === undefined || ctx.now() - last.at >= (last.answer === null ? PUSH_CHECK_RETRY_MS : PUSH_CHECK_EVERY_MS);
}

/**
 * The pool's record of what it heard.
 *
 * @param ctx the pool
 */
function heardBy(ctx: PoolContext): Map<string, Reading> {
  const kept = readings.get(ctx.startReads) ?? new Map<string, Reading>();
  readings.set(ctx.startReads, kept);
  return kept;
}

/**
 * Whether the run waits for the first answer about one of its repositories. A talk session, a planning run and the planner's round push nothing and do not wait.
 *
 * @param ctx the pool
 * @param entry the run
 */
export const isAwaitingPushAnswer = (ctx: PoolContext, entry: Entry): boolean =>
  ctx.codeHost.canPushTo !== undefined && !isExemptFromHolds(entry) && reposOfEntry(entry).some((repo) => isAskable(ctx, repo) && !heardBy(ctx).has(repo));

/**
 * Whether any queued run waits for a first answer.
 *
 * @param ctx the pool
 */
export const isAnyRunAwaitingPushAnswer = (ctx: PoolContext): boolean => ctx.store.get().entries.some((entry) => entry.phase === "queued" && isAwaitingPushAnswer(ctx, entry));

/**
 * Whether this process read within the last hour that the board cannot push to `repo`: a hold kept from before a restart is not enough to move a ticket on.
 *
 * @param ctx the pool
 * @param repo the held key
 */
export function isRefusalFresh(ctx: PoolContext, repo: string): boolean {
  const last = heardBy(ctx).get(repo);
  return last?.answer === false && ctx.now() - last.at < PUSH_CHECK_EVERY_MS;
}

/**
 * Ask the code host about every repository that is due, and hold or release each by its answer.
 *
 * @param ctx the pool
 * @param remote the reader of the clones' origins
 */
export async function checkPushAccess(ctx: PoolContext, remote: OriginReader): Promise<void> {
  releaseUnaskable(ctx);
  await Promise.all(repositoriesDueForPushCheck(ctx).map((repo) => checkRepository(ctx, repo, remote)));
}

/**
 * Release an access hold nothing can ask about again, such as that of a clone taken out of the host file: it would otherwise stand for good.
 *
 * @param ctx the pool
 */
function releaseUnaskable(ctx: PoolContext): void {
  const holds = Object.entries(ctx.store.get().repoHolds ?? {});
  for (const [repo] of holds.filter(([repo, hold]) => hold.kind === "access" && !isAskable(ctx, repo))) releaseForgotten(ctx, repo);
}

/**
 * Release the hold on `repo`, and say why.
 *
 * @param ctx the pool
 * @param repo the held key
 */
function releaseForgotten(ctx: PoolContext, repo: string): void {
  update(ctx, (queue) => releaseRepo(queue, repo));
  log(`${repo}: the board can no longer ask whether it can push there, so it is no longer held for that`);
}

/**
 * Ask about one repository and record the answer.
 *
 * @param ctx the pool
 * @param repo a clone key or an `owner/name`
 * @param remote the reader of the clones' origins
 */
async function checkRepository(ctx: PoolContext, repo: string, remote: OriginReader): Promise<void> {
  const heard = await ask(ctx, repo, remote).catch((err) => {
    log(`${repo}: whether the board can push there could not be asked (${String((err as Error)?.message ?? err).split("\n")[0]})`);
    return null;
  });
  heardBy(ctx).set(repo, { at: ctx.now(), answer: heard?.can ?? null });
  if (heard?.can === false) hold(ctx, repo, heard);
  if (heard?.can === true) release(ctx, repo, heard);
}

/**
 * What the host says of `repo`, or null when it could not be asked.
 *
 * @param ctx the pool
 * @param repo a clone key or an `owner/name`
 * @param remote the reader of the clones' origins
 */
async function ask(ctx: PoolContext, repo: string, remote: OriginReader): Promise<Heard | null> {
  const { codeHost, settings: { clones } } = ctx;
  const isCloned = Object.hasOwn(clones, repo);
  const checkout = isCloned ? clones[repo] : Object.values(clones)[0];
  const origin = remote(checkout) ?? "";
  const configured = isCloned ? repositoryOfRemoteUrl(origin) : repo;
  if (configured === undefined) return null;
  const current = await currentNameOf(ctx, configured);
  if (current === null) return null;
  const can = (await codeHost.canPushTo?.(current, { checkout, origin })) ?? null;
  return can === null ? null : { configured, current, can };
}

/**
 * The name the repository moved to, or undefined when it has not. PURE.
 *
 * @param heard what the host said
 */
const movedOf = (heard: Heard): string | undefined => (heard.current.toLowerCase() === heard.configured.toLowerCase() ? undefined : heard.current);

/**
 * Hold `repo`, and say so in the log when that is new.
 *
 * @param ctx the pool
 * @param repo the key to hold
 * @param heard what the host said
 */
function hold(ctx: PoolContext, repo: string, heard: Heard): void {
  const movedTo = movedOf(heard);
  const next: RepoHold = { kind: "access", reason: `no push access to ${heard.current}`, since: ctx.now(), configured: heard.configured, ...(movedTo === undefined ? {} : { movedTo }) };
  const standing = ctx.store.get().repoHolds?.[repo];
  update(ctx, (queue) => holdRepo(queue, repo, next));
  if (standing?.kind !== "access" || standing.movedTo !== movedTo) log(holdWords(repo, next));
}

/**
 * Release the access hold on `repo`, and put back what still holds it.
 *
 * @param ctx the pool
 * @param repo the held key
 * @param heard what the host said
 */
function release(ctx: PoolContext, repo: string, heard: Heard): void {
  const standing = ctx.store.get().repoHolds?.[repo];
  if (standing?.kind !== "access") return;
  const still = [standing.under, redirectHold(ctx, repo, heard)].filter((each): each is RepoHold => each !== undefined);
  update(ctx, (queue) => still.reduce((held, each) => holdRepo(held, repo, each), releaseRepo(queue, repo)));
  log(`${repo}: the board can push to ${heard.current}, so it is no longer held for that`);
}

/**
 * The transfer hold of a clone whose origin still redirects, held at once, as the transfer check would have held it; undefined when none stands.
 *
 * @param ctx the pool
 * @param repo the held key
 * @param heard what the host said
 */
function redirectHold(ctx: PoolContext, repo: string, heard: Heard): RepoHold | undefined {
  const movedTo = movedOf(heard);
  if (movedTo === undefined || !Object.hasOwn(ctx.settings.clones, repo)) return undefined;
  return { kind: "transfer", reason: `${heard.configured} now redirects to ${movedTo}`, since: ctx.now(), configured: heard.configured, movedTo };
}

/**
 * Keep what the host just said `configured` is called now, so the push question of the same read does not ask again.
 *
 * @param ctx the pool
 * @param configured the `owner/name` that was asked about
 * @param current the name the host gave, or null when it could not say
 */
export function noteRepositoryName(ctx: PoolContext, configured: string, current: string | null): void {
  const kept = named.get(ctx.startReads) ?? new Map<string, Readonly<{ at: number; current: string | null }>>();
  named.set(ctx.startReads, kept);
  kept.set(configured.toLowerCase(), { at: ctx.now(), current });
}

/**
 * The name `configured` has now: the one just read, else asked.
 *
 * @param ctx the pool
 * @param configured the `owner/name` to ask about
 */
async function currentNameOf(ctx: PoolContext, configured: string): Promise<string | null> {
  const last = named.get(ctx.startReads)?.get(configured.toLowerCase());
  if (last !== undefined && ctx.now() - last.at < NAME_FRESH_MS) return last.current;
  return (await ctx.codeHost.currentRepositoryName?.(configured)) ?? null;
}
