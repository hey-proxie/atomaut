// @ts-check
/** Lists the files of a real conflict in the repository's clone, then decides it: a round, the cap, or held for a person. */
import { cloneOfRepository } from "../../../project/declared-clone.ts";
import { doesResumeOnConflict } from "../../board-view/pull-status-and-notes/pull-watch.ts";
import { parsePull, repositorySlugOf } from "../../board-view/pull-url.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf } from "../../pool/pool-state.ts";
import { underWay } from "../../pool/work-under-way.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { find } from "../../queue/queue-entries-and-outcomes.ts";
import { isConflictRoundLeft as conflictRoundLeft } from "../../queue/rounds/queue-conflict-rounds.ts";
import { keptOriginOf } from "../../reviewer-port/reviewer-port/clone-repositories.ts";
import { listedWithin } from "../pool-base-merge-listing.ts";
import { rememberBase } from "./base-record.ts";
import type { ConflictListing, DecideAfterListingInput, DecideRoundInput, ExecFailure, HeadedPull, Listing, ListingPlace } from "./conflict-decision.types.ts";
import { doesOwnPull } from "./run-standing.ts";

/**
 * {@link listThenDecide}, boxed: null when the conflict was decided at once.
 * @param context the pool's context
 * @param entry the run
 * @param pull the conflicting pull request, at its head
 */
export function conflictListingOf(context: PoolContext, entry: Entry, pull: HeadedPull): ConflictListing | null {
  const settled = listThenDecide(context, entry, pull);
  return settled === null ? null : { settled: underWay(context, `${entry.ticket.key}: the settling of a base merge of ${pull.url}`, settled) };
}

/**
 * Read the files of the conflict the host reported at `head`, then decide ({@link decideRound}). The record says `listing` meanwhile, so no sweep acts on the pull request, and no conflict line is given for it, until the files are known.
 * With no clone to list them in there is nothing to wait for: it is decided at once, and null is returned.
 * @param context the pool's context
 * @param entry the run
 * @param pull the conflicting pull request, at its head
 */
function listThenDecide(context: PoolContext, entry: Entry, pull: HeadedPull): Promise<void> | null {
  const { url, read } = pull;
  const place = listingPlace(context, url, read.base);
  if (place === null) {
    decideRound({ ctx: context, entry, pull, listing: {} });
    return null;
  }
  context.baseMerges.set(url, { head: read.head, step: "listing" });
  return decideAfterListing({ context, entry, pull, place });
}

/**
 * Waits for the files of the conflict at `given.pull`, listed in `given.place` (or until the listing runs out of time), then decides it ({@link decideRound}).
 * @param given the pool's context, the run, the conflicting pull request and where its files are listed
 * @param given.context the pool's context
 * @param given.entry the run
 * @param given.pull the conflicting pull request, at its head
 * @param given.place where the files are listed
 */
async function decideAfterListing({ context, entry, pull, place }: Readonly<DecideAfterListingInput>): Promise<void> {
  const files = await listedWithin(context.listingMs, conflictFilesOf(context, place, pull.read.head));
  decideRound({ ctx: context, entry, pull, listing: files });
}

/**
 * A real conflict's decision, once its files are known (or known to be unlistable): a round when the run has one left, and the cap otherwise. A finished run's own pull request that the board starts no round for, since the run is a person's (a run handed
 * back is not woken for a conflict, {@link doesResumeOnConflict}), is `held`: its card says the conflict, and its Respond carries it.
 * @param given the run, the conflicting pull request at its head, and the listing of its conflict's files
 * @param given.ctx the pool's context
 * @param given.entry the run
 * @param given.pull the conflicting pull request, at its head
 * @param given.listing the files the conflict touches, absent when they could not be listed, and the commit its base was at, absent when not read
 */
function decideRound({ ctx: context, entry, pull, listing }: Readonly<DecideRoundInput>): void {
  const { url, read } = pull;
  const { files, baseSha } = listing;
  const latest = find(context.store.get(), entry.ticket.key) ?? entry;
  rememberBase({ ctx: context, entry: latest, url, base: read.base, next: { head: read.head, step: conflictStep(latest, url, baseSha), files, baseSha } });
}

