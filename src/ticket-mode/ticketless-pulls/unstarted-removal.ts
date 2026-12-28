// @ts-check
/**
 * The merge queue's removal of a pull request no ticket holds and nobody follows, when GitHub could not start its jobs (HEY-545): it is put back once for its head, when it was armed as it entered the queue. A draft never reaches here, and a fork's is left out.
 */
import type { QueueRemoval } from "../../plugins/contracts/code-host.ts";
import { inPersonsHandsOf } from "../followed-pulls/following.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { readRemovalFailure } from "../queue-returns/asks.ts";
import { judgeRemoval, returnToQueue } from "../queue-returns/returns.ts";
import { ownEjection, wasArmedAtEntry } from "../queue-returns/unstarted.ts";
import type { PullSnapshot } from "./sweep.types.ts";

/** Answer the newest removal of the pull request `pull`, read by the sweep of `context`'s board. Nothing is read for a pull request the queue did not remove. `url`, `state` and `feedback` are the pull request's. */
export async function answerUnstartedRemoval(context: PoolContext, pull: PullSnapshot): Promise<void> {
  const { url, feedback } = pull;
  const removal = removalOf(pull);
  if (removal === null || inPersonsHandsOf(context, url) !== false) return;
  const { entry } = await judgeRemoval(context, { url, head: feedback.head!, removal }, () => readRemovalFailure(context, url, removal));
  if (entry?.unstarted === undefined) return;
  const barred = entry.returned === undefined ? await unarmedWords(context, url) : null;
  await returnToQueue({ context, url, read: feedback, entry, lead: "ticketless:", ...(barred === null ? {} : { barred }) });
}

/** The removal the sweep answers: none for a fork's (`fromFork`), or when the `queue` and the `state` were read at different heads than `head`. PURE. */
function removalOf({ state, feedback: { head, queue, fromFork } }: PullSnapshot): QueueRemoval | null {
  if (queue === undefined || head === null || fromFork === true) return null;
  return state.head === head ? ownEjection(queue) : null;
}

/** Why the pull request at `url`, on `context`'s board, is not one that was armed when it entered the queue, or null when it was: after the removal only its timeline says. */
async function unarmedWords(context: PoolContext, url: string): Promise<string | null> {
  const record = await context.codeHost.readPullRecord?.(url);
  const events = record?.holdEvents;
  if (events === undefined) return "whether it was armed when it entered the queue could not be read";
  return wasArmedAtEntry(events) ? null : "it was not armed when it entered the queue";
}
