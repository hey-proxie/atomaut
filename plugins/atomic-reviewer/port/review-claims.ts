/**
 * The review claim of a head, which one instance holds before its reviewer starts: claiming it, releasing it when the reviewer does not start, and writing down the other instances the claim entries show.
 */
import type { ReviewerClaimAnswer } from "../../../src/plugins/manifest.types.ts";
import type { StartHow } from "../../../src/plugins/contracts/reviewer.types.ts";
import { boardOf, codeHostOf, gateOf, mintOf, nowOf, sleepOf, type Context, type Seat } from "./port-context.ts";
import { pullOf, repositoryEnvOf } from "./seats.ts";

/** What claiming a head came to: the reviewer may start (`tookOver` names an expired claim it took over, `unclaimed` that it starts WITHOUT a claim and why), or the refusal that starts none (`unclaimed` when the claim is why). */
export type Claimed = Readonly<{ tookOver: string | null; unclaimed?: string }> | Readonly<{ refusal: string; unclaimed?: string }>;

/** When any other instance was last seen under the claim's context on any head, or null for none (A11-172). `context` is the port's. */
export const otherSeenOf = (context: Context): number | null => {
  const times = [...boardOf(context).seen.values()];
  return times.length === 0 ? null : Math.max(...times);
};

/**
 * Claims the head for this instance before its reviewer starts (A11-149). A mint that fails is a refusal, as a claim that cannot be written is. Returns the takeover note when an expired claim
 * was taken over, or the refusal that starts nothing: another instance holds the head, the review is posted, or the claim could not be made. An instance that holds the head starts nothing, and so does a claim
 * that cannot be made.
 *
 * A WRITE GITHUB REFUSED (A11-172), when no other instance holds the head and none has been seen within the lease, is no refusal: this instance is the only one there is, so nobody can review the head
 * twice, and the reviewer starts without a claim (`unclaimed` says why, for the board). Nothing was written, so nothing is released. With a second instance in sight it is a refusal, as it was. `claimWaits` is told before the first wait for the claim (HEY-337).
 * `context` is the port's, `seat` the seat, `pr` and `head` the pull request and its head, `tree` the checkout the claim's token is minted in, and `rereview` whether the head was reviewed before.
 */
export async function claimOf(context: Context, seat: Seat, { pr, head, tree, rereview, claimWaits }: { pr: string; head: string; tree: string; rereview: boolean; claimWaits: StartHow["claimWaits"] }): Promise<Claimed> {
  const pull = pullOf(pr);
  if (pull === null) return { refusal: `no reviewer for ${pr}: it is not a pull request url` };
  const minted = await mintOf(context, tree);
  if (minted !== null) return { refusal: `no reviewer for ${pr}: ${minted}` };
  const answer = await askClaim(context, seat, { repository: pull.repository, head, tree, rereview, claimWaits });
  return claimAnswerOf(context, seat, { pr, head, tree, answer });
}

async function askClaim(context: Context, seat: Seat, { repository, head, tree, rereview, claimWaits }: { repository: string; head: string; tree: string; rereview: boolean; claimWaits: StartHow["claimWaits"] }): Promise<ReviewerClaimAnswer> {
  const board = boardOf(context);
  const { claims } = board;
  const answer = await claims.claimHead({
    instance: board.instance, now: nowOf(context),
    read: () => claimEntriesOf(context, { repo: repository, sha: head }),
    write: claimWriterOf(context, seat, { repo: repository, sha: head, tree }),
    rereview, wait: sayingItWaits(context, claimWaits),
    otherSeen: () => otherSeenOf(context),
  });
  return answer;
}

/**
 * What the claim's answer comes to for the head (A11-149): the takeover note, the unclaimed reason, or the refusal that starts nothing. A claim whose read-back failed may be on GitHub already: released, so
 * it does not hold the head for its whole lease. `context` is the port's, `seat` the seat, and `pr`, `head`, `tree` and `answer` are the claim's pull request, head, checkout and answer.
 */
