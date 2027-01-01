// @ts-check
/**
 * The reads and the ask that every answer to a removal from the merge queue is made with: the run behind it, a hold, and the arm bot.
 */
import { personHoldWords } from "../../holds/person-hold.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import type { QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { QueueFailure } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import { reviewNoteOf, standingHoldWords } from "../merge-holds/person.ts";
import { readPersonHold } from "../merge-holds/person-read.ts";
import { lostLine } from "../outside-calls/outage-lines.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { stackMergeRequestOf } from "../stacked-pulls/stack-merge.ts";

/**
 * The failing `merge_group` run behind a removal, or null when the code host cannot say.
 * @param context the pool's context, with its code host
 * @param url the address of the pull request
 * @param removal the removal the run is behind
 */
export async function readRemovalFailure(context: PoolContext, url: string, removal: QueueRemoval): Promise<QueueFailure | null> {
  try {
    return await hostFailure(context, url, removal);
  } catch (error) {
    log(lostLine(`the merge_group run behind the removal of ${url} could not be read: ${messageOf(error)}`));
    return null;
  }
}

async function hostFailure(context: PoolContext, url: string, { groupCommit }: QueueRemoval): Promise<QueueFailure | null> {
  if (groupCommit === null || context.codeHost.readQueueFailure === undefined) return null;
  return (await context.codeHost.readQueueFailure(url, groupCommit)) ?? null;
}

/** Why the pull request at `url`, read through `context`, is not asked for because it is a draft, or null: the queue's removal does not say, and one may have been made a draft since. */
export async function draftRefusal(context: PoolContext, url: string): Promise<string | null> {
  const read = await attemptAsync(async () => await context.codeHost.readPullRecord?.(url));
  return read.ok && read.value?.draft === true ? "it is a draft" : null;
}

/** Why a review's or a person's hold on the pull request at `url`, or one that cannot be read through `context`, stops an ask of the arm bot, or null. A person's is read fresh, just before the ask. */
export async function holdRefusal(context: PoolContext, url: string): Promise<string | null> {
  const recorded = standingHoldWords(context.settings.stateDir, url) ?? reviewNoteOf(context.settings.stateDir, url);
  return recorded ?? personRefusal(context, url);
}

/** Why a person's hold on the pull request at `url`, read fresh through `context`, stops an ask, or null. */
async function personRefusal(context: PoolContext, url: string): Promise<string | null> {
  context.codeHost.refreshPull?.(url);
  const read = await readPersonHold(context, url);
  if (read === "unread") return "whether a person holds it could not be read";
  if (read === "untold" || read.hold === null) return null;
  return personHoldWords(read.hold);
}

/**
 * Ask the arm bot to arm the pull request. Returns why it could not be asked, or null once it was: a refusal is the board's to say, never a throw. A removal the change did not cause would otherwise sit approved out of the queue, since nothing arms the pull request again.
 * @param context the pool's context, with its code host
 * @param url the address of the pull request
 */
export async function armBotRefusal(context: PoolContext, url: string): Promise<string | null> {
  const asked = await attemptAsync(() => requestArmBot(context, url));
  if (!asked.ok) return messageOf(asked.error);
  return asked.value;
}

async function requestArmBot(context: PoolContext, url: string): Promise<string | null> {
  const request = stackMergeRequestOf(url);
  if (request === null) return "it is not a GitHub pull request address";
  await context.codeHost.requestStackMerge?.(request);
  return null;
}
