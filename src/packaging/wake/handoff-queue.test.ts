// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: defaultGh -- `wake.ts`'s only `execFileSync("gh", ...)` (the escalation half's runner, `escalateStuck`'s default `run`) lives at a private, unexported binding this file never calls: every herdr seam here is handed an injected `run`, including the subprocess ticks at the foot of this file, whose stuck array is always empty so `escalateStuck` never iterates into it. What row mode asks of GitHub (the escalation's label, the drop's comment, the rows an engineer holds) is the fake code host's world (A11-160, step 9).
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterGate, GATE, EXIT as TICK_EXIT } from "../../work-tick-program.ts";
import { handoffId, handoffQueuePath, ledgerPathFrom, readHandoffs, queueHandoff, dropHandoffs, staleHandoffs, nothingToDeliver, HANDOFF_STALE_MS, HANDOFF_QUEUE_FILE } from "../../wake/seat-reset.ts";
import { handoffOrder } from "../../wake/session-endings.ts";
import { homeHostConfig } from "../../host/host-config.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { deliverHandoffs, agents, ROSTER, HANDOFF, recorder } from "./stand-ins-fixture.ts";
import type { WrittenFile } from "./handoff-queue.types.ts";

afterEach(() => forgetActivation());

test("an authored order's identity is its TARGET and its TEXT, and nothing else", () => {
  assert.equal(handoffId("reviewer", "Draft #1963"), handoffId("reviewer", "Draft #1963"));
  assert.notEqual(handoffId("reviewer", "Draft #1963"), handoffId("reviewer", "Draft #1965"));
  assert.notEqual(handoffId("reviewer", "Draft #1963"), handoffId("reviewer-2", "Draft #1963"));
  assert.match(handoffId("reviewer", "x"), /^handoff\/reviewer\/[0-9a-f]{8}$/,
    "and it names the target in the clear, so a queue is readable by eye");
});

test("the queue sits beside the ledger, under the SAME --ledger both halves are given", () => {
  assert.equal(handoffQueuePath("/var/x/wake-ledger"), `/var/x/${HANDOFF_QUEUE_FILE}`);
  assert.equal(ledgerPathFrom(["--ledger=/tmp/l"]), "/tmp/l");
  assert.equal(ledgerPathFrom([]), join(homeHostConfig().stateDir ?? "", "wake-ledger"));
});

test("queueing APPENDS -- two authors at once both land, with no lock between them", () => {
  const writes: WrittenFile[] = [];
  const entry = queueHandoff("/q/handoffs", {
    session: "reviewer", prompt: "Draft #1963", now: 1_000,
    write: ((p: string, d: string, o: unknown) => { writes.push({ path: p, data: d, opts: o }); }) as never,
    mkdir: (() => undefined) as never,
  });
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].opts, { flag: "a" }, "O_APPEND, not read-modify-write: there is no lock");
  assert.equal(JSON.parse(writes[0].data).id, entry.id);
  assert.equal(entry.queuedAt, 1_000, "and the entry carries when it started waiting");
});

test("a duplicate collapses on READ, and the FIRST queuedAt survives", () => {
  const raw = [JSON.stringify({ ...HANDOFF, queuedAt: 1_000 }),
    JSON.stringify({ ...HANDOFF, queuedAt: 9_000 })].join("\n");
  const got = readHandoffs("q", (() => raw) as never);
  assert.equal(got.length, 1);
  assert.equal(got[0].queuedAt, 1_000);
});

test("a missing queue is empty; an unreadable one is NOT, and a malformed line THROWS", () => {
  const enoent = Object.assign(new Error("no such file"), { code: "ENOENT" });
  assert.deepEqual(readHandoffs("/nonexistent", (() => { throw enoent; }) as never), [],
    "nobody has queued anything yet -- the ordinary case");
  assert.throws(() => readHandoffs("/unreadable",
    (() => { throw Object.assign(new Error("denied"), { code: "EACCES" }); }) as never), /denied/);
  assert.throws(() => readHandoffs("q", (() => '{"session":"reviewer"}') as never),
    /missing id\/session\/prompt/);
});

