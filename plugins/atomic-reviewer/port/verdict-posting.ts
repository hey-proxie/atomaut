/**
 * Posting a reviewer's verdict again through the verdict door, when the reviewer ended without posting it, and the reason the door gives when a post fails.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { checkoutPathOf, doorOf, gateOf, mintOf } from "./port-context.ts";
import { pullOf, seatOf, reviewerEnvironmentOf } from "./seats.ts";
import { verdictWordOf } from "./verdict-files.ts";
import { engineLineOf } from "./engines.ts";
import { withEngineLine } from "../engine/engine-words.ts";
import type { Context, Seat } from "./port-context.types.ts";
import type { SeatLabelHead } from "../index.types.ts";
import type { DoorFailure, DoorPost } from "./verdict-posting.types.ts";
import type { RepostAnswer, ReviewerRef } from "../../../src/plugins/contracts/reviewer.types.ts";

/** The door's exits a repost cannot cure: 2 (a malformed call), 3 (a second review at an equal patch) and 5 (the head moved, or an unknown commit with the checkout not at the head). */
const FINAL_DOOR_EXITS: ReadonlySet<number> = new Set([2, 3, 5]);

/**
 * Posts the verdict in `file` again (A11-485), for the pull request `pr` at `head`. The token is minted first: the door posts as the reviewer App, and a token that is stale or missing is the failure this repost is for.
 * `context` is the port's.
 */
export async function repostReviewerVerdict(context: Context, { pr, head }: ReviewerRef, file: string): Promise<RepostAnswer> {
  const seat = seatOf(context, pr);
  if ("refusal" in seat) return { refusal: seat.refusal, final: true };
  const word = await verdictWordOf(context, file, head);
  if (word === null) return { refusal: `the verdict file ${file} does not open with a verdict for ${head.slice(0, 8)}`, final: true };
  const tree = checkoutPathOf(context, seat.label);
  const minted = await mintOf(context, tree);
  if (minted !== null) return { refusal: minted, final: false };
  addEngineLine(context, file, { label: seat.label, head });
  return postThroughDoor(context, { seat, pr, word, file, tree });
}

/** A verdict `file` that does not say which engine wrote it gets the line `context` kept for the reviewer of the seat `label` at `head` (HEY-397). */
function addEngineLine(context: Context, file: string, { label, head }: SeatLabelHead): void {
  const line = engineLineOf(context, label, head);
  if (line === null) return;
  const added = withEngineLine(readFileSync(file, "utf8"), line);
  if (added !== null) writeFileSync(file, added);
}

/** Posts the verdict `word` in `file` for the pull request `pr` through `context`'s reviewer door, run in the checkout `tree` as the reviewer of `seat`. */
async function postThroughDoor(context: Context, { seat, pr, word, file, tree }: DoorPost): Promise<RepostAnswer> {
  const { wake, doorPath } = gateOf(context);
  try {
    await doorOf(context)(doorPath.reviewerDoorPath(), [String(seat.number), word, file], wake.reviewerEnvironment(seat.label, repostEnvironmentOf(context, seat, pr), tree));
    return { posted: true };
  } catch (error) {
    const status = (error as DoorFailure).status ?? null;
    return { refusal: doorReason(error as DoorFailure, status), final: status !== null && FINAL_DOOR_EXITS.has(status) };
  }
}

/**
 * The environment the verdict door is run with for a repost (A11-485): the reviewer's own (`reviewerEnvironmentOf`), with `GH_REPO` named by the pull request `pr` whatever the seat. A seat that is not cloned-only carries no repository, and the door
 * then reads it from the project declaration: where that cannot be read, the door refused the repost for good ("the repository is unknown") although the pull request's URL names the repository the whole time.
 * `context` is the port's, `seat` the seat, and `pr` the pull request's url.
 */
function repostEnvironmentOf(context: Context, seat: Seat, pr: string): Record<string, string> {
  const repository = pullOf(pr)?.repository;
  return { ...(repository === undefined ? {} : { GH_REPO: repository }), ...reviewerEnvironmentOf(context, seat) };
}

/**
 * The door's last line for a failed post, without its prefix: the reason the verdict is not on the pull request (A11-83). `stderr` is what the door said on stderr, and `status` its exit status.
 */
function doorReason({ stderr = "" }: DoorFailure, status: number | null): string {
  const lines = String(stderr).split("\n").map((line) => line.trim()).filter(Boolean);
  const last = lines.at(-1);
  return last === undefined ? `the verdict door exited ${status === null ? "without a status" : status}` : last.replace(/^pr-review-verdict: (NOT POSTED\. )?/, "");
}
