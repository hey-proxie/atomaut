// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: defaultGh -- `wake.ts`'s only `execFileSync("gh", ...)` (the escalation half's runner, `escalateStuck`'s default `run`) lives at a private, unexported binding this file never calls: every herdr seam here is handed an injected `run`, including the subprocess ticks at the foot of this file, whose stuck array is always empty so `escalateStuck` never iterates into it. What row mode asks of GitHub (the escalation's label, the drop's comment, the rows an engineer holds) is the fake code host's world (A11-160, step 9).
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { addressed, handoffBacklog, fitBatch, staleReport, BATCH_WRAPPER_BYTES } from "../../wake/fyi-queue.ts";
import { handoffOrder, handoffBatches, PROMPT_ARG_MAX, HANDOFF_BATCH_BYTES, targetLabelBytes } from "../../wake/session-endings.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { deliverHandoffs, agents, ROSTER, HANDOFF, recorder, backlogOf } from "./stand-ins-fixture.ts";

afterEach(() => forgetActivation());

test("57 ORDERS FOR ONE SESSION ARE ONE DELIVERY, NOT 57 -- and all 57 are retired", () => {
  const { run, calls } = recorder();
  const now = 10 * 60 * 60 * 1000;
  const out = deliverHandoffs(backlogOf("product-manager", 57, { now }), { agents: agents({ "product-manager": "idle" }), roster: ROSTER }, { run, now, queuePath: undefined });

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
  const [only] = handoffBatches([HANDOFF], { now: HANDOFF.queuedAt + 40 * 60_000 });
  assert.equal(only.causeKey, HANDOFF.id, "not `batch-of-1`");
  assert.deepEqual(only.ids, [HANDOFF.id]);
  assert.equal(only.prompt, handoffOrder(HANDOFF, HANDOFF.queuedAt + 40 * 60_000).prompt,
    "byte-for-byte the sentence this file has printed since #1966");
  assert.doesNotMatch(only.prompt, /ARRIVE TOGETHER/);
});

test("A BATCH IS BOUNDED BY BYTES, AND THE KERNEL IS WHY", () => {
  assert.equal(PROMPT_ARG_MAX, 131_072);
  assert.ok(HANDOFF_BATCH_BYTES * 2 <= PROMPT_ARG_MAX,
    "and the budget leaves the ceiling above it, because a single oversized order is taken anyway");

  const now = 10 * 60 * 60 * 1000;
  const big = backlogOf("product-manager", 40, { now }).map((h) => ({ ...h, prompt: "x".repeat(4_000) }));
  const [batch] = handoffBatches(big, { now, budget: HANDOFF_BATCH_BYTES });
  assert.equal(batch.ids.length, 15, "64 KiB of 4,000-byte reports, less what the framing costs");
  assert.ok(Buffer.byteLength(addressed(batch, "product-manager"), "utf8") < PROMPT_ARG_MAX,
    "THE ASSERTION THE BOUND IS FOR: what reaches execFileSync fits in one argument");
  assert.match(batch.prompt, /25 further order\(s\) for you did not fit/);
  assert.match(batch.prompt, /STILL QUEUED; the next tick brings them\. Nothing has been dropped/);
});

