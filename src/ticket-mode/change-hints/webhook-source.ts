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
import { hintOf } from "./hint.ts";
import type { ChangeHintSource } from "./hint.types.ts";
import { readTail } from "./queue-tail.ts";
import type { WebhookSourceDependencies, Report, Memory } from "./webhook-source.types.ts";
import type { Looker } from "./webhook-source.types.ts";

/** How often the queue is looked at, in ms. */
export const LOOK_MS = 2_000;

/** The most delivery ids remembered, so one stored twice gives one hint. */
const REMEMBERED_IDS = 1_000;

/**
 * The source over the queue `deps` names.
 * @param dependencies the files, the clock, the log and the timer
 */
export function webhookSource(dependencies: WebhookSourceDependencies): ChangeHintSource & Looker {
  const memory: Memory = { seen: new Set(), state: new Set() };
  const look = (report: Report): Promise<void> => oneLook(dependencies, memory, report);
  // eslint-disable-next-line unicorn/no-array-method-this-argument -- `every` is the injected timer of the dependencies, not Array#every
  return { name: "webhook", look, start: (report) => dependencies.every(() => void look(report), LOOK_MS) };
}

/**
 * One look, unless one is under way. A look that fails is said, and the same lines are read again by the next.
 * @param dependencies the source's files, clock and log
 * @param memory what the source remembers
 * @param report who takes the hints
 */
async function oneLook(dependencies: WebhookSourceDependencies, memory: Memory, report: Report): Promise<void> {
  if (memory.state.has("looking")) return;
  memory.state.add("looking");
  const looked = await attemptAsync(() => takeNew(dependencies, memory, report));
  memory.state.delete("looking");
  if (!looked.ok) dependencies.log(`change hints: the stored deliveries could not be read, and are looked for again: ${messageOf(looked.error)}`);
}

/**
 * Reports the hints of the lines not read yet, then moves the cursor past them. A delivery's id is remembered only once its hint is taken, so a report that fails is made again.
 * @param dependencies the source's files, clock and log
 * @param memory what the source remembers
 * @param report who takes the hints
 */
async function takeNew(dependencies: WebhookSourceDependencies, memory: Memory, report: Report): Promise<void> {
  await dependencies.book?.refresh();
  await noteHeartbeat(dependencies, memory);
  const tail = await readTail(dependencies);
  const fresh = unseenOf(dependencies, memory, tail.lines);
  await dependencies.book?.noteDeliveries(fresh.values().toArray());
  const hints = fresh.values().toArray().flatMap((delivery) => hintOf(delivery) ?? []).filter(({ repo: repository }) => dependencies.book?.passesOver(repository) !== true);
  if (hints.length > 0) report(hints);
  for (const id of fresh.keys()) remember(memory.seen, id);
  await tail.commit();
}

/**
 * The deliveries of the stored `lines` not hinted yet, each id once. A line that is not a delivery is counted, said and passed over.
 * @param dependencies the source's log
 * @param memory the delivery ids already hinted
 * @param lines the stored lines
 */
function unseenOf(dependencies: WebhookSourceDependencies, memory: Memory, lines: readonly string[]): ReadonlyMap<string, QueueLine> {
  const deliveries = lines.map(parseEvent);
  const read = deliveries.filter((delivery) => delivery !== null);
  if (read.length < deliveries.length) dependencies.log(`change hints: stored lines that are no delivery, passed over: ${deliveries.length - read.length}`);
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
 * @param dependencies the queue, whose heartbeat is beside it, the clock, the log and the book
 * @param memory whether the receiver was last seen down
 */
async function noteHeartbeat(dependencies: WebhookSourceDependencies, memory: Memory): Promise<void> {
  const age = await readHeartbeatAgeSeconds(`${dependencies.queuePath}.alive`, dependencies.now());
  const isDown = age === null || age >= HEARTBEAT_MAX_AGE_SECONDS;
  dependencies.book?.receiverIs(isDown ? "down" : "up");
  if (isDown === memory.state.has("down")) return;
  if (isDown) memory.state.add("down");
  else memory.state.delete("down");
  const old = age === null ? "absent" : `${age} s old`;
  dependencies.log(isDown ? `change hints: the event receiver's heartbeat is ${old}, so the board learns of GitHub changes by its timers` : "change hints: the event receiver is up again");
}
