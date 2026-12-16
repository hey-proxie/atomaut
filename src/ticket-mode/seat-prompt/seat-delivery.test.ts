// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every herdr call here is a recording fake; no case asks which GitHub account the host declares
/**
 * HEY-129: the delivery to one standing seat, over a recording herdr, a fixed `now`, a fake order clock and a temp queue file.
 *
 * The roster is the fixture host's (the test runner lays it): its `liaison` is a lead seat that is not persistent, so an order with no recent one before it clears.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { queueHandoff, readHandoffs } from "./handoff-queue.ts";
import { deliverToSeat, type SeatDelivery } from "./seat-delivery.ts";

const scratch = mkdtempSync(join(tmpdir(), "seat-delivery-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let nextQueue = 0;

const NOW = 1_800_000_000_000;

type Case = Partial<SeatDelivery> & {
  status?: string | null;
  orders?: string[];
  resume?: boolean;
  /** What herdr throws instead of taking this text. */
  refuses?: (text: string) => string | null;
};

/** Of the delivery `held`: nothing was asked of herdr, nothing left the queue, no order was recorded, and the one line says `why`. */
function assertHeld(held: ReturnType<typeof delivery>, why: RegExp): void {
  assert.deepEqual(held.calls, []);
  assert.deepEqual(held.left(), held.queued);
  assert.deepEqual(held.recorded, []);
  assert.match(held.report.refused[0], why);
  assert.deepEqual([held.report.sent, held.report.ids], [[], []]);
}

/**
 * One delivery to the liaison, whose herdr status is `status` (`null`: it has no workspace), of a queue holding `orders`, queued as re-sends when `resume`.
 * herdr throws what `refuses` says of a text, and `overrides` replaces any of the delivery's own reads.
 */
function delivery({ status = "idle", orders = ["the chairman's message"], resume = false, refuses = () => null, ...overrides }: Case = {}) {
  nextQueue += 1;
  const queuePath = join(scratch, `run-${nextQueue}`, "queue");
  const queued = orders.map((prompt, at) => queueHandoff(queuePath, { session: "liaison", prompt, decision: true, resume, now: NOW - 600_000 + at }).id);
  const typed: string[] = [];
  const calls: string[][] = [];
  const recorded: string[] = [];
  const run = (args: string[]) => {
    calls.push(args);
    if (args[3] !== "prompt") return "";
    const refusal = refuses(args[5]);
    if (refusal !== null) throw new Error(refusal);
    typed.push(args[5]);
    return "";
  };
  const agents = status === null ? [] : [{ label: "liaison", status }];
  const report = deliverToSeat(readHandoffs(queuePath), agents, {
    label: "liaison", queuePath, run, sleep: () => {}, contextRoot: scratch, now: NOW,
    clock: { now: () => NOW, lastOrderAt: () => null, recordOrder: (label) => recorded.push(label) },
    ...overrides,
  });
  return { report, queued, typed, calls, recorded, left: () => readHandoffs(queuePath).map((entry) => entry.id) };
}

test("an idle seat is cleared, typed the order once, and the order leaves the queue", () => {
  const sent = delivery();
  assert.equal(sent.typed.length, 2);
  assert.equal(sent.typed[0], "/clear");
  assert.match(sent.typed[1], /the chairman's message/);
  assert.deepEqual(sent.left(), []);
  assert.deepEqual(sent.recorded, ["liaison"]);
  assert.deepEqual(sent.report, { sent: [`liaison <- ${sent.queued[0]}`], refused: [], ids: sent.queued });
});

test("a seat that is working, blocked or absent is not typed into, and its order stays queued", () => {
  const cases = [["working", /"liaison" is working/], ["blocked", /"liaison" is blocked/], [null, /no session named "liaison"/]] as const;
  for (const [status, why] of cases) assertHeld(delivery({ status }), why);
});

test("a seat out of allowance is not typed into, and its order stays queued", () => {
  const held = delivery({ unavailable: (label) => `"${label}" is out of usage allowance` });
  assert.deepEqual(held.calls, []);
  assert.deepEqual(held.left(), held.queued);
  assert.deepEqual(held.report.refused, [`${held.queued[0]}: "liaison" is out of usage allowance`]);
});

test("a resumed order is typed with no /clear before it, and its line says so", () => {
  const sent = delivery({ resume: true });
  assert.equal(sent.typed.length, 1);
  assert.match(sent.typed[0], /the chairman's message/);
  assert.deepEqual(sent.report.sent, [`liaison <- ${sent.queued[0]} (no clear)`]);
});

test("a prompt herdr refuses drops nothing and records no order", () => {
  const refused = delivery({ refuses: (text) => (text === "/clear" ? null : "agent_blocked") });
  assert.deepEqual(refused.left(), refused.queued);
  assert.deepEqual(refused.recorded, []);
  assert.deepEqual(refused.report.refused, [`${refused.queued[0]}: herdr refused the prompt to "liaison" (agent_blocked)`]);
});

test("a /clear herdr refuses for a gone agent stops the order; any other refusal rides on the delivered line", () => {
  const gone = delivery({ refuses: (text) => (text === "/clear" ? "agent_not_found" : null) });
  assert.deepEqual(gone.typed, []);
  assert.deepEqual(gone.left(), gone.queued);
  assert.match(gone.report.refused[0], /\/clear refused.*agent_not_found/);
  const busy = delivery({ refuses: (text) => (text === "/clear" ? "agent_blocked" : null) });
  assert.deepEqual(busy.left(), []);
  assert.match(busy.report.sent[0], /\[liaison: \/clear refused.*agent_blocked/);
});

test("two orders arrive as one batch whose header says so, and both leave the queue", () => {
  const sent = delivery({ orders: ["the first order", "the second order"] });
  const prompts = sent.typed.filter((text) => text !== "/clear");
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /2 ORDERS WERE QUEUED FOR YOU[\s\S]*the first order[\s\S]*the second order/);
  assert.deepEqual(sent.report.ids, sent.queued);
  assert.deepEqual(sent.left(), []);
});
