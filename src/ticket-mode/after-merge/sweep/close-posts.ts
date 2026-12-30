// @ts-check
/**
 * Posting each close not posted yet on its ticket.
 */
import { hasFeatures } from "../../../plugins/has-features.ts";
import { errorLine } from "../../failure-alerts/error-line.ts";
import { boardGuard } from "../../missing-tickets/board.ts";
import { GONE, postOnTicket } from "../../missing-tickets/post.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf } from "../../pool/pool-state.ts";
import type { CheckRecord } from "../checks.ts";
import { claimPost, closeComment, markUnpostable, releasePost } from "../checks/posting.ts";
import { changeChecks, loadChecks, saveChecks } from "../store.ts";
import type { CommentingContext } from "../sweep.types.ts";

/**
 * Post each of the closes `ids` names on its ticket, in the checks file at `path`. A post is claimed on the file as it is now before it is sent, so a sweep beside this one never posts it too, and released when it fails, so the next sweep
 * tries again. A tracker that cannot comment keeps the close on the board alone, and the log says so once. So does a ticket the tracker does not have, which the guard of `context`'s board says.
 *
 * @param context the pool's context
 * @param path the checks file
 * @param ids the checks to post
 */
export async function postCloses(context: PoolContext, path: string, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    if (canComment(context)) await claimAndPostClose(context, path, id);
    else noteUnpostable(path, id);
  }
}

/** Whether the tracker of `context`'s board can post a comment. */
export const canComment = (context: PoolContext): context is CommentingContext => hasFeatures(context.source, "comment");

function noteUnpostable(path: string, id: string): void {
  const check = changeChecks(path, (before) => markUnpostable(before, id)).checks[id];
  log(`${check.key}: its After-merge check ${id} closed ${check.state} on the board; this tracker cannot post it as a comment`);
}

async function claimAndPostClose(context: CommentingContext, path: string, id: string): Promise<void> {
  const current = loadChecks(path);
  const claimed = claimPost(current, id);
  if (claimed === current) return;
  saveChecks(path, claimed);
  await sendClose(context, path, claimed.checks[id]);
}

/**
 * Send the claimed close `check` of the file at `path` to its ticket, through the tracker of `context`.
 *
 * @param context the pool's context
 * @param path the checks file
 * @param check the claimed close to send
 */
async function sendClose(context: CommentingContext, path: string, check: CheckRecord): Promise<void> {
  const { source, settings, now } = context;
  try {
    const post = () => source.comment(check.key, closeComment(check));
    if ((await postOnTicket(boardGuard(settings.stateDir, now), check.key, post)) === GONE) changeChecks(path, (file) => markUnpostable(file, check.id));
  } catch (error) {
    changeChecks(path, (file) => releasePost(file, check.id));
    log(errorLine(`${check.key}: its After-merge check ${check.id} could not be posted as a comment, and is tried again at the next refresh: ${messageOf(error)}`, { code: "tracker-comment-failed", ticket: check.key }));
  }
}
