// @ts-check
/**
 * module: the board's side of following a ticket's priority (HEY-312): the read of the runs' tickets, and the write and the log of a change
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { AskedTickets } from "./follow-priority.types.ts";
import type { TicketText } from "../../plugins/contracts/tracker.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, update } from "../pool/pool-state.ts";
import { levelName, priorityRank } from "./order.ts";
import { withTicketPriorities } from "./ticket-priority.ts";
import type { TextsRead, TextsReading } from "./follow-priority.types.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";


/**
 * Ask `read`, the refresh's reading of the tracker's `texts`, about the `watched` tickets and those of every run of `context` that is not finished, move each run to the priority it gives, and return what it gave. It moves them before the caller follows any description,
 * so a re-plan that fails there cannot lose a priority. Nothing is asked when there is no ticket to ask about.
 */
export async function textsFollowingPriorities(context: PoolContext, read: TextsRead, watched: readonly string[]): Promise<ReadonlyMap<string, TicketText>> {
  const unfinished = context.store.get().entries.filter(({ phase }) => phase !== "finished").map(({ ticket }) => ticket.key);
  const keys = [...new Set([...watched, ...unfinished])];
  if (keys.length === 0) return new Map();
  const unfinishedKeys = new Set(unfinished);
  const texts = await readTexts(context, (asked) => read(asked, unfinishedKeys), { keys, watched });
  followPriorities(context, texts);
  return texts;
}

/**
 * What `read` gives for `keys`, on the board of `context`. When it throws and `keys` asks for more than the `watched` ones, those are asked for alone, so one other ticket that cannot be read does not stop their descriptions being followed. THROWS when `keys` asks for
 * no more, or the `watched` ones cannot be read either.
 */
async function readTexts(context: PoolContext, read: TextsReading, { keys, watched }: AskedTickets): Promise<ReadonlyMap<string, TicketText>> {
  const all = await attemptAsync(() => read(keys));
  if (all.ok) {
    readAnswered(context, "priorities");
    return all.value;
  }
  if (keys.length === watched.length) throw all.error;
  readMissed(context, { key: "priorities", service: "linear", words: `the tickets of every unfinished run could not be read, so only the watched runs' are asked for until the next refresh: ${messageOf(all.error)}`, undone: "runs do not follow their tickets' priorities" });
  return watched.length === 0 ? new Map() : read(watched);
}

/** Move each run on the queue of `context` to the priority `texts` gives its ticket, and say each change. The queue is written only when one changed. */
function followPriorities(context: PoolContext, texts: ReadonlyMap<string, TicketText>): void {
  const { queue, changes } = withTicketPriorities(context.store.get(), texts);
  if (changes.length === 0) return;
  update(context, () => queue);
  for (const { key, from, to } of changes) log(`${key}: its ticket's priority changed in the tracker from ${levelName(priorityRank(from))} to ${levelName(priorityRank(to))}`);
}
