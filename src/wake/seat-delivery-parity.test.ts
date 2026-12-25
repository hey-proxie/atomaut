// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every herdr call here is a recording fake; no case asks which GitHub account the host declares
/**
 * HEY-129: THE EARLY DELIVERY TYPES WHAT THE TICK WOULD. `ticket-mode/seat-prompt/seat-delivery.ts` delivers to one standing seat without the tick's
 * `deliver`, so both are driven here over identical queues and must say the same words to the seat, log the same delivered lines and leave the same queue
 * behind. A refused line's words differ (the delivery says why as `prompt:session` does), so those are not compared.
 *
 * On the row-mode side, so that a change to `wake/` runs it and the ticket side imports no `wake/` module. ADR 0019 step 6 deletes it with `src/wake/`.
 */

import type { QueueDelivery, SeatOrder } from "./seat-delivery-parity.types.ts";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { herdrAgentName } from "../agents/herdr-agents.ts";
import { queueHandoff, readHandoffs } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import { deliverToSeat } from "../ticket-mode/seat-prompt/seat-delivery.ts";
import { deliverHandoffs } from "./session-endings.ts";

const scratch = mkdtempSync(join(tmpdir(), "seat-delivery-parity-"));
const NOW = 1_800_000_000_000;
/** Both deliveries stamp the order id and the drop with `Date.now`, so the clock is held still for the two to be compared byte for byte. */
const realNow = Date.now;
Date.now = () => NOW;
after(() => {
  Date.now = realNow;
  rmSync(scratch, { recursive: true, force: true });
});

const agents = (status: string) => [{ label: "liaison", status }];
const clock = { now: () => NOW, lastOrderAt: () => null, recordOrder: () => {} };
const fakes = { sleep: () => {}, contextRoot: scratch, clock };

const byTick = (status: string): QueueDelivery => (queuePath, run) =>
  deliverHandoffs(readHandoffs(queuePath), { agents: agents(status), roster: [] }, { ...fakes, run, queuePath, now: NOW });
const toSeat = (status: string): QueueDelivery => (queuePath, run) =>
  deliverToSeat(readHandoffs(queuePath), agents(status), { ...fakes, label: "liaison", run, queuePath, now: NOW });

/** What `deliver` says to the seat from a fresh queue of `orders`, kept in the scratch directory `name`, the lines it logs as sent and the queue it leaves, as the bytes on disk. */
function delivered(name: string, orders: SeatOrder[], deliver: QueueDelivery) {
  const queuePath = join(scratch, name, "queue");
  for (const order of orders) queueHandoff(queuePath, { session: "liaison", decision: true, now: NOW - 600_000, ...order });
  const calls: string[][] = [];
  const { sent } = deliver(queuePath, (commandArguments) => { calls.push(commandArguments); return ""; });
  return { calls: calls.filter((commandArguments) => commandArguments.includes(herdrAgentName("liaison"))), sent, queue: readFileSync(queuePath, "utf8") };
}

const CASES: [string, string, SeatOrder[]][] = [
  ["one order", "idle", [{ prompt: "tell <you> this" }]],
  ["two orders", "idle", [{ prompt: "the first" }, { prompt: "the second" }]],
  ["a resumed order", "done", [{ prompt: "carry on", resume: true }]],
  ["a working seat", "working", [{ prompt: "not yet" }]],
];

for (const [name, status, orders] of CASES) {
  test(`the delivery to one seat says what the tick says and leaves the same queue: ${name}`, () => {
    const tick = delivered(`${name} tick`, orders, byTick(status));
    const seat = delivered(`${name} seat`, orders, toSeat(status));
    assert.equal(tick.calls.length > 0, status !== "working", "the control: the tick does type into a free seat");
    assert.deepEqual(seat.calls, tick.calls);
    assert.deepEqual(seat.sent, tick.sent);
    assert.equal(seat.queue, tick.queue);
  });
}
