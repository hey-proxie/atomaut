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
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, update } from "../pool/pool-state.ts";
import type { StartReadsState } from "../pool-start/pool-start-reads.types.ts";
import type { Entry, RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";
import type { OriginReader } from "../reviewer-port/reviewer-port.types.ts";
import { archivedOf, readArchiveOf } from "./archive-state.ts";
import { holdRepository, holdWords, isExemptFromHolds, releaseRepository, reposOfEntry, transferHold } from "./holds.ts";
import { clonesInForce, isCloneGone } from "./live-clones.ts";
import type { Heard, NameReading, Reading } from "./push-access.types.ts";

/** How long a yes or a no is kept before the code host is asked again. */
export const PUSH_CHECK_EVERY_MS = 60 * 60_000;

/** How long before a question that could not be asked is asked again. */
export const PUSH_CHECK_RETRY_MS = 10 * 60_000;

/** An `owner/name`. */
const SLUG = /^[\w.-]+\/[\w.-]+$/;

/** How long a name the transfer check just read is used here: the two questions are one read's. */
const NAME_FRESH_MS = 60_000;

/** The names the transfer check last read for each pool, by the `owner/name` it asked about, lower-cased. */
const named = new WeakMap<StartReadsState, Map<string, NameReading>>();

/** What each pool last heard, by the key `reposOfEntry` names the repository. */
const readings = new WeakMap<StartReadsState, Map<string, Reading>>();

/**
 * The repositories {@link checkPushAccess} would ask the code host about now.
 *
 * @param context the pool
 */
export const repositoriesDueForPushCheck = (context: PoolContext): string[] => (context.codeHost.canPushTo === undefined ? [] : watched(context).filter((repository) => isAskable(context, repository) && isDue(context, repository)));

/**
 * The repositories the board keeps an answer for: every clone, what its queued runs work in, and what it holds for access.
 *
 * @param context the pool
 */
function watched(context: PoolContext): readonly string[] {
  const { entries, repoHolds: repositoryHolds = {} } = context.store.get();
  const queued = entries.filter((entry) => entry.phase === "queued" && !isExemptFromHolds(entry)).flatMap(reposOfEntry);
  const held = Object.entries(repositoryHolds).filter(([, hold]) => hold.kind === "access").map(([repository]) => repository);
  return [...new Set([...Object.keys(clonesInForce(context)), ...queued, ...held])];
}

/**
 * Whether `repo` can be asked about: a host that answers both questions, and a clone of it, or for an `owner/name` any clone to ask from.
 *
 * @param context the pool
 * @param repository a clone key or an `owner/name`
 */
function isAskable(context: PoolContext, repository: string): boolean {
  const { codeHost } = context;
  if (codeHost.canPushTo === undefined || codeHost.currentRepositoryName === undefined) return false;
  const clones = clonesInForce(context);
  return Object.hasOwn(clones, repository) || (SLUG.test(repository) && Object.keys(clones).length > 0);
}

/**
 * Whether the last answer about `repo` is missing or too old to keep.
 *
 * @param context the pool
 * @param repository a clone key or an `owner/name`
 */
function isDue(context: PoolContext, repository: string): boolean {
  const last = heardBy(context).get(repository);
  return last === undefined || context.now() - last.at >= (last.answer === null ? PUSH_CHECK_RETRY_MS : PUSH_CHECK_EVERY_MS);
}

/**
 * The pool's record of what it heard.
 *
 * @param context the pool
 */
function heardBy(context: PoolContext): Map<string, Reading> {
  const kept = readings.get(context.startReads) ?? new Map<string, Reading>();
  readings.set(context.startReads, kept);
  return kept;
}

/**
 * Whether the run waits for the first answer about one of its repositories. A talk session, a planning run and the planner's round push nothing and do not wait.
 *
 * @param context the pool
 * @param entry the run
 */
export const isAwaitingPushAnswer = (context: PoolContext, entry: Entry): boolean =>
  context.codeHost.canPushTo !== undefined && !isExemptFromHolds(entry) && reposOfEntry(entry).some((repository) => isAskable(context, repository) && !heardBy(context).has(repository));

/**
 * Whether any queued run waits for a first answer.
 *
 * @param context the pool
 */
export const isAnyRunAwaitingPushAnswer = (context: PoolContext): boolean => context.store.get().entries.some((entry) => entry.phase === "queued" && isAwaitingPushAnswer(context, entry));

/**
 * Whether this process read within the last hour that the board cannot push to `repo`: a hold kept from before a restart is not enough to move a ticket on.
 *
 * @param context the pool
 * @param repository the held key
 */
export function isRefusalFresh(context: PoolContext, repository: string): boolean {
  const last = heardBy(context).get(repository);
  return last?.answer === false && context.now() - last.at < PUSH_CHECK_EVERY_MS;
}

/**
 * Forget when `repository` was asked about and what was heard, so a line put back in the host file is asked about at once.
 *
 * @param context the pool
 * @param repository the clone key that left the host file
 */
export function forgetPushAnswer(context: PoolContext, repository: string): void {
  heardBy(context).delete(repository);
}

/**
 * Ask the code host about every repository that is due, and hold or release each by its answer.
 *
 * @param context the pool
 * @param remote the reader of the clones' origins
 */
export async function checkPushAccess(context: PoolContext, remote: OriginReader): Promise<void> {
  releaseUnaskable(context);
  await Promise.all(repositoriesDueForPushCheck(context).map((repository) => checkRepository(context, repository, remote)));
}

/**
 * Release an access hold nothing can ask about again, such as that of a clone taken out of the host file: it would otherwise stand for good.
 *
 * @param context the pool
 */
function releaseUnaskable(context: PoolContext): void {
  const holds = Object.entries(context.store.get().repoHolds ?? {});
  const forgotten = holds.filter(([repository, hold]) => hold.kind === "access" && !isAskable(context, repository));
  for (const [repository] of forgotten) releaseForgotten(context, repository);
}

/**
 * Release the hold on `repo`, and say why.
 *
 * @param context the pool
 * @param repository the held key
 */
function releaseForgotten(context: PoolContext, repository: string): void {
  update(context, (queue) => releaseRepository(queue, repository));
  log(`${repository}: the board can no longer ask whether it can push there, so it is no longer held for that`);
}

/**
 * Ask about one repository and record the answer. The answer for a clone whose line left the host file while the question was out is dropped (HEY-705).
 * A refusal whose archive read got no answer counts as not answered: it is asked again soon and moves no ticket, since an archived repository's tickets are not moved.
 *
 * @param context the pool
 * @param repository a clone key or an `owner/name`
 * @param remote the reader of the clones' origins
 */
async function checkRepository(context: PoolContext, repository: string, remote: OriginReader): Promise<void> {
  const heard = await askOrNull(context, repository, remote);
  if (isCloneGone(context, repository)) return;
  heardBy(context).set(repository, { at: context.now(), answer: heard === null || heard.archive === "unanswered" ? null : heard.can });
  if (heard?.can === false) hold(context, repository, heard);
  if (heard?.can === true) release(context, repository, heard);
}

/**
 * What the host says of `repository`, or null when it could not be asked, which the log says.
 *
 * @param context the pool
 * @param repository a clone key or an `owner/name`
 * @param remote the reader of the clones' origins
 */
async function askOrNull(context: PoolContext, repository: string, remote: OriginReader): Promise<Heard | null> {
  try {
    return await ask(context, repository, remote);
  } catch (error) {
    log(`${repository}: whether the board can push there could not be asked (${String((error as Error)?.message ?? error).split("\n", 1)[0]})`);
    return null;
  }
}

/**
 * What the host says of `repo`, or null when it could not be asked.
 *
 * @param context the pool
 * @param repository a clone key or an `owner/name`
 * @param remote the reader of the clones' origins
 */
async function ask(context: PoolContext, repository: string, remote: OriginReader): Promise<Heard | null> {
  const clones = clonesInForce(context);
  const isCloned = Object.hasOwn(clones, repository);
  const checkout = isCloned ? clones[repository] : Object.values(clones)[0];
  const origin = remote(checkout) ?? "";
  const configured = isCloned ? repositoryOfRemoteUrl(origin) : repository;
  if (configured === undefined) return null;
  const current = await currentNameOf(context, configured);
  if (current === null) return null;
  const can = (await context.codeHost.canPushTo?.(current, { checkout, origin })) ?? null;
  return can === null ? null : { configured, current, can, archive: can ? undefined : await readArchiveOf(context, current) };
}

/**
 * The name the repository moved to, or undefined when it has not. PURE.
 *
 * @param heard what the host said
 */
const movedOf = (heard: Heard): string | undefined => (heard.current.toLowerCase() === heard.configured.toLowerCase() ? undefined : heard.current);

/**
 * Hold `repo`, and say so in the log when the hold is new, or the repository moved, or it became archived or stopped being so.
 *
 * @param context the pool
 * @param repository the key to hold
 * @param heard what the host said
 */
function hold(context: PoolContext, repository: string, heard: Heard): void {
  const movedTo = movedOf(heard);
  const standing = context.store.get().repoHolds?.[repository];
  const archived = archivedOf(heard.archive, standing);
  const next: RepositoryHold = { kind: "access", reason: `no push access to ${heard.current}`, since: context.now(), configured: heard.configured, ...(movedTo !== undefined && { movedTo }), ...(archived !== undefined && { archived }) };
  update(context, (queue) => holdRepository(queue, repository, next));
  const isNews = standing?.kind !== "access" || standing.movedTo !== movedTo || (standing.archived === undefined) !== (archived === undefined);
  if (isNews) log(holdWords(repository, next));
}

/**
 * Release the access hold on `repo`, and put back what still holds it.
 *
 * @param context the pool
 * @param repository the held key
 * @param heard what the host said
 */
function release(context: PoolContext, repository: string, heard: Heard): void {
  const standing = context.store.get().repoHolds?.[repository];
  if (standing?.kind !== "access") return;
  const still = [standing.under, redirectHold(context, repository, heard)].filter((each): each is RepositoryHold => each !== undefined);
  update(context, (queue) => {
    let next = releaseRepository(queue, repository);
    for (const each of still) next = holdRepository(next, repository, each);
    return next;
  });
  log(`${repository}: the board can push to ${heard.current}, so it is no longer held for that`);
}

/**
 * The transfer hold of a clone whose origin still redirects, held at once, as the transfer check would have held it; undefined when none stands.
 *
 * @param context the pool
 * @param repository the held key
 * @param heard what the host said
 */
function redirectHold(context: PoolContext, repository: string, heard: Heard): RepositoryHold | undefined {
  const movedTo = movedOf(heard);
  if (movedTo === undefined || !Object.hasOwn(clonesInForce(context), repository)) return undefined;
  return transferHold(heard.configured, movedTo, context.now());
}

/**
 * Keep what the host just said `configured` is called now, so the push question of the same read does not ask again.
 *
 * @param context the pool
 * @param configured the `owner/name` that was asked about
 * @param current the name the host gave, or null when it could not say
 */
export function noteRepositoryName(context: PoolContext, configured: string, current: string | null): void {
  const kept = named.get(context.startReads) ?? new Map<string, NameReading>();
  named.set(context.startReads, kept);
  kept.set(configured.toLowerCase(), { at: context.now(), current });
}

/**
 * The name `configured` has now: the one just read, else asked.
 *
 * @param context the pool
 * @param configured the `owner/name` to ask about
 */
async function currentNameOf(context: PoolContext, configured: string): Promise<string | null> {
  const last = named.get(context.startReads)?.get(configured.toLowerCase());
  if (last !== undefined && context.now() - last.at < NAME_FRESH_MS) return last.current;
  return (await context.codeHost.currentRepositoryName?.(configured)) ?? null;
}