test("MANY TINY ORDERS OVERFLOW TOO, AND THE AUTHORED TEXT IS NOT WHAT THE KERNEL COUNTS", () => {
  const now = 10 * 60 * 60 * 1000;
  const tiny = backlogOf("product-manager", 3_000, { now, gap: 1 }).map((h) => ({ ...h, prompt: "x" }));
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
  const now = 10 * 60 * 60 * 1000;
  const three = backlogOf("product-manager", 3, { now });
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

test("THE BUDGET COUNTS BYTES, AND AN EM DASH COSTS THREE OF THEM", () => {
  const now = 10 * 60 * 60 * 1000;
  const EM_DASH = "\u{2014}";
  const wide = backlogOf("product-manager", 60, { now }).map((h) => ({ ...h, prompt: EM_DASH.repeat(4_000) }));
  assert.equal(Buffer.byteLength(wide[0].prompt, "utf8"), 12_000, "4,000 characters, 12,000 bytes");

  const [batch] = handoffBatches(wide, { now, budget: HANDOFF_BATCH_BYTES });
  assert.equal(batch.ids.length, 5, "five orders of 12,000 bytes fit in 64 KiB; a sixth does not");
  assert.ok(Buffer.byteLength(addressed(batch, "product-manager"), "utf8") < PROMPT_ARG_MAX,
    "THE ASSERTION THE BOUND IS FOR, in the encoding the kernel uses: counting characters here would "
    + "have taken 15 orders, 180,000 bytes, and been refused by execFileSync");
});

test("THE NAME IS SUBSTITUTED AFTER THE BUDGET, SO THE BUDGET HAS TO KNOW HOW WIDE IT IS", () => {
  const now = 10 * 60 * 60 * 1000;
  const withPlaceholder = backlogOf("engineers", 3_000, { now, gap: 1 })
    .map((h) => ({ ...h, prompt: "<you>".repeat(100) }));
  const [batch] = handoffBatches(withPlaceholder, { now, budget: HANDOFF_BATCH_BYTES, roster: ROSTER });

  let widest = ROSTER[0];
  for (const name of ROSTER) {
    if (name.length > widest.length) widest = name;
  }
  const argv = Buffer.byteLength(addressed(batch, widest), "utf8");
  assert.ok(argv <= HANDOFF_BATCH_BYTES,
    `THE ASSERTION: ${argv} bytes reach execFileSync after substitution, inside the `
    + `${HANDOFF_BATCH_BYTES}-byte budget -- charged before the fix, this rendered 163,952`);
  assert.ok(argv < PROMPT_ARG_MAX, `and under the kernel's ${PROMPT_ARG_MAX}`);
  assert.ok(argv > HANDOFF_BATCH_BYTES / 2,
    "and the bound is not achieved by carrying almost nothing -- a batch that fits by being empty "
    + "would satisfy both lines above and starve the queue it exists to drain");
  assert.match(batch.prompt, /<you>/,
    "sanity: the placeholder really is still in the body the budget charged, so the substitution "
    + "below is what changes its size");
  assert.doesNotMatch(addressed(batch, widest), /<you>/,
    "and it is all gone after `addressed`, which is why the charge has to anticipate it");

  const inert = withPlaceholder.map((h) => ({ ...h, prompt: "xxxxx".repeat(100) }));
  const [control] = handoffBatches(inert, { now, budget: HANDOFF_BATCH_BYTES, roster: ROSTER });
  assert.ok(control.ids.length > batch.ids.length,
    `the placeholder costs the batch orders: ${batch.ids.length} carried against ${control.ids.length} `
    + "for byte-identical authored text that does not expand");
  assert.ok(Buffer.byteLength(addressed(control, widest), "utf8") <= HANDOFF_BATCH_BYTES,
    "and the control is inside the budget too, so the difference above is the expansion and not a "
    + "batch that was over-charged into fitting");
});

test("A NAMED TARGET IS CHARGED EXACTLY; THE ENGINEER POOL IS CHARGED AT ITS WIDEST", () => {
  assert.equal(targetLabelBytes("reviewer-2"), "reviewer-2".length,
    "a named session renders its own name and nothing else");
  assert.equal(targetLabelBytes("engineers", ROSTER),
    Math.max(...ROSTER.map((label) => label.length)),
    "the pool renders whichever roster member is free, so it is charged at the widest of them");
  assert.ok(Math.max(...ROSTER.map((label) => label.length)) > "engineers".length,
    "and the roster really is wider than the pool's own name, so the line above is not a tautology");
  assert.equal(targetLabelBytes("engineers", []), "<you>".length,
    "an empty roster charges no expansion: with no engineer to route to, `deliver` refuses the batch "
    + "and no argv is ever built");
  assert.equal(targetLabelBytes("ceo"), 3,
    "and a name NARROWER than the placeholder charges its own width, never a negative expansion");
});

test("THE CALL SITE IS CHARGED TOO -- deliverHandoffs budgets against the roster it routes to", () => {
  const now = 10 * 60 * 60 * 1000;
  const queued = backlogOf("engineers", 3_000, { now, gap: 1 })
    .map((h) => ({ ...h, prompt: "<you>".repeat(100) }));
  const { run, calls } = recorder();

  const out = deliverHandoffs(queued, { agents: agents({ "worker-capture": "idle" }), roster: ROSTER }, { run, now });

  const orders = calls.filter((a) => a[2] === "agent" && a[3] === "prompt" && a[5] !== "/clear");
  assert.equal(orders.length, 1, "one batch, one prompt -- the coalescing this row is about");
  assert.equal(orders[0][4], "worker-capture",
    "routed to the widest roster label, which is the one `targetLabelBytes` charged for");
  const argv = Buffer.byteLength(String(orders[0][5]), "utf8");
  assert.ok(argv <= HANDOFF_BATCH_BYTES,
    `THE ASSERTION: ${argv} bytes are handed to execFileSync, inside the ${HANDOFF_BATCH_BYTES}-byte `
    + "budget -- with the roster dropped from the call this renders past it");
  assert.ok(argv < PROMPT_ARG_MAX, `and under the kernel's ${PROMPT_ARG_MAX}`);
  assert.ok(argv > HANDOFF_BATCH_BYTES / 2,
    "and it carries a real batch rather than fitting by being nearly empty");
  assert.ok(out.ids.length > 1 && out.ids.length < queued.length,
    `${out.ids.length} of ${queued.length} carried: a batch, and a remainder still queued`);
});

test("WHAT DID NOT FIT STAYS QUEUED -- a bound must never be a drop", () => {
  const now = 10 * 60 * 60 * 1000;
  const big = backlogOf("product-manager", 40, { now }).map((h) => ({ ...h, prompt: "x".repeat(4_000) }));
  const { run } = recorder();
  const dropped: string[][] = [];
  const out = deliverHandoffs(big, { agents: agents({ "product-manager": "idle" }), roster: ROSTER }, { run, now, queuePath: "/q", drop: ((_p: string, ids: string[]) => { dropped.push(ids); }) as never });

  assert.equal(out.ids.length, 15);
  assert.deepEqual(dropped, [out.ids], "only what the accepted batch carried is retired");
  const left = big.filter((h) => !new Set(out.ids).has(h.id));
  assert.equal(left.length, 25, "and the remainder is still there for the next tick");
  assert.deepEqual(handoffBacklog(left, now).map((b) => b.waiting), [25],
    "where the backlog report will name it -- the wait is made visible, never overridden");
});

test("FIFO: the oldest order is in the batch, whatever it costs", () => {
  const now = 10 * 60 * 60 * 1000;
  const huge = { id: "handoff/ceo/huge", session: "ceo", prompt: "y".repeat(HANDOFF_BATCH_BYTES * 2),
    queuedAt: now - 9 * 3_600_000 };
  const small = { id: "handoff/ceo/small", session: "ceo", prompt: "later", queuedAt: now - 60_000 };
  const { take, held } = fitBatch([small, huge], HANDOFF_BATCH_BYTES);
  assert.deepEqual(take.map((h) => h.id), [huge.id], "the oldest is taken even though it alone overflows");
  assert.deepEqual(held.map((h) => h.id), [small.id]);
});

test("each target gets its OWN delivery, and a busy one blocks only its own", () => {
  const { run } = recorder();
  const now = 10 * 60 * 60 * 1000;
  const out = deliverHandoffs([...backlogOf("product-manager", 3, { now }), ...backlogOf("reviewer-2", 2, { now })], { agents: agents({ "product-manager": "working", "reviewer-2": "idle" }), roster: ROSTER }, { run, now });

  assert.deepEqual([...out.busied], ["reviewer-2"]);
  assert.equal(out.ids.length, 2, "the reviewer's two orders landed");
  assert.deepEqual(out.refused, ['handoff/product-manager/batch-of-3: "product-manager" is working'],
    "ONE refusal for the stalled inbox, not three -- and it names how many it was carrying");
});

test("a refused BATCH retires nothing at all, not even part of it", () => {
  const { run, calls } = recorder();
  const now = 10 * 60 * 60 * 1000;
  const dropped: string[][] = [];
  const out = deliverHandoffs(backlogOf("product-manager", 20, { now }), { agents: agents({ "product-manager": "working" }), roster: ROSTER }, { run, now, queuePath: "/q", drop: ((_p: string, ids: string[]) => { dropped.push(ids); }) as never });

  assert.deepEqual(out.ids, []);
  assert.deepEqual(dropped.flat(), [], "NOTHING was removed from the queue");
  assert.deepEqual(calls, [], "and the busy session was not typed at -- the refusal is load-bearing");
});

test("AN ORDER JUST DELIVERED IS NOT ANNOUNCED AS 'still not delivered'", () => {
  const { run } = recorder();
  const now = 10 * 60 * 60 * 1000;
  const queued = backlogOf("product-manager", 30, { now });
  const out = deliverHandoffs(queued, { agents: agents({ "product-manager": "idle" }), roster: ROSTER }, { run, now });

  const pretendNothingLanded = staleReport(queued, [], now);
  assert.ok(pretendNothingLanded.length > 0, "these orders ARE stale by age");
  assert.match(String(pretendNothingLanded[0]), /STALE QUEUED ORDER handoff\/product-manager\/.* still not delivered/);

  assert.equal(out.ids.length, 30, "the delivery carried all of them");
  assert.deepEqual(staleReport(queued, out.ids, now), [],
    "and none is announced as waiting, because none is");
});

test("stale lines survive for what the delivery did NOT carry", () => {
  const now = 10 * 60 * 60 * 1000;
  const queued = backlogOf("product-manager", 30, { now });
  const carried = queued.slice(0, 10).map((h) => h.id);
  const lines = staleReport(queued, carried, now).join("");
  assert.doesNotMatch(lines, new RegExp(queued[0].id.replace("/", String.raw`\/`)), "carried: not announced");
  assert.match(lines, new RegExp(queued[15].id.replaceAll('/', String.raw`\/`)), "left behind: still announced");
});
