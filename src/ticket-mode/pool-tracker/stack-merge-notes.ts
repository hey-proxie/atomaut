/** The stack merge of a finished run's open pull requests: each one is read, the arm bot is asked to merge it when that is due, and the note it shows is decided (A11-238, HEY-305). */
import { attemptAsync } from "../../lib/attempt.ts";
import type { StackMergeFacts } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import { isPullReadyToMerge } from "../board-view/pull-requests/pull-readiness.ts";
import { askRefusal } from "../merge-holds/person.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { handBackNote, isStackMergeNote, stackMergeRequestOf, stackMergeStep } from "../stacked-pulls/stack-merge.ts";
import type { MergeNoteInput, SweepStackMergesInput } from "./stack-merge-notes.types.ts";

/**
 * The stack merge of a finished run's open pull requests (A11-238): each one that is approved and green is read (`factsOf`) and goes through {@link stackMergeStep}, and when that asks, the arm bot is asked to merge it (`requestArmBot`) and the ask is
 * remembered by head. The note a pull request needs is what GitHub refused it with, or that the arm bot could not be asked (and the ask is made again on the next sweep). A pull request with a note about its base has none here: its stack merge waits for the base. Nor has one the restack just moved or found conflicting (A11-248): its head is not the one the watch read ready. One that cannot be read keeps the note it had.
 * A pull request that is not ready is not read at all, and a head the watch read is not the head GitHub says now is not ready either. A code host that has neither operation (before contract 1.16) asks the arm bot for nothing.
 * @param context the pool's context
 * @param entry the finished run
 * @param where the open pull requests and the sweep's reads
 * @param where.urls the run's open pull requests
 * @param where.skip the pull requests the sweep already decided
 * @param where.facts the sweep's merge-facts read
 * @returns the note of each pull request that needs one
 */
export async function sweepStackMerges(context: PoolContext, entry: Entry, { urls, skip, facts }: SweepStackMergesInput): Promise<Record<string, string>> {
  const { codeHost } = context;
  const notes: Record<string, string> = {};
  if (codeHost.stackMergeFactsOf === undefined || codeHost.requestStackMerge === undefined) return notes;
  for (const url of urls) {
    const note = await mergeNoteOf({ context, entry, url, skip, read: facts });
    if (note !== null) notes[url] = note;
  }
  return notes;
}

async function mergeNoteOf({ context, entry, url, skip, read }: MergeNoteInput): Promise<string | null> {
  const { now, stackMergeAsked } = context;
  if (skip.has(url) || !isPullReadyToMerge(entry, url)) return null;
  if (isNotToBeAsked(context, url)) return keptNoteOf(entry, url);
  const facts = await factsOf(context, url, read);
  if (facts === null) return keptNoteOf(entry, url);
  const step = stackMergeStep({ url, facts, ready: entry.pullHeads?.[url]?.head === facts.head, asked: stackMergeAsked.get(url), now: now() });
  const refused = step.ask ? await askArmBot(context, url, facts.head) : null;
  return refused ?? step.note;
}

/**
 * Whether a person holds the pull request at `url`, by `context`'s record, so the arm bot is not asked about it, which is then said (HEY-305).
 * @param context the pool's context
 * @param url the pull request's address
 */
function isNotToBeAsked(context: PoolContext, url: string): boolean {
  const held = askRefusal(context.settings.stateDir, url);
  if (held !== null) log(`${url}: the arm bot is not asked to merge it: ${held}`);
  return held !== null;
}

function keptNoteOf(entry: Entry, url: string): string | null {
  const kept = entry.retargets?.[url];
  return kept !== undefined && isStackMergeNote(kept) ? kept : null;
}

/**
 * Asks the arm bot to stack-merge the pull request at `url` at `head`, and remembers that it did.
 * @param context the pool's context
 * @param url the pull request's address
 * @param head the head the merge is asked for
 * @returns the note to show when the ask was refused (it is made again on the next sweep), or null once it was made
 */
async function askArmBot(context: PoolContext, url: string, head: string): Promise<string | null> {
  const asked = await attemptAsync(() => requestArmBot(context, url, head));
  if (asked.ok) return null;
  log(`${url}: the arm bot could not be asked to merge it: ${messageOf(asked.error)}`);
  return handBackNote(url, messageOf(asked.error));
}

async function requestArmBot(context: PoolContext, url: string, head: string): Promise<void> {
  const request = stackMergeRequestOf(url);
  if (request === null) throw new Error("it is not a GitHub pull request address");
  await context.codeHost.requestStackMerge?.(request);
  context.stackMergeAsked.set(url, { head, at: context.now() });
  log(`${url}: approved and green in a stack, so the arm bot was asked to merge it with the stack merge`);
}

/**
 * What the code host says of a pull request's stack, read once for the sweep of a run and kept for whoever asks next. A code host that cannot say reads as null.
 * @param context the pool's context
 * @param url the pull request's address
 * @param read the sweep's reads, by address
 */
export async function factsOf(context: PoolContext, url: string, read: Map<string, StackMergeFacts | null>): Promise<StackMergeFacts | null> {
  if (!read.has(url)) read.set(url, (await context.codeHost.stackMergeFactsOf?.(url)) ?? null);
  return read.get(url) ?? null;
}