test("A REFUSED HANDOFF STAYS QUEUED -- the assertion the whole row is about", () => {
  const { run, calls } = recorder();
  const dropped: string[][] = [];
  const out = deliverHandoffs([HANDOFF], { agents: agents({ reviewer: "working" }), roster: ROSTER }, { run, queuePath: "/q", drop: ((_p: string, ids: string[]) => { dropped.push(ids); }) as never });

  assert.deepEqual(out.sent, []);
  assert.deepEqual(out.refused, [`${HANDOFF.id}: "reviewer" is working`]);
  assert.deepEqual(dropped.flat(), [], "NOTHING was removed from the queue");
  assert.deepEqual(calls, [], "and the busy session was not typed at -- the refusal is load-bearing");
  assert.deepEqual([...out.busied], []);
});

test("a delivered handoff is CLEARED first, then prompted, then and only then dropped", () => {
  const { run, calls } = recorder();
  const dropped: string[][] = [];
  const out = deliverHandoffs([HANDOFF], { agents: agents({ reviewer: "idle" }), roster: ROSTER }, { run, queuePath: "/q", now: 1_000,
      drop: ((_p: string, ids: string[]) => { dropped.push(ids); }) as never });

  assert.deepEqual(out.sent, [`reviewer <- ${HANDOFF.id}`]);
  assert.deepEqual(out.refused, []);
  const verbs = calls.map((a) => a.slice(2).join(" "));
  assert.equal(verbs[0], "agent prompt reviewer /clear", "the clear is why this command exists at all");
  assert.match(String(verbs.at(-1)), /^agent prompt reviewer You are `reviewer`/,
    "and the order arrives addressed, exactly as one the gate derived would");
  assert.deepEqual(dropped, [[HANDOFF.id]]);
  assert.deepEqual([...out.busied], ["reviewer"],
    "and the session is marked busy, so the gate's own orders this tick go elsewhere");
});

test("a delivered order tells its reader HOW LONG it waited", () => {
  const order = handoffOrder(HANDOFF, HANDOFF.queuedAt + 40 * 60_000);
  assert.equal(order.session, "reviewer");
  assert.equal(order.causeKey, HANDOFF.id);
  assert.ok(order.prompt.startsWith("Draft #1963"), "the author's own words come first, unaltered");
  assert.match(order.prompt, /Queued 40 minute\(s\) ago/);
  assert.match(order.prompt, /a head may have moved since/);
});

test("DELIVERY APPENDS, so nothing a concurrent author wrote can be collateral of it", () => {
  const writes: Omit<WrittenFile, "path">[] = [];
  dropHandoffs("/q", [HANDOFF.id], { now: 5_000,
    write: ((_p: string, d: string, o: unknown) => { writes.push({ data: d, opts: o }); }) as never });

  assert.equal(writes.length, 1, "one short write, which is what makes O_APPEND atomic");
  assert.deepEqual(writes[0].opts, { flag: "a" },
    "THE ASSERTION THE FIX IS: no truncating write exists on this path at all");
  assert.deepEqual(JSON.parse(writes[0].data.trim()), { delivered: HANDOFF.id, at: 5_000 });
});

test("the reviewer's own reproduction: an append DURING the drop survives it", () => {
  const onDisk: string[] = [JSON.stringify(HANDOFF)];
  const racer = { id: "handoff/ceo/deadbeef", session: "ceo", prompt: "later", queuedAt: 2_000 };
  dropHandoffs("/q", [HANDOFF.id], {
    write: ((_p: string, data: string) => {
      onDisk.push(JSON.stringify(racer), data.trim());
    }) as never,
  });

  const left = readHandoffs("/q", (() => onDisk.join("\n")) as never);
  assert.deepEqual(left.map((h) => h.id), [racer.id],
    "the delivered order is retired and the order queued during the tick is still there");
});

