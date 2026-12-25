/** The stack merge of a finished run's open pull requests: each one is read, the arm bot is asked to merge it when that is due, and the note it shows is decided (A11-238, HEY-305). */
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { StackMergeFacts } from "../../plugins/contracts/code-host.types.ts";
import { isPullReadyToMerge } from "../board-view/pull-readiness.ts";
import { askRefusal } from "../merge-holds/person.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { handBackNote, isStackMergeNote, stackMergeRequestOf, stackMergeStep } from "../stacked-pulls/stack-merge.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

/**
 * The stack merge of a finished run's open pull requests (A11-238): each one that is approved and green is read (`factsOf`) and goes through {@link stackMergeStep}, and when that asks, the arm bot is asked to merge it (`requestArmBot`) and the ask is
 * remembered by head. The note a pull request needs is what GitHub refused it with, or that the arm bot could not be asked (and the ask is made again on the next sweep). A pull request with a note about its base has none here: its stack merge waits for the base. Nor has one the restack just moved or found conflicting (A11-248): its head is not the one the watch read ready. One that cannot be read keeps the note it had.
 * A pull request that is not ready is not read at all, and a head the watch read is not the head GitHub says now is not ready either. A code host that has neither operation (before contract 1.16) asks the arm bot for nothing.
 * @param ctx the pool's context
 * @param entry the finished run
 * @param where the open pull requests and the sweep's reads
 * @param where.urls the run's open pull requests
 * @param where.skip the pull requests the sweep already decided
 * @param where.facts the sweep's merge-facts read
 * @returns the note of each pull request that needs one
 */
export async function sweepStackMerges(ctx: PoolContext, entry: Entry, { urls, skip, facts }: { urls: readonly string[]; skip: ReadonlySet<string>; facts: Map<string, StackMergeFacts | null> }): Promise<Record<string, string>> {
  const { codeHost } = ctx;
  const notes: Record<string, string> = {};
  if (codeHost.stackMergeFactsOf === undefined || codeHost.requestStackMerge === undefined) return notes;
  for (const url of urls) {
    const note = await mergeNoteOf({ ctx, entry, url, skip, read: facts });
    if (note !== null) notes[url] = note;
  }
  return notes;
}

async function mergeNoteOf({ ctx, entry, url, skip, read }: { ctx: PoolContext; entry: Entry; url: string; skip: ReadonlySet<string>; read: Map<string, StackMergeFacts | null> }): Promise<string | null> {
  const { now, stackMergeAsked } = ctx;
  if (skip.has(url) || !isPullReadyToMerge(entry, url)) return null;
  if (isNotToBeAsked(ctx, url)) return keptNoteOf(entry, url);
  const facts = await factsOf(ctx, url, read);
  if (facts === null) return keptNoteOf(entry, url);
  const step = stackMergeStep({ url, facts, ready: entry.pullHeads?.[url]?.head === facts.head, asked: stackMergeAsked.get(url), now: now() });
  const refused = step.ask ? await askArmBot(ctx, url, facts.head) : null;
  return refused ?? step.note;
}

/**
 * Whether a person holds the pull request at `url`, by `ctx`'s record, so the arm bot is not asked about it, which is then said (HEY-305).
 * @param ctx the pool's context
 * @param url the pull request's address
 */
function isNotToBeAsked(ctx: PoolContext, url: string): boolean {
  const held = askRefusal(ctx.settings.stateDir, url);
  if (held !== null) log(`${url}: the arm bot is not asked to merge it: ${held}`);
  return held !== null;
}

function keptNoteOf(entry: Entry, url: string): string | null {
  const kept = entry.retargets?.[url];
  return kept !== undefined && isStackMergeNote(kept) ? kept : null;
}

/**
 * Asks the arm bot to stack-merge the pull request at `url` at `head`, and remembers that it did.
 * @param ctx the pool's context
 * @param url the pull request's address
 * @param head the head the merge is asked for
 * @returns the note to show when the ask was refused (it is made again on the next sweep), or null once it was made
 */
async function askArmBot(ctx: PoolContext, url: string, head: string): Promise<string | null> {
  const asked = await attemptAsync(() => requestArmBot(ctx, url, head));
  if (asked.ok) return null;
  log(`${url}: the arm bot could not be asked to merge it: ${messageOf(asked.error)}`);
  return handBackNote(url, messageOf(asked.error));
}

async function requestArmBot(ctx: PoolContext, url: string, head: string): Promise<void> {
  const request = stackMergeRequestOf(url);
  if (request === null) throw new Error("it is not a GitHub pull request address");
  await ctx.codeHost.requestStackMerge?.(request);
  ctx.stackMergeAsked.set(url, { head, at: ctx.now() });
  log(`${url}: approved and green in a stack, so the arm bot was asked to merge it with the stack merge`);
}

/**
 * What the code host says of a pull request's stack, read once for the sweep of a run and kept for whoever asks next. A code host that cannot say reads as null.
 * @param ctx the pool's context
 * @param url the pull request's address
 * @param read the sweep's reads, by address
 */
export async function factsOf(ctx: PoolContext, url: string, read: Map<string, StackMergeFacts | null>): Promise<StackMergeFacts | null> {
  if (!read.has(url)) read.set(url, (await ctx.codeHost.stackMergeFactsOf?.(url)) ?? null);
  return read.get(url) ?? null;
}
