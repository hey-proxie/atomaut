// @ts-check
/**
 * The `webhook` source of change hints: the deliveries the receiver stored, looked for every two seconds (HEY-287).
 *
 * A RECEIVER THAT IS DOWN CHANGES NO TIMER: the source says so once, and the board polls as it does on any host. Deliveries it stored before it went down are still read, since a hint does no harm.
 */
import type { QueueLine } from "../../event-receiver.types.ts";
import { HEARTBEAT_MAX_AGE_SECONDS, readHeartbeatAgeSeconds } from "../../events/event-heartbeat.ts";
import { parseEvent } from "../../events/event-queue.ts";
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { hintOf, type ChangeHint, type ChangeHintSource } from "./hint.ts";
import { readTail } from "./queue-tail.ts";
import type { SourceBook } from "./source-book.ts";

/** How often the queue is looked at, in ms. */
export const LOOK_MS = 2_000;

/** The most delivery ids remembered, so one stored twice gives one hint. */
const REMEMBERED_IDS = 1_000;

export type WebhookSourceDeps = Readonly<{
  queuePath: string;
  cursorPath: string;
  now: () => number;
  log: (line: string) => void;
  /** Runs `run` every `ms`, and returns what stops it. */
  every: (run: () => void, ms: number) => () => void;
  /** Where each repository's source is kept: it is told of the receiver and the deliveries, and says which repository's deliveries are passed over. */
  book?: SourceBook;
}>;

type Report = (hints: readonly ChangeHint[]) => void;

/** What one source remembers between looks: the delivery ids hinted, and whether the receiver is down and a look is under way, each a flag that is in the set or not. */
type Memory = Readonly<{ seen: Set<string>; state: Set<"down" | "looking"> }>;

/**
 * The source over the queue `deps` names.
 * @param deps the files, the clock, the log and the timer
 */
export function webhookSource(deps: WebhookSourceDeps): ChangeHintSource & Readonly<{ look(report: Report): Promise<void> }> {
  const memory: Memory = { seen: new Set(), state: new Set() };
  const look = (report: Report): Promise<void> => oneLook(deps, memory, report);
  return { name: "webhook", look, start: (report) => deps.every(() => void look(report), LOOK_MS) };
}

/**
 * One look, unless one is under way. A look that fails is said, and the same lines are read again by the next.
 * @param deps the source's files, clock and log
 * @param memory what the source remembers
 * @param report who takes the hints
 */
async function oneLook(deps: WebhookSourceDeps, memory: Memory, report: Report): Promise<void> {
  if (memory.state.has("looking")) return;
  memory.state.add("looking");
  const looked = await attemptAsync(() => takeNew(deps, memory, report));
  memory.state.delete("looking");
  if (!looked.ok) deps.log(`change hints: the stored deliveries could not be read, and are looked for again: ${messageOf(looked.error)}`);
}

/**
 * Reports the hints of the lines not read yet, then moves the cursor past them. A delivery's id is remembered only once its hint is taken, so a report that fails is made again.
 * @param deps the source's files, clock and log
 * @param memory what the source remembers
 * @param report who takes the hints
 */
async function takeNew(deps: WebhookSourceDeps, memory: Memory, report: Report): Promise<void> {
  await deps.book?.refresh();
  await noteHeartbeat(deps, memory);
  const tail = await readTail(deps);
  const fresh = unseenOf(deps, memory, tail.lines);
  await deps.book?.noteDeliveries([...fresh.values()]);
  const hints = [...fresh.values()].flatMap((delivery) => hintOf(delivery) ?? []).filter(({ repo }) => deps.book?.passesOver(repo) !== true);
  if (hints.length > 0) report(hints);
  for (const id of fresh.keys()) remember(memory.seen, id);
  await tail.commit();
}

/**
 * The deliveries of the stored `lines` not hinted yet, each id once. A line that is not a delivery is counted, said and passed over.
 * @param deps the source's log
 * @param memory the delivery ids already hinted
 * @param lines the stored lines
 */
function unseenOf(deps: WebhookSourceDeps, memory: Memory, lines: readonly string[]): ReadonlyMap<string, QueueLine> {
  const deliveries = lines.map(parseEvent);
  const read = deliveries.filter((delivery) => delivery !== null);
  if (read.length < deliveries.length) deps.log(`change hints: stored lines that are no delivery, passed over: ${deliveries.length - read.length}`);
  return new Map(read.filter(({ deliveryId }) => !memory.seen.has(deliveryId)).map((delivery) => [delivery.deliveryId, delivery]));
}

/**
 * Adds `id` to the ids `seen`, forgetting the oldest past {@link REMEMBERED_IDS}.
 * @param seen the remembered ids
 * @param id the delivery's id
 */
function remember(seen: Set<string>, id: string): void {
  seen.add(id);
  if (seen.size > REMEMBERED_IDS) seen.delete(seen.values().next().value as string);
}

/**
 * Tells the book whether the receiver is up, and says when its heartbeat goes old, and when it comes back.
 * @param deps the queue, whose heartbeat is beside it, the clock, the log and the book
 * @param memory whether the receiver was last seen down
 */
async function noteHeartbeat(deps: WebhookSourceDeps, memory: Memory): Promise<void> {
  const age = await readHeartbeatAgeSeconds(`${deps.queuePath}.alive`, deps.now());
  const down = age === null || age >= HEARTBEAT_MAX_AGE_SECONDS;
  deps.book?.receiverIs(down ? "down" : "up");
  if (down === memory.state.has("down")) return;
  if (down) memory.state.add("down");
  else memory.state.delete("down");
  const old = age === null ? "absent" : `${age} s old`;
  deps.log(down ? `change hints: the event receiver's heartbeat is ${old}, so the board learns of GitHub changes by its timers` : "change hints: the event receiver is up again");
}