/**
 * The step a real conflict on `url` is decided as: `held` for a finished run's own pull request that no worker is woken for, else `round` while the conflict earns one (a conflict round counts toward no cap, except at a base that did not move since the last one) and `capped` once it does not. PURE.
 * @param entry the run
 * @param url the pull request's address
 * @param baseSha the commit its base was at, absent when not read
 */
function conflictStep(entry: Entry, url: string, baseSha?: string): "held" | "round" | "capped" {
  if (doesOwnPull(entry, url) && !doesResumeOnConflict(entry)) return "held";
  return conflictRoundLeft(entry, { [url]: { base: baseSha ?? null } }) ? "round" : "capped";
}

/**
 * Where the files of a conflict can be listed: the clone of the pull request's repository and its number, or null when there is no clone here or the host did not say the base.
 * @param context the pool's context, with its clones
 * @param url the pull request's address
 * @param base the branch the host says the pull request merges into, or null
 */
function listingPlace(context: PoolContext, url: string, base: string | null): ListingPlace | null {
  const pull = parsePull(url);
  const clone = pull === null ? undefined : cloneOfPull(context, url);
  return pull === null || clone === undefined || base === null ? null : { clone, repo: pull.repo, number: pull.number, base };
}

/**
 * The path of the clone of the repository of the pull request at `url`, found by the clones' origins, so a renamed repository's conflict is listed in the clone its local key names (HEY-706).
 * @param context the pool's context, with its clones
 * @param context.settings the pool's settings, which name the clones and the primary's owner
 * @param url the pull request's address
 */
export function cloneOfPull({ settings }: PoolContext, url: string): string | undefined {
  const repository = repositorySlugOf(url);
  return repository === null ? undefined : cloneOfRepository(settings.clones, repository, { code: [], owner: repository.split("/", 1)[0], remote: keptOriginOf })?.path;
}

/**
 * The files a real conflict touches, from a dry merge of the pull request's head into its base in the repository's clone: `git merge-tree --write-tree --name-only` exits 1 on a conflict and prints the merged tree's id and then the
 * conflicted files. No files when they cannot be listed: a fetch or a merge that failed, or a merge that finds no conflict. Never rejects.
 * @param context the pool's context
 * @param place where the conflict's files are listed
 * @param head the head of the pull request
 */
async function conflictFilesOf(context: PoolContext, place: ListingPlace, head: string): Promise<Listing> {
  const { clone, base } = place;
  try {
    await dryMergeOf(context, place, head);
    return { baseSha: await baseShaOf(context, clone, base) };
  } catch (error) {
    return unlistedConflict(context, place, error);
  }
}

async function dryMergeOf(context: PoolContext, place: ListingPlace, head: string): Promise<void> {
  const { clone, number, base } = place;
  await context.git(clone, ["fetch", "--quiet", "origin", base, `pull/${number}/head`]);
  await context.git(clone, ["merge-tree", "--write-tree", "--name-only", "--no-messages", `origin/${base}`, head]);
}

async function unlistedConflict(context: PoolContext, place: ListingPlace, error: unknown): Promise<Listing> {
  const { clone, repo, number, base } = place;
  const { code, stdout } = error as ExecFailure;
  if (code !== 1 || typeof stdout !== "string") {
    log(`${repo} #${number}: the files its conflict touches could not be listed (${messageOf(error).split("\n", 1)[0]})`);
    return {};
  }
  const files = stdout.split("\n").slice(1).map((line) => line.trim()).filter((line) => line !== "");
  return { files: files.length === 0 ? undefined : files, baseSha: await baseShaOf(context, clone, base) };
}

/**
 * The commit `origin/<base>` is at in `clone`, which the listing fetched, or null when it cannot be read. It tells a conflict at a base that moved from one at a base that did not. Never rejects.
 * @param context the pool's context, with its git
 * @param clone the clone the listing fetched into
 * @param base the branch the pull request merges into
 */
async function baseShaOf(context: PoolContext, clone: string, base: string): Promise<string | undefined> {
  try {
    const out = await context.git(clone, ["rev-parse", `origin/${base}`]);
    return typeof out === "string" ? out.trim() || undefined : undefined;
  } catch {
    return undefined;
  }
}
