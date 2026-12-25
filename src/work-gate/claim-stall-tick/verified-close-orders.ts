/**
 * The verified close of a claimed row, as the stall tick reads it: a holder that wrote VERIFIED on the row and has been idle since is ordered to have the row closed,
 * and the order says so. A holder that is busy, waiting, or whose listing could not be read is not ordered.
 */
import { Unreadable, withRedChecks } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { claimRecordOf } from "../../claims/claim-record.ts";
import { idleClaimantReading, verifiedCloseOrder } from "../../claims/idle-claimant.ts";
import type { VerifiedCloseOrder } from "../../claims/idle-claimant.types.ts";

/**
 * (agent-org#1536) THE ORDER a {@link VerifiedCloseOrder} becomes: a prompt to `product-manager` (the reader that closes rows the claimant read as done), naming the
 * note and how long it has stood, so the close is checkable by whoever reads it. `discriminator` is the note, so a new note is a new order and the same one is not repeated.
 * @param close the verified close the row was ordered for
 * @param options the holder, the subject the order names, and the time
 * @param options.session the claim's holder session
 * @param options.subject the row's subject, as the prompt names it
 * @param options.now the tick's time, in milliseconds
 */
export function verifiedCloseOrderOf(close: VerifiedCloseOrder, { session, subject, now }: { session: string; subject: string; now: number; }): import("../../claims/claim-stall.types.ts").StallOrder {
  const minutes = Math.floor((now - close.verifiedAt) / 60_000);
  return { session: close.to, cause: "verified-close", subject, discriminator: close.note, causeKey: `verified-close:${close.row}`,
    prompt: `${subject} IS CLAIMED BY ${session}, WHICH WROTE "VERIFIED" (OR ITS DONE-WHEN ITEMS AS MET) ON IT ${minutes} MINUTES AGO AT ${close.note}, AND HAS BEEN IDLE SINCE. `
      + `THE ROW IS YOURS TO CLOSE: read each Done-when item against that note and the comments it names. If every item is met, close the row (\`gh issue close\`) with a comment that names `
      + "each item and the comment holding its reading. If one is not met, say which, and do not close it." };
}
/**
 * (agent-org#1536) THE GATE'S READING OF ONE CLAIMED ROW for the verified close: `verifiedCloseOrder`'s, fed the holder's idle run the way the claim-stall reading
 * has it -- `idleClaimantReading` on the same facts and herdr's listing. `idleSince` is the row's last move, as `org-health.ts` gives it, so an idle holder's run
 * is at least that long. A holder that is busy, waiting on a declared field, or whose listing could not be read is not idle, and its row is not ordered closed.
 * A commit or push git will not answer for cannot be dated, so the row is not ordered closed this tick.
 * @param options the row and its holder, with the facts and listing the idle reading is read from
 * @param options.row the row's number
 * @param options.labels the row's labels
 * @param options.session the claim's holder session
 * @param options.facts the claim's facts
 * @param options.comments the row's comments
 * @param options.agents herdr's workspace listing, `null` when it could not be read
 * @param options.now the tick's time, in milliseconds
 */
export function verifiedCloseOf({ row, labels, session, facts, comments, agents, now }: { row: number; labels: string[]; session: string; facts: import("../../claim-stall/stall-causes-and-claim-readings.ts").ClaimFacts;
  comments: any[]; agents: { label: string; status: string; }[] | null; now: number; }): VerifiedCloseOrder | null {
  const lastMove = lastMoveOf(facts);
  if (lastMove === null) return null;
  const idle = idleClaimantReading({ session, prs: withRedChecks(facts.ownPrs), built: facts.nothing !== true, waitKinds: facts.waitKind ? [facts.waitKind] : [] },
    { now, agents, idleSince: lastMove });
  if (idle.kind !== "watching" && idle.kind !== "stall") return null;
  return verifiedCloseOrder({ row, labels, claimant: session, claim: claimRecordOf(comments), comments, idleSince: idle.since }, { now });
}

function lastMoveOf(facts: import("../../claim-stall/stall-causes-and-claim-readings.ts").ClaimFacts): number | null {
  try {
    return Math.max(facts.claimedAt, facts.comment ?? 0, facts.commit() ?? 0, facts.push() ?? 0);
  } catch (err) {
    if (err instanceof Unreadable) return null;
    throw err;
  }
}
