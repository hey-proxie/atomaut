/**
 * The FYIs that are dropped when they go stale, and the held FYIs that ride a gate order to the seat it is addressed to, with the text they add.
 */
import { FYI_STALE_MS, dropHandoffs } from "../seat-reset.ts";
import { waitedFor } from "../../ticket-mode/seat-prompt/handoff-queue.ts";
import { fitBatch } from "../../ticket-mode/seat-prompt/handoff-batch.ts";

/**
 * DROP THE EXPIRED FYIs, SAYING SO. `dropHandoffs` appends a retirement and the text stays in the log, so a drop loses nothing a person cannot read back.
 * @param expired the FYIs past their age, to drop
 * @param queuePath the queue file the drops are written to
 * @param seams the seams a caller may replace
 * @param seams.drop retires the FYIs from the queue
 * @param seams.say writes each dropped FYI's line, on stderr by default
 * @param seams.now the time, in milliseconds
 */
export function dropExpiredFyis(expired: readonly { id: string; session: string; prompt: string; queuedAt?: number; }[], queuePath: string, { drop = dropHandoffs, say = (line) => { process.stderr.write(line); }, now = Date.now() }: { drop?: typeof dropHandoffs; say?: (line: string) => void; now?: number; } = {}) {
  if (expired.length === 0) return;
  drop(queuePath, expired.map((f) => f.id));
  for (const fyi of expired) say(expiredFyiLine(fyi, now));
}

/**
 * The line a tick prints for an FYI it dropped unread: which seat, how old, and the opening of what it said, so the author can put it on a row.
 * @param fyi the FYI that was dropped
 * @param fyi.id its id
 * @param fyi.session the seat it was written for
 * @param fyi.prompt its text
 * @param fyi.queuedAt when it was queued, in milliseconds
 * @param now the time the line is printed, in milliseconds
 */
export function expiredFyiLine(fyi: { id: string; session: string; prompt: string; queuedAt?: number; }, now: number = Date.now()) {
  const first = fyi.prompt.replace(/\s+/g, " ").slice(0, 100);
  return `DROPPED FYI ${fyi.id} to ${fyi.session}: queued ${waitedFor(now - Number(fyi.queuedAt ?? now))} ago and no real order reached the seat inside `
    + `${Math.round(FYI_STALE_MS / 3_600_000)}h, so it asked nothing and is now stale. It began: "${first}"\n`;
}

/**
 * RETIRE THE FYIs A GATE ORDER CARRIED, once `deliver` has recorded that order as sent. A recipient that is not the addressed seat (`record`'s second
 * argument, #3568's re-route) did not receive what was written to the addressed one, so those FYIs stay held.
 * @param ids the ids of the FYIs the order carried
 * @param recipient the seat the order reached, when it was not the addressed seat
 * @param options the queue file the FYIs are retired from, and what retires them
 * @param options.queuePath the queue file the FYIs are retired from
 * @param options.drop retires the FYIs from the queue
 */
export function retireRiddenFyis(ids: readonly string[] | undefined, recipient: string | undefined, { queuePath, drop = dropHandoffs }: { queuePath: string; drop?: typeof dropHandoffs; }) {
  if (ids === undefined || recipient !== undefined) return;
  drop(queuePath, [...ids]);
}

/** How many bytes of held FYIs ride one gate order: well inside {@link HANDOFF_BATCH_BYTES}, which the order's own text also spends from. */
const FYI_RIDE_BYTES = 16 * 1024;

/**
 * LET THE HELD FYIs RIDE THE GATE'S OWN ORDERS (#3562): each order addressed to a seat that has some takes them, up to {@link FYI_RIDE_BYTES}, and the
 * ids come back keyed by the order's causeKey so the caller retires them only when `deliver` records that order as sent. An order that is refused,
 * deferred or re-routed to a different seat carries nothing away: its FYIs stay held for the next tick.
 * @param orders the gate's orders, as they are delivered
 * @param held the FYIs held for a later tick
 * @param now the time, in milliseconds
 */
export function ridingGateOrders<GateOrder extends {session: string, causeKey: string, prompt: string}, F extends {id: string, session: string, prompt: string, queuedAt?: number}>(orders: readonly GateOrder[], held: readonly F[], now: number = Date.now()): { orders: GateOrder[]; rides: Map<string, string[]>; } {
  const rides: Map<string, string[]> = new Map();
  const taken = new Set();
  const carrying = orders.map((order) => rideOn({ order, held, taken, rides, now }));
  return { orders: carrying, rides };
}

function rideOn<GateOrder extends {session: string, causeKey: string, prompt: string}, F extends {id: string, session: string, prompt: string, queuedAt?: number}>({ order, held, taken, rides, now }: { order: GateOrder; held: readonly F[]; taken: Set<unknown>; rides: Map<string, string[]>; now: number; }): GateOrder {
  const mine = held.filter((f) => f.session === order.session && !taken.has(f.session));
  if (mine.length === 0) return order;
  taken.add(order.session);
  const { take } = fitBatch(mine, FYI_RIDE_BYTES, { now });
  rides.set(order.causeKey, take.map((f) => f.id));
  return { ...order, prompt: `${order.prompt}\n\n${fyiSection(take, now)}` };
}

/**
 * THE HELD FYIs, AS A SECTION OF THE ORDER THEY RIDE IN. It says they ask nothing and are readings at the moment they were sent, because that is
 * what separates luggage from the order the seat was woken for.
 * @param fyis the FYIs riding the order
 * @param now the time, in milliseconds
 */
function fyiSection(fyis: readonly { prompt: string; queuedAt?: number; }[], now: number) {
  const items = fyis.map((f, i) => `FYI ${i + 1} (queued ${waitedFor(now - Number(f.queuedAt ?? now))} ago):\n${f.prompt}`);
  return `WAITING FOR YOUR NEXT ORDER, THIS ONE: ${fyis.length} FYI${fyis.length === 1 ? "" : "s"} that asked nothing of you and so did not wake you. `
    + `Each is a reading at the moment it was sent -- re-read anything it names.\n\n${items.join("\n\n")}`;
}