test("a delivered line retires only what PRECEDES it -- the same order sent again is live", () => {
  const again = { ...HANDOFF, queuedAt: 9_000 };
  const raw = [JSON.stringify(HANDOFF), JSON.stringify({ delivered: HANDOFF.id, at: 5_000 }),
    JSON.stringify(again)].join("\n");
  assert.deepEqual(readHandoffs("q", (() => raw) as never), [again],
    "and it carries the SECOND queuedAt -- this is a new wait, not a resumed one");

  const done = [JSON.stringify(HANDOFF), JSON.stringify({ delivered: HANDOFF.id, at: 5_000 })].join("\n");
  assert.deepEqual(readHandoffs("q", (() => done) as never), [],
    "the control: delivered and not re-sent reads as an empty queue");
});

test("dropping nothing writes nothing -- an empty delivery never touches the queue", () => {
  const writes: unknown[] = [];
  dropHandoffs("/q", [], { write: ((...arguments_: unknown[]) => { writes.push(arguments_); }) as never });
  assert.deepEqual(writes, [], "an empty delivery must not write");
});

function assertQueuedDuringTickSurvives(path: string) {
  const first = queueHandoff(path, { session: "reviewer", prompt: "Draft #1963", now: 1_000 });
  const beingDelivered = readHandoffs(path);
  const second = queueHandoff(path, { session: "ceo", prompt: "later", now: 2_000 });
  dropHandoffs(path, beingDelivered.map((h) => h.id));

  assert.deepEqual(readHandoffs(path).map((h) => h.id), [second.id],
    "the delivered order is gone and the one queued during the tick survived it");
  assert.match(readFileSync(path, "utf8"), new RegExp(`"delivered":"${first.id.replaceAll('/', String.raw`\/`)}"`),
    "and the delivery is recorded as a line of its own, never as a line removed");
}

test("ON A REAL FILE: queue, queue again mid-tick, deliver one -- and the other is still there", () => {
  const directory = mkdtempSync(join(tmpdir(), "wake-handoffs-"));
  try {
    assertQueuedDuringTickSurvives(join(directory, HANDOFF_QUEUE_FILE));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("an order nobody ever takes is NAMED, never silently held", () => {
  const now = 10 * 60 * 60 * 1000;
  const fresh = { ...HANDOFF, queuedAt: now - 60_000 };
  const old = { ...HANDOFF, id: "handoff/ceo/1", queuedAt: now - HANDOFF_STALE_MS - 1 };
  assert.deepEqual(staleHandoffs([fresh], now).map((h) => h.id), [],
    "a minute old is the ordinary case, and must not be shouted about");
  assert.deepEqual(staleHandoffs([fresh, old], now).map((h) => h.id), ["handoff/ceo/1"]);
});

test("A QUIET GATE STILL RUNS wake WHEN AN ORDER IS QUEUED", () => {
  assert.deepEqual(afterGate(GATE.QUIET), { deliver: false, exit: TICK_EXIT.QUIET },
    "an empty queue is still a quiet tick");
  assert.deepEqual(afterGate(GATE.QUIET, { queued: 0 }), { deliver: false, exit: TICK_EXIT.QUIET });
  const queued = afterGate(GATE.QUIET, { queued: 2 });
  assert.equal(queued.deliver, true);
  assert.match(String(queued.why), /2 authored order\(s\) are queued/);
  assert.equal(afterGate(GATE.CANNOT_ASK, { queued: 2 }).deliver, false,
    "a gate that could not ask still stops the tick -- a queued order is not a reason to guess");
});

test("an empty stdin is NOT a quiet tick while an order is queued", () => {
  assert.equal(nothingToDeliver([], []), true, "no orders and no queue really is a quiet tick");
  assert.equal(nothingToDeliver([], [HANDOFF]), false, "a queued order is work with no gate order behind it");
  assert.equal(nothingToDeliver([{ causeKey: "k" }], []), false);
});