async function claimAnswerOf(context: Context, seat: Seat, { pr, head, tree, answer }: { pr: string; head: string; tree: string; answer: ReviewerClaimAnswer }): Promise<Claimed> {
  const { claims } = boardOf(context);
  switch (answer.outcome) {
    case "won": return { tookOver: answer.tookOver };
    case "alone": return { tookOver: null, unclaimed: answer.reason };
    case "held": return { refusal: `another instance (\`${answer.instance}\`) holds the review of ${pr} at ${head.slice(0, 8)} since ${new Date(answer.since).toISOString()}; its lease ends ${new Date(answer.since + claims.REVIEW_LEASE_MS).toISOString()}` };
    case "finished": return { refusal: `no reviewer for ${pr}: its review at ${head.slice(0, 8)} is already posted (${answer.description})` };
    case "unclaimed":
      await releaseClaim(context, seat, { pr, head, tree });
      return { refusal: `no reviewer for ${pr}: its claim at ${head.slice(0, 8)} could not be made (${answer.reason}), so none is started`, unclaimed: answer.reason };
  }
}

/** The wait of the port of `context` between the reads for a claim, which tells `claimWaits` before the first one (contract 2.6, HEY-337). */
function sayingItWaits(context: Context, claimWaits: StartHow["claimWaits"]): (ms: number) => Promise<void> {
  let said = false;
  return (ms) => {
    if (!said) claimWaits?.();
    said = true;
    return sleepOf(context)(ms);
  };
}

/** The claim entries of a head, read through the code host, with the other instances they show noted. THROWS the code host's reason when they could not be read. `context` is the port's, `repo` the repository, and `sha` the head. */
async function claimEntriesOf(context: Context, { repo, sha }: { repo: string; sha: string }): Promise<readonly Readonly<{ id: number; description: string; created: number }>[]> {
  const read = await codeHostOf(context).readReviewClaims(repo, sha);
  if ("unreadable" in read) throw new Error(read.unreadable);
  noteOthersSeen(context, read.entries);
  return read.entries;
}

/**
 * Writes down which other instances a listing of a head's claim entries shows (A11-172): any status under the claim's context by another instance, whatever its head, says it is there, and that is what lets
 * an instance whose own claim cannot be written tell it is alone. Entries past the lease are dropped from the record, since they say nothing now. `context` is the port's, and `entries` the listing.
 */
function noteOthersSeen(context: Context, entries: readonly Readonly<{ id: number; description: string; created: number }>[]): void {
  const { claims, instance, seen } = boardOf(context);
  for (const [other, at] of claims.othersSeenIn({ entries, instance })) seen.set(other, Math.max(at, seen.get(other) ?? at));
  const now = nowOf(context);
  for (const [other, at] of seen) if (now - at >= claims.REVIEW_LEASE_MS) seen.delete(other);
}

/**
 * Gives up this instance's claim on a head whose reviewer did not start (A11-149), so another instance may take the head now rather than when the lease ends. Best effort: a release that cannot be
 * written leaves the claim to expire with its lease, which is the state a release is for avoiding and no worse. `context` is the port's, `seat` the seat, and `pr`, `head` and `tree` the claim's pull request, head and checkout.
 */
export async function releaseClaim(context: Context, seat: Seat, { pr, head, tree }: { pr: string; head: string; tree: string }): Promise<void> {
  const pull = pullOf(pr);
  if (pull !== null) await writeClaimRelease(context, seat, { repo: pull.repository, sha: head, tree });
}

/** Writes the release of this instance's claim for `seat` under `context`, on the `target`'s `sha` in its `repo`, as its `tree` mints the token. A release that cannot be written is left to expire with its lease. */
async function writeClaimRelease(context: Context, seat: Seat, target: { repo: string; sha: string; tree: string }): Promise<void> {
  try {
    await claimWriterOf(context, seat, target)(boardOf(context).claims.releasedDescriptionOf({ instance: boardOf(context).instance, now: nowOf(context) }));
  } catch {
    return;
  }
}

/**
 * Writes a status under the claim's context on `sha` in `repo`, as the reviewer role: the identity the door posts as, whose token is minted in the checkout first. The one writer of a claim and of
 * its release (A11-149). `context` is the port's, `seat` the seat, and `tree` the checkout the token is minted in.
 */
function claimWriterOf(context: Context, seat: Seat, { repo, sha, tree }: { repo: string; sha: string; tree: string }): (description: string) => Promise<void> {
  const environment = gateOf(context).wake.reviewerEnvironment(seat.label, repositoryEnvOf(context, seat), tree);
  return async (description) => {
    const refusal = await codeHostOf(context).writeReviewClaim({ repository: repo, head: sha, description, environment });
    if (refusal !== null) throw new Error(refusal);
  };
}
