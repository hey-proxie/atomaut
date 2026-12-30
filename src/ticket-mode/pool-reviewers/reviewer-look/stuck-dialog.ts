// @ts-check
/** A reviewer stopped on a dialog it cannot answer. */
import type { ReviewerDialog, ReviewerRef } from "../../../plugins/contracts/reviewer.types.ts";
import { redactForLog } from "../../pane-screen/pane-redact.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf } from "../../pool/pool-state.ts";
import type { ReviewerPort } from "../../reviewer-port/reviewer-port.ts";
import { isReviewPostedAt } from "../../reviewer-port/reviewer-port.ts";
import { sayOnce } from "../rereview-starts/say-once.ts";
import { startAgain } from "../reviewer-start-attempts.ts";
import type { ReviewedHead } from "../reviewer-start-attempts.types.ts";
import type { FreshReviewerRequest, ReviewingAndPosted, StuckDialog, UnreadDialogRequest } from "./stuck-dialog.types.ts";

/**
 * The dialog a reviewer is stuck on at the head of `on`, as the pool's read carries it (A11-221): a reviewer started for the head with no review posted on it
 * yet, or one re-reviewing a head its block stands on, is helped past a dialog once, when `reviewing` says a reviewer is live for the head and `posted` says
 * its verdict is owed. A reviewer started before its head's approval was carried has no review of its own posted, so it is still helped past a dialog.
 */
export async function dialogOf(on: ReviewedHead, { reviewing, posted }: ReviewingAndPosted): Promise<string | null> {
  const { ctx: context, reviewer, url, state } = on;
  const head = state.head;
  const key = `${url}@${head}`;
  const mayShowDialog = context.reviewerStarted.has(key) && (!isReviewPostedAt(state.reviews, head) || context.reviewerRereviewed.has(key));
  const stuck = reviewing && mayShowDialog ? await stoppedDialog(on, { pr: url, head }) : null;
  return stuck === null ? null : await freshReviewerOnce(context, reviewer, { url, state, stuck, owed: !posted });
}

/**
 * The dialog the head's reviewer is stopped on and the port could not answer (A11-221, contract 1.6): its first line, and whether a fresh reviewer may be tried for it (A11-496: not for Codex's trust dialog, nor for the
 * last look's finding kept by a look that could not be made), or null while the reviewer shows none (a reviewer of 1.5, which has no `unblock`, never does). A dialog the port answered is logged. One it left is logged
 * once per dialog, with its text (contract 2.1), and kept on the pull request's read until a look finds none. A look that could not be made says nothing of a dialog, so the last look's finding at this head stands.
 * @param on the reviewed head
 * @param ref the reviewer's pull request and head
 */
async function stoppedDialog(on: ReviewedHead, ref: ReviewerRef): Promise<StuckDialog | null> {
  const { ctx: context, url } = on;
  const before = context.pullReads.get(url);
  const seen = await readDialogOf(on.reviewer, ref);
  if (seen === null) return null;
  if ("unread" in seen) return unreadDialog({ ctx: context, url, ref, before, why: seen.unread });
  if ("answered" in seen) return answeredDialog(url, ref.head, seen.answered);
  sayOnce(context, `${url}@${ref.head}#dialog:${seen.stuck}`, `${url}: the reviewer stopped on a dialog it cannot answer: "${seen.stuck}"; its text: ${redactForLog(seen.text ?? seen.stuck)}`);
  return { first: seen.stuck, restart: seen.trust !== true };
}

async function readDialogOf(reviewer: ReviewerPort, ref: ReviewerRef): Promise<ReviewerDialog | null> {
  try {
    return (await reviewer.unblock?.(ref)) ?? null;
  } catch (error) {
    return { unread: messageOf(error) };
  }
}

function unreadDialog({ ctx: context, url, ref, before, why }: UnreadDialogRequest): StuckDialog | null {
  sayOnce(context, `${url}@${ref.head}#dialog-unread`, `${url}: the reviewer's dialog could not be looked at (${why}); the last look stands until one can`);
  return before?.head === ref.head && before.dialog !== undefined ? { first: before.dialog, restart: false } : null;
}

function answeredDialog(url: string, head: string, answered: string): null {
  log(`${url}: answered the reviewer's dialog at ${head.slice(0, 8)}: "${answered}"`);
  return null;
}

/**
 * The first line of the dialog `stuck` that the reviewer of `url` at the head of `state` is stopped on, once the pool `context` has tried one fresh reviewer for the head in its place through `port` (A11-496), or null when it
 * did, so no person is asked. Only a head still `owed` its review gets one: a re-review's head has its review posted, and a carried approval needs none. A dialog the fresh reviewer may not be tried for, a head that had
 * its fresh reviewer already, and a start that was skipped keep the dialog for a person. A refused start does not: the port closes the stuck reviewer before it starts one, so the next look finds what is left. Nothing is
 * pressed in the dialog.
 * A replacement the host has no room for is still owed (HEY-143), so the one try is not spent on it.
 */
async function freshReviewerOnce(context: PoolContext, port: ReviewerPort, { url, state, stuck, owed }: FreshReviewerRequest): Promise<string | null> {
  const key = `${url}@${state.head}`;
  if (!owed || !stuck.restart || context.reviewerDialogRestarts.has(key)) return stuck.first;

  context.reviewerDialogRestarts.add(key);
  const started = await startAgain({ ctx: context, port, url, state, counts: false, stuck: true });
  if (started.skipped === "fit") context.reviewerDialogRestarts.delete(key);
  if (started.skipped !== undefined) return stuck.first;
  const head = state.head.slice(0, 8);
  log(started.refusal === null ? `${url}: a fresh reviewer was started at ${head}, once, because its reviewer stopped on a dialog the board cannot classify`
    : `${url}: a fresh reviewer for the dialog at ${head} could not be started (${started.refusal}); the next look reads what is left`);
  return null;
}
