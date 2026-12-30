// @ts-check
/**
 * A worker's hand-back on lost push access: the board pushes itself before a person is asked (A11-346, HEY-188).
 */

import type { PoolContext } from "../../pool/pool-context.types.ts";
import { isSameRun, log, runPlace, update } from "../../pool/pool-state.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { hasLogEvent, logEvent } from "../../queue/run-log.ts";
import { mergedPullOf, openPullOf } from "../../repo-holds/merged-pull.ts";
import { recordPushCheck } from "../../repo-holds/push-hold.ts";
import { checkPush, didWakeWith, didWakeWorker, isPullQueuedRefusal, pullSettledPrompt, reasonWithGitError } from "../pool-push-check.ts";
import { end } from "../run-end.ts";
import type { CheckedPushEnd, HeldLostPush, LostPushHandBack, PullSettling } from "./lost-push.types.ts";

/**
 * A worker handed back on lost push access (A11-346): the board pushes the run's branch itself before a person is asked. A push that works is logged and the worker is woken with "access is fine", so no card is raised; one that fails twice keeps the
 * card, with git's error after the worker's reason and in the log. A worker that herdr cannot reach is not told, and the card stands. Nothing is done while the run's last check is still under way.
 * A worker already told once that access is fine, or that its pull request is queued or merged, has more than a push to say, so the board does not wake it again and again.
 * @param context the pool the run is on
 * @param entry the run that handed back on lost push access
 * @param settling the worker's hand-back, and the checkouts of the run's repositories whose push is checked
 * @param settling.outcome the worker's hand-back
 * @param settling.checkouts the checkouts of the run's repositories whose push is checked
 */
export async function settleLostPush(context: PoolContext, entry: Entry, { outcome, checkouts }: LostPushHandBack): Promise<void> {
  const { attaching } = context;
  const key = entry.ticket.key;
  const { name } = runPlace(context, entry);
  if (attaching.has(name)) return;
  if (hasLogEvent(context.store.get(), key, (event) => event.kind === "push-check" && event.step !== "failed")) return end(context, entry, outcome);
  attaching.add(name);
  await settleHeldLostPush(context, entry, { outcome, checkouts, name });
}

async function settleHeldLostPush(context: PoolContext, entry: Entry, { outcome, checkouts, name }: HeldLostPush): Promise<void> {
  try {
    await settleCheckedPush(context, entry, { outcome, checkouts });
  } finally {
    context.attaching.delete(name);
  }
}

async function settleCheckedPush(context: PoolContext, entry: Entry, { outcome, checkouts }: LostPushHandBack): Promise<void> {
  const merged = mergedPullOf(context.store.get(), entry);
  if (merged !== undefined) return await settlePullSettled(context, entry, { outcome, state: "merged", url: merged });
  const checked = await checkPush(context, entry, checkouts);
  if (!isSameRun(context, entry)) return;
  if ("unchecked" in checked) return end(context, entry, outcome);
  if (!checked.ok && isPullQueuedRefusal(checked.error)) return await settlePullSettled(context, entry, { outcome, state: "queued", url: openPullOf(entry) });
  const woken = checked.ok && await didWakeWorker(context, entry, checked.repos);
  if (!isSameRun(context, entry)) return;
  endCheckedPush(context, entry, { outcome, checked, woken });
}

function endCheckedPush(context: PoolContext, entry: Entry, { outcome, checked, woken }: CheckedPushEnd): void {
  const { now } = context;
  const key = entry.ticket.key;
  const logged = checked.ok
    ? { kind: "push-check" as const, step: woken ? "passed" as const : "failed" as const, detail: woken ? checked.repos.join(", ") : `the push of ${checked.repos.join(", ")} worked, but herdr would not take the worker the message` }
    : { kind: "push-check" as const, step: "failed" as const, detail: checked.error };
  update(context, (queue) => logEvent(queue, key, { at: now(), body: logged }));
  recordPushCheck(context, key, checked);
  if (woken) return log(`${key}: the board's push worked, so the worker is told access is fine and no card is raised`);
  end(context, entry, checked.ok ? outcome : { ...outcome, reason: reasonWithGitError(outcome.reason, checked.error) });
}

/**
 * A lost-push claim whose pull request is in the merge queue or has merged (HEY-188): no hold is recorded, `push-check` logs `pull-queued` or `pull-merged` with the pull request's address, and the worker is told to finish or refile from main. A worker herdr
 * cannot reach ends as it handed back, its reason saying the repository is not held.
 * @param context the pool
 * @param entry the run that handed back
 * @param settling the hand-back, whether its pull request is in the merge queue or has merged, and the pull request's address when the board knows it
 */
async function settlePullSettled(context: PoolContext, entry: Entry, settling: PullSettling): Promise<void> {
  const { outcome, state, url } = settling;
  const { key, branch } = entry.ticket;
  const woken = await didWakeWith(context, entry, pullSettledPrompt(state, url, { key, branch }));
  if (!isSameRun(context, entry)) return;
  update(context, (queue) => logEvent(queue, key, { at: context.now(), body: { kind: "push-check", step: state === "queued" ? "pull-queued" : "pull-merged", detail: url ?? "" } }));
  const pull = url === undefined ? "its pull request" : url;
  if (woken) return log(`${key}: the push was refused because ${pull} ${state === "queued" ? "is in the merge queue" : "has merged"}; no repository is held, and the worker is told`);
  end(context, entry, { ...outcome, reason: `${outcome.reason}\n\nThe board found ${pull} ${state === "queued" ? "in the merge queue" : "merged"}: that is why the push was refused, it is not lost access, and the repository is not held.` });
}
