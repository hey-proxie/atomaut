/**
 * Split out of `src/packaging/wake.test.ts` (part 4) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterGate, GATE, EXIT as TICK_EXIT } from "../work-tick.ts";
import { addressed } from "../wake/fyi-queue.ts";
import {
  readHandoffs, queueHandoff, dropHandoffs, staleHandoffs, nothingToDeliver, HANDOFF_STALE_MS,
  HANDOFF_QUEUE_FILE,
} from "../wake/seat-reset.ts";
import { handoffOrder } from "../wake/session-endings.ts";
import {
  handoffBacklog, backlogReport, waitedFor, BATCH_WRAPPER_BYTES,
} from "../wake/fyi-queue.ts";
import { handoffBatches, PROMPT_ARG_MAX, HANDOFF_BATCH_BYTES } from "../wake/session-endings.ts";
import { forgetActivation } from "../plugins/active.ts";

import {
  HANDOFF, ROSTER, agents, backlogOf, deliverHandoffs, recorder,
} from "./wake.test.support.ts";

afterEach(() => forgetActivation());

test("A REFUSED HANDOFF STAYS QUEUED -- the assertion the whole row is about", () => {
  // The author is gone. If this tick drops the order because the reviewer is still busy, nothing else
  // in the world has a copy, and the draft is one nobody has been told about.
  const { run, calls } = recorder();
  const dropped: string[][] = [];
  const out = deliverHandoffs([HANDOFF], agents({ reviewer: "working" }), ROSTER,
    { run, queuePath: "/q", drop: ((_p: string, ids: string[]) => dropped.push(ids)) as never });

  assert.deepEqual(out.sent, []);
  assert.deepEqual(out.refused, [`${HANDOFF.id}: "reviewer" is working`]);
  assert.deepEqual(dropped.flat(), [], "NOTHING was removed from the queue");
  assert.deepEqual(calls, [], "and the busy session was not typed at -- the refusal is load-bearing");
  assert.deepEqual([...out.busied], []);
});

test("a delivered handoff is CLEARED first, then prompted, then and only then dropped", () => {
  const { run, calls } = recorder();
  const dropped: string[][] = [];
  const out = deliverHandoffs([HANDOFF], agents({ reviewer: "idle" }), ROSTER,
    { run, queuePath: "/q", now: 1_000,
      drop: ((_p: string, ids: string[]) => dropped.push(ids)) as never });

  assert.deepEqual(out.sent, [`reviewer <- ${HANDOFF.id}`]);
  assert.deepEqual(out.refused, []);
  const verbs = calls.map((a) => a.slice(2).join(" "));
  assert.equal(verbs[0], "agent prompt reviewer /clear", "the clear is why this command exists at all");
  assert.match(String(verbs.at(-1)), /^agent prompt reviewer You are `reviewer`/,
    "and the order arrives addressed, exactly as one the gate derived would");
  // REPORT BEFORE RECORD, read backwards: the queue IS the record, so removal is the receipt. A crash
  // between the prompt and this drop re-delivers -- visible -- rather than losing the order.
  assert.deepEqual(dropped, [[HANDOFF.id]]);
  assert.deepEqual([...out.busied], ["reviewer"],
    "and the session is marked busy, so the gate's own orders this tick go elsewhere");
});

test("a delivered order tells its reader HOW LONG it waited", () => {
  // A prompt written 40 minutes ago may name a head that has since moved, and `update-branch`
  // invalidates a verdict sha. Handing it over silently trades one invisible failure for another.
  const order = handoffOrder(HANDOFF, HANDOFF.queuedAt + 40 * 60_000);
  assert.equal(order.session, "reviewer");
  assert.equal(order.causeKey, HANDOFF.id);
  assert.ok(order.prompt.startsWith("Draft #1963"), "the author's own words come first, unaltered");
  assert.match(order.prompt, /Queued 40 minute\(s\) ago/);
  assert.match(order.prompt, /a head may have moved since/);
});

test("DELIVERY APPENDS, so nothing a concurrent author wrote can be collateral of it", () => {
  // #2009's blocker, pinned at its cause rather than at its symptom. The first cut re-read the queue and
  // rewrote it without the delivered ids, and an author appending between that read and that write lost
  // the append -- after `prompt-session.ts` had already printed `QUEUED` and `DO NOT RETRY` to the only
  // process holding a copy. A writer that only ever appends has no such window to lose anything in.
  const writes: { data: string; opts: unknown }[] = [];
  dropHandoffs("/q", [HANDOFF.id], { now: 5_000,
    write: ((_p: string, d: string, o: unknown) => writes.push({ data: d, opts: o })) as never });

  assert.equal(writes.length, 1, "one short write, which is what makes O_APPEND atomic");
  assert.deepEqual(writes[0].opts, { flag: "a" },
    "THE ASSERTION THE FIX IS: no truncating write exists on this path at all");
  assert.deepEqual(JSON.parse(writes[0].data.trim()), { delivered: HANDOFF.id, at: 5_000 });
});

test("the reviewer's own reproduction: an append DURING the drop survives it", () => {
  // Reproduced against the committed function by injecting an append into the write callback -- which
  // left the queue empty and the concurrent order gone. The same injection, run against this one.
  const onDisk: string[] = [JSON.stringify(HANDOFF)];
  const racer = { id: "handoff/ceo/deadbeef", session: "ceo", prompt: "later", queuedAt: 2_000 };
  dropHandoffs("/q", [HANDOFF.id], {
    write: ((_p: string, data: string) => {
      onDisk.push(JSON.stringify(racer));   // the author's append, landing mid-drop
      onDisk.push(data.trim());
    }) as never,
  });

  const left = readHandoffs("/q", (() => onDisk.join("\n")) as never);
  assert.deepEqual(left.map((h) => h.id), [racer.id],
    "the delivered order is retired and the order queued during the tick is still there");
});

test("a delivered line retires only what PRECEDES it -- the same order sent again is live", () => {
  // `handoffId` is a hash of the target and the text, so an author who sends the same words to the same
  // session twice a day apart sends the same id twice. A set of retired ids consulted out of order would
  // swallow the second one in silence, which is this row's own defect one layer down.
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
  // A tick that delivered nothing has nothing to say, and a line per tick would grow the file for no
  // information at all.
  const writes: unknown[] = [];
  dropHandoffs("/q", [], { write: ((...args: unknown[]) => { writes.push(args); }) as never });
  assert.deepEqual(writes, [], "an empty delivery must not write");
});

test("ON A REAL FILE: queue, queue again mid-tick, deliver one -- and the other is still there", () => {
  // The seams above prove the SHAPE of every write; this proves the two halves agree about a real file
  // with real `O_APPEND` semantics. The order is deliberately the losing one under the old code: the
  // second author's append lands after this tick would have read the queue, and before it writes.
  const dir = mkdtempSync(join(tmpdir(), "wake-handoffs-"));
  try {
    const path = join(dir, HANDOFF_QUEUE_FILE);
    const first = queueHandoff(path, { session: "reviewer", prompt: "Draft #1963", now: 1_000 });
    const beingDelivered = readHandoffs(path);          // the tick reads
    const second = queueHandoff(path, { session: "ceo", prompt: "later", now: 2_000 });
    dropHandoffs(path, beingDelivered.map((h) => h.id));  // ... and only then writes

    assert.deepEqual(readHandoffs(path).map((h) => h.id), [second.id],
      "the delivered order is gone and the one queued during the tick survived it");
    assert.match(readFileSync(path, "utf8"), new RegExp(`"delivered":"${first.id.replace(/\//g, "\\/")}"`),
      "and the delivery is recorded as a line of its own, never as a line removed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an order nobody ever takes is NAMED, never silently held", () => {
  // A target that never becomes free -- a session herdr reports `unknown`, a label never started --
  // would otherwise hold an order in silence, which is this row's own defect moved one file over.
  const now = 10 * 60 * 60 * 1000;
  const fresh = { ...HANDOFF, queuedAt: now - 60_000 };
  const old = { ...HANDOFF, id: "handoff/ceo/1", queuedAt: now - HANDOFF_STALE_MS - 1 };
  assert.deepEqual(staleHandoffs([fresh], now).map((h) => h.id), [],
    "a minute old is the ordinary case, and must not be shouted about");
  assert.deepEqual(staleHandoffs([fresh, old], now).map((h) => h.id), ["handoff/ceo/1"]);
});

test("A QUIET GATE STILL RUNS wake WHEN AN ORDER IS QUEUED", () => {
  // The case the queue exists for is a reviewer who is busy REVIEWING -- which is very often a tick with
  // nothing else outstanding. Exiting on the gate's code alone would hold the order back exactly when it
  // is the only work there is, and the author was told something would deliver it.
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
  // `main` exits QUIET on this, and the case a queued order exists for is a reviewer busy REVIEWING --
  // very often a tick with nothing else outstanding. Reading an empty stdin as an empty org would hold
  // the order back exactly when it is the only work there is.
  assert.equal(nothingToDeliver([], []), true, "no orders and no queue really is a quiet tick");
  assert.equal(nothingToDeliver([], [HANDOFF]), false, "a queued order is work with no gate order behind it");
  assert.equal(nothingToDeliver([{ causeKey: "k" }], []), false);
});

test("ONE DIALECT FOR A WAIT: minutes under the hour, hours above it", () => {
  // Two dialects would be read side by side in the same output. The minutes branch is `handoffOrder`'s
  // existing wording to the letter, so the sentence it has always printed is unchanged; "587 minute(s)"
  // is a number a reader has to do arithmetic on before it means anything.
  assert.equal(waitedFor(40 * 60_000), "40 minute(s)");
  assert.equal(waitedFor(0), "0 minute(s)");
  // A SMALL NEGATIVE PROVES NOTHING, and `npm run mutate` said so: `waitedFor(-5)` rounds to `-0`, which
  // a template literal prints as "0", so dropping the `Math.max(0, ms)` clamp is INVISIBLE at that
  // magnitude and the mutant survived. A clock that went backwards goes back by minutes or hours, not by
  // five milliseconds, and at that magnitude the clamp is the difference between "0 minute(s)" and
  // "-120 minute(s)" in a report somebody is meant to act on.
  assert.equal(waitedFor(-5), "0 minute(s)", "a clock that went backwards is not a negative wait");
  assert.equal(waitedFor(-2 * 3_600_000), "0 minute(s)",
    "and the magnitude that actually distinguishes the clamp: unclamped this reads -120 minute(s)");
  assert.equal(waitedFor(9.7 * 3_600_000), "9.7h", "the reading this row was filed on");
  assert.equal(waitedFor(60 * 60_000), "1.0h", "and the boundary belongs to hours");
});

test("THE BACKLOG IS A READING PER TARGET: count, oldest, and how many are stale", () => {
  // THE POSITIVE CONTROL for the empty case below -- this is the population being non-empty, and it is
  // the 2026-09-23 shape: one session holding everything while the others hold nothing.
  const now = 10 * 60 * 60 * 1000;
  // THE FRESH SESSION IS ALPHABETICALLY FIRST, DELIBERATELY. The first draft of this used `reviewer-2`,
  // which sorts after `product-manager` by name as well as by age -- so `sort by name` and `sort by worst
  // wait` agreed on the fixture and `npm run mutate` reported the name-sort mutant as a SURVIVOR. A
  // fixture where the two orderings agree cannot pin either of them.
  const got = handoffBacklog([...backlogOf("product-manager", 57, now),
    ...backlogOf("ceo", 1, now, 1)], now);

  assert.equal(got.length, 2, "one row per target, never one per order");
  assert.deepEqual(got.map((b) => b.session), ["product-manager", "ceo"],
    "WORST FIRST: the session whose oldest order has waited longest is the one to look at, and a "
    + "name sort would put `ceo` first");
  assert.equal(got[0].waiting, 57);
  assert.equal(waitedFor(got[0].oldestMs), "9.5h", "57 orders 10 minutes apart");
  assert.equal(got[0].stale, 46, "and how many of them passed the two-hour line");
  assert.equal(got[1].waiting, 1);
  assert.equal(got[1].stale, 0, "a one-minute-old order is the ordinary case");
});

test("equal ages sort by NAME, so the same queue prints the same way twice", () => {
  // `route`'s own rule, for its reason: a report that reorders itself between ticks cannot be diffed.
  const now = 1_000_000;
  const same = [{ id: "a", session: "zzz", prompt: "x", queuedAt: now - 5 },
    { id: "b", session: "aaa", prompt: "x", queuedAt: now - 5 }];
  assert.deepEqual(handoffBacklog(same, now).map((b) => b.session), ["aaa", "zzz"]);
  assert.deepEqual(handoffBacklog([...same].reverse(), now).map((b) => b.session), ["aaa", "zzz"]);
});

test("THE TICK REPORTS THE COUNT AND THE OLDEST AGE -- the row's own Acceptance", () => {
  const now = 10 * 60 * 60 * 1000;
  const lines = backlogReport(handoffBacklog(backlogOf("product-manager", 57, now), now)).join("");

  assert.match(lines, /QUEUE BACKLOG product-manager: 57 authored order\(s\) waiting/,
    "the count, per session, in the tick's own output rather than in a cache file read by hand");
  assert.match(lines, /oldest 9\.5h/, "and how long the oldest has waited");
  assert.match(lines, /46 over 2h/);
  assert.match(lines, /BETWEEN TASKS/,
    "with the one thing a count does not say: delivery waits on a state the TARGET controls");
  assert.doesNotMatch(lines, /handoff\/product-manager\/0001/,
    "and not 57 lines of ids, which is the shape that said nothing");
});

test("THE CONTROL: A QUIET QUEUE REPORTS NOTHING", () => {
  // Without this, every assertion above passes against a reporter that prints unconditionally, and the
  // tick grows a line that is noise on the overwhelming majority of ticks. This repo's Assertions rule
  // names where the positive control lives; it is the two tests immediately above.
  assert.deepEqual(handoffBacklog([]), []);
  assert.deepEqual(backlogReport([]), []);
  assert.deepEqual(backlogReport(handoffBacklog([])), []);
});

test("a backlog with nothing stale is reported WITHOUT the stalled-inbox warning", () => {
  // The warning is the loud half and it must stay loud. A queue two minutes deep is the mechanism
  // working, and shouting about it is how a reader learns to skip the line that matters.
  const now = 10 * 60 * 60 * 1000;
  const fresh = backlogReport(handoffBacklog(backlogOf("reviewer", 2, now, 1), now)).join("");
  assert.match(fresh, /QUEUE BACKLOG reviewer: 2 authored order\(s\) waiting/);
  assert.doesNotMatch(fresh, /over 2h/);
  assert.doesNotMatch(fresh, /BETWEEN TASKS/);
});

test("57 ORDERS FOR ONE SESSION ARE ONE DELIVERY, NOT 57 -- and all 57 are retired", () => {
  // THE THROUGHPUT DEFECT, pinned at its arithmetic. `deliver` marks a session `working` as soon as it
  // accepts a prompt, so the per-order loop this replaces sent ONE and refused 56 on every tick, for
  // ever. The old shape fails this on two counts at once: `refused` had 56 entries and `ids` had 1.
  const { run, calls } = recorder();
  const now = 10 * 60 * 60 * 1000;
  const out = deliverHandoffs(backlogOf("product-manager", 57, now),
    agents({ "product-manager": "idle" }), ROSTER, { run, now, queuePath: undefined });

  assert.equal(out.sent.length, 1, "one wake");
  assert.deepEqual(out.refused, [], "and nothing refused for being behind a session this tick just woke");
  assert.equal(out.ids.length, 57, "carrying every one of them");
  assert.equal(calls.filter((a) => a.includes("/clear")).length, 1,
    "AND CLEARED ONCE. 57 clears would have erased the context each previous order created (#1966)");
  const prompt = String(calls.at(-1)?.at(-1));
  assert.match(prompt, /57 ORDERS WERE QUEUED FOR YOU AND ARRIVE TOGETHER/);
  assert.match(prompt, /ORDER 1 of 57, queued 9\.5h ago/, "oldest first, each with its own age");
  assert.match(prompt, /ORDER 57 of 57, queued 10 minute\(s\) ago/);
  assert.match(prompt, /report 0\b/, "and every author's own words are in it");
  assert.match(prompt, /report 56\b/);
});

test("ONE order is still ONE order, with its own id and its own wording", () => {
  // The common case -- an author prompting one reviewer about one draft -- must not start reading like a
  // digest of itself, and `WOKE reviewer <- handoff/reviewer/1a2b3c4d` stays greppable back to the queue.
  const [only] = handoffBatches([HANDOFF], { now: HANDOFF.queuedAt + 40 * 60_000 });
  assert.equal(only.causeKey, HANDOFF.id, "not `batch-of-1`");
  assert.deepEqual(only.ids, [HANDOFF.id]);
  assert.equal(only.prompt, handoffOrder(HANDOFF, HANDOFF.queuedAt + 40 * 60_000).prompt,
    "byte-for-byte the sentence this file has printed since #1966");
  assert.doesNotMatch(only.prompt, /ARRIVE TOGETHER/);
});

test("A BATCH IS BOUNDED BY BYTES, AND THE KERNEL IS WHY", () => {
  // MEASURED ON THIS HOST 2026-09-23 by spawning `/bin/true` with arguments of increasing length:
  // 131,071 bytes is accepted and 131,072 is E2BIG -- `MAX_ARG_STRLEN`, 32 pages. `deliver` passes the
  // prompt as ONE argv entry. The queue that produced this row held 136,919 characters for one session,
  // so an unbounded "one delivery whose body is all 57 reports" would have failed E2BIG on the very
  // backlog it was written for.
  assert.equal(PROMPT_ARG_MAX, 131_072);
  assert.ok(HANDOFF_BATCH_BYTES * 2 <= PROMPT_ARG_MAX,
    "and the budget leaves the ceiling above it, because a single oversized order is taken anyway");

  const now = 10 * 60 * 60 * 1000;
  const big = backlogOf("product-manager", 40, now).map((h) => ({ ...h, prompt: "x".repeat(4_000) }));
  const [batch] = handoffBatches(big, { now, budget: HANDOFF_BATCH_BYTES });
  assert.equal(batch.ids.length, 15, "64 KiB of 4,000-byte reports, less what the framing costs");
  assert.ok(Buffer.byteLength(addressed(batch, "product-manager"), "utf8") < PROMPT_ARG_MAX,
    "THE ASSERTION THE BOUND IS FOR: what reaches execFileSync fits in one argument");
  assert.match(batch.prompt, /25 further order\(s\) for you did not fit/);
  assert.match(batch.prompt, /STILL QUEUED; the next tick brings them\. Nothing has been dropped/);
});

test("MANY TINY ORDERS OVERFLOW TOO, AND THE AUTHORED TEXT IS NOT WHAT THE KERNEL COUNTS", () => {
  // THE REVIEW BLOCKER ON #2125, PINNED. The budget used to charge only `h.prompt`, so 3,000 valid
  // ONE-BYTE orders cost 3,000 bytes of the 64 KiB and all 3,000 were carried -- while the argv that
  // `deliver` actually hands `execFileSync` rendered 165,408 bytes against the 131,072-byte ceiling.
  // The kernel refused it with E2BIG, herdr reported a refusal, `deliverHandoffs` retired nothing, and
  // the queue stalled exactly as this row describes. The per-order heading and the batch's own wrapper
  // are 50-odd bytes and 2 KB that nobody had charged for.
  //
  // THE FIXTURE IS THE CONFOUND THE OTHER BOUNDS TESTS LACK: their prompts are thousands of bytes each,
  // where framing is a rounding error and an uncharged heading changes no count. Here the framing is
  // FIFTY TIMES the authored text, so the two readings cannot agree.
  const now = 10 * 60 * 60 * 1000;
  const tiny = backlogOf("product-manager", 3_000, now, 1).map((h) => ({ ...h, prompt: "x" }));
  const [batch] = handoffBatches(tiny, { now, budget: HANDOFF_BATCH_BYTES });

  assert.equal(batch.ids.length, 1_280,
    "the batch is bounded by what it RENDERS, not by the 3,000 bytes its senders typed -- and the "
    + "EXACT count is pinned because the reserve is deliberately generous: an uncharged TERM (the "
    + "blank line between orders, the widest `of N` the batch can print) is absorbed by that slack "
    + "and hides, until the day somebody spends the slack on a longer header");
  const argv = Buffer.byteLength(addressed(batch, "product-manager"), "utf8");
  assert.ok(argv < PROMPT_ARG_MAX,
    `THE ASSERTION: ${argv} bytes reach execFileSync, under the kernel's ${PROMPT_ARG_MAX}`);
  assert.ok(argv <= HANDOFF_BATCH_BYTES,
    `and the budget bounds the RENDERED delivery: ${argv} bytes rendered against a ${HANDOFF_BATCH_BYTES}`
    + "-byte budget, which is what reserving the wrapper up front buys");
  assert.ok(argv > HANDOFF_BATCH_BYTES / 2,
    "and the bound is not achieved by carrying almost nothing -- a batch that fits by being empty "
    + "would satisfy the lines above and starve the queue it exists to drain");
  assert.match(batch.prompt, /further order\(s\) for you did not fit/,
    "with the remainder named to the reader, because a bound is never a drop");
});

test("A BATCH RESERVES MORE THAN THE WRAPPER IT ACTUALLY RENDERS", () => {
  // `BATCH_WRAPPER_BYTES` is a reserve taken before the first order is charged, and both things it
  // reserves for -- `batchedOrder`'s header and `addressed`'s prefix and footer -- are PROSE SOMEBODY
  // WILL EDIT. Prose that grows past its reserve has to fail here rather than at an execFileSync, so
  // this measures the rendered wrapper instead of trusting the comment that states its size.
  const now = 10 * 60 * 60 * 1000;
  const three = backlogOf("product-manager", 3, now);
  const [batch] = handoffBatches(three, { now });
  const rendered = addressed(batch, "product-manager");
  const orders = batch.ids.length;
  const body = three.reduce((n, h) => n + Buffer.byteLength(h.prompt, "utf8"), 0);
  const headings = /--- ORDER \d+ of \d+, queued [^\n]+ ---/g;
  const framing = (batch.prompt.match(headings) ?? [])
    .reduce((n, s) => n + Buffer.byteLength(s, "utf8") + "\n".length, 0);
  const wrapper = Buffer.byteLength(rendered, "utf8") - body - framing - (orders - 1) * "\n\n".length;

  assert.equal(orders, 3, "three orders rendered, so the subtraction above is over a real batch");
  assert.ok(wrapper > 0 && wrapper < BATCH_WRAPPER_BYTES,
    `the header and wrapper render ${wrapper} bytes, inside the ${BATCH_WRAPPER_BYTES}-byte reserve`);
});
