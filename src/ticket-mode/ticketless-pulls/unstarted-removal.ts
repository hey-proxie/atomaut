// @ts-check
/**
 * The merge queue's removal of a pull request no ticket holds and nobody follows, when its change did not cause it: it is put back (HEY-679), and for jobs GitHub could not start only when it was armed as it entered the queue (HEY-545). A draft never reaches here, and a fork's is left out.
 */
import { inPersonsHandsOf } from "../followed-pulls/following.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { readRemovalFailure } from "../queue-returns/asks.ts";
import type { Judged } from "../queue-returns/queue-returns.types.ts";
import { judgeRemoval, returnToQueue } from "../queue-returns/returns.ts";
import { sparedOf } from "../queue-returns/spared.ts";
import { ownEjection, wasArmedAtEntry } from "../queue-returns/unstarted.ts";
import type { PullSnapshot } from "./sweep.types.ts";

/** Answer the newest removal of the pull request `pull`, read by the sweep of `context`'s board. Nothing is read for a pull request the queue did not remove. `url`, `state` and `feedback` are the pull request's. */
export async function answerUnstartedRemoval(context: PoolContext, pull: PullSnapshot): Promise<void> {
  const { url, feedback } = pull;
  const judged = removalOf(pull);
  if (judged === null || inPersonsHandsOf(context, url) !== false) return;
  const { entry } = await judgeRemoval(context, judged, () => readRemovalFailure(context, url, judged.removal));
  const spared = await sparedOf(context, { url, entry });
  if (spared === null) return;
  const isForArmedOnly = spared.entry.unstarted !== undefined && spared.entry.returned?.after !== spared.entry.at;
  const barred = isForArmedOnly ? await unarmedWords(context, url) : null;
  await returnToQueue({ context, url, read: feedback, ...spared, lead: "ticketless:", ...(barred !== null && { barred }) });
}

/** The removal the sweep answers of the pull request at `url`, at its head: none for a fork's (`fromFork`), or when the `queue` and the `state` were read at different heads than `head`. PURE. */
function removalOf({ url, state, feedback: { head, queue, fromFork } }: PullSnapshot): Judged | null {
  if (queue === undefined || head === null || fromFork === true) return null;
  const removal = state.head === head ? ownEjection(queue) : null;
  return removal === null ? null : { url, head, removal };
}

/** Why the pull request at `url`, on `context`'s board, is not one that was armed when it entered the queue, or null when it was: after the removal only its timeline says. */
async function unarmedWords(context: PoolContext, url: string): Promise<string | null> {
  const record = await context.codeHost.readPullRecord?.(url);
  const events = record?.holdEvents;
  if (events === undefined) return "whether it was armed when it entered the queue could not be read";
  return wasArmedAtEntry(events) ? null : "it was not armed when it entered the queue";
}
