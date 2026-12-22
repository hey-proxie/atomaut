/**
 * Split out of `src/packaging/wake.test.ts` (part 5) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { route } from "../wake/exit-and-limits.ts";
import { addressed } from "../wake/fyi-queue.ts";
import { engineerEligibility, b2Verdict } from "../wake/exit-and-limits.ts";
import { handoffBacklog, fitBatch, staleReport } from "../wake/fyi-queue.ts";
import {
  handoffBatches, PROMPT_ARG_MAX, HANDOFF_BATCH_BYTES, targetLabelBytes,
} from "../wake/session-endings.ts";
import { forgetActivation } from "../plugins/active.ts";

import {
  ALL_IDLE, REVIEW_REFUSED, ROSTER, ROW_FINE, ROW_IN_BUILD, ROW_ORDER, ROW_REVIEW_REFUSED,
  VERDICTS, agents, backlogOf, deliver, deliverHandoffs, recorder, recordingHerdr, refusalText,
  runTick,
} from "./wake.test.support.ts";

afterEach(() => forgetActivation());

test("THE BUDGET COUNTS BYTES, AND AN EM DASH COSTS THREE OF THEM", () => {
  // `npm run mutate` reported `fitBatch counts characters, not bytes` as a SURVIVOR: the test above
  // fills its prompts with "x", where a character IS a byte, so both readings agree and neither is
  // pinned. THE REAL QUEUE IS FULL OF EM DASHES -- this repo writes them everywhere -- and the ceiling
  // `fitBatch` exists to stay under counts bytes. A character count would therefore let roughly three
  // times as much text into one argv as the kernel accepts, which is E2BIG with extra steps.
  const now = 10 * 60 * 60 * 1000;
  const wide = backlogOf("product-manager", 60, now).map((h) => ({ ...h, prompt: "\u2014".repeat(4_000) }));
  assert.equal(Buffer.byteLength(wide[0].prompt, "utf8"), 12_000, "4,000 characters, 12,000 bytes");

  const [batch] = handoffBatches(wide, { now, budget: HANDOFF_BATCH_BYTES });
  assert.equal(batch.ids.length, 5, "five orders of 12,000 bytes fit in 64 KiB; a sixth does not");
  assert.ok(Buffer.byteLength(addressed(batch, "product-manager"), "utf8") < PROMPT_ARG_MAX,
    "THE ASSERTION THE BOUND IS FOR, in the encoding the kernel uses: counting characters here would "
    + "have taken 15 orders, 180,000 bytes, and been refused by execFileSync");
});

test("THE NAME IS SUBSTITUTED AFTER THE BUDGET, SO THE BUDGET HAS TO KNOW HOW WIDE IT IS", () => {
  // THE SECOND REVIEW BLOCKER ON #2125, PINNED. `chargeFor` moved the budget off the authored text and
  // onto the heading and the wrapper -- and `addressed` still does one more thing to the body before
  // `execFileSync` sees it: it replaces every `<you>` with the target's name. `work-gate.ts` writes
  // that placeholder into the row orders it queues, so this is the real corpus and not a contrivance.
  // `<you>` is five bytes; `worker-capture` is fourteen. Reproduced by the reviewer at `43f5e65e`:
  // 3,000 `engineers` orders repeating `<you>` 100 times were charged as 112 fitting and rendered
  // 163,952 bytes -- past the 65,536-byte budget AND past the kernel's 131,072-byte ceiling.
  //
  // THE FIXTURE IS THE CONFOUND: an order is 500 authored bytes and 1,400 rendered ones, so a charge
  // taken before substitution and a charge taken after it cannot agree.
  const now = 10 * 60 * 60 * 1000;
  const withPlaceholder = backlogOf("engineers", 3_000, now, 1)
    .map((h) => ({ ...h, prompt: "<you>".repeat(100) }));
  const [batch] = handoffBatches(withPlaceholder, { now, budget: HANDOFF_BATCH_BYTES, roster: ROSTER });

  const widest = ROSTER.reduce((a, b) => (b.length > a.length ? b : a));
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

  // THE CONTROL, and it is the whole finding: the SAME 500 authored bytes with no placeholder in them
  // fit MORE orders, because nothing expands. A charge on the authored text alone cannot tell these
  // two fixtures apart -- it takes the same count for both, and only one of them renders inside the
  // budget.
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
  // `handoffBatches` runs BEFORE `route` picks the engineer, so for the pool there is no name to charge
  // and the charge has to hold whichever way the routing goes. Under-charging here is E2BIG; the only
  // safe reading of an unknown target is the widest one it could be.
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
  // THE MUTANT THAT SURVIVED THE TWO TESTS ABOVE, and it is the whole reason this one exists.
  // `handoffBatches` TAKES the roster, so both of them pass against a `deliverHandoffs` that never
  // passes one -- an `engineers` batch would then be charged `<you>`'s own five bytes per occurrence
  // and every order in it under-charged. Dropping `roster` from the one call in `deliverHandoffs`
  // changed NO assertion: 0 red, 119 green.
  //
  // SO THE SUBJECT IS THE ARGV, READ OFF THE RECORDER. `deliver` hands exactly one string to
  // `execFileSync`, and that string is the only thing the kernel ever measures -- an argument to a
  // helper is not.
  const now = 10 * 60 * 60 * 1000;
  const queued = backlogOf("engineers", 3_000, now, 1)
    .map((h) => ({ ...h, prompt: "<you>".repeat(100) }));
  const { run, calls } = recorder();

  const out = deliverHandoffs(queued, agents({ "worker-capture": "idle" }), ROSTER, { run, now });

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
  const big = backlogOf("product-manager", 40, now).map((h) => ({ ...h, prompt: "x".repeat(4_000) }));
  const { run } = recorder();
  const dropped: string[][] = [];
  const out = deliverHandoffs(big, agents({ "product-manager": "idle" }), ROSTER,
    { run, now, queuePath: "/q", drop: ((_p: string, ids: string[]) => dropped.push(ids)) as never });

  assert.equal(out.ids.length, 15);
  assert.deepEqual(dropped, [out.ids], "only what the accepted batch carried is retired");
  const left = big.filter((h) => !new Set(out.ids).has(h.id));
  assert.equal(left.length, 25, "and the remainder is still there for the next tick");
  assert.deepEqual(handoffBacklog(left, now).map((b) => b.waiting), [25],
    "where the backlog report will name it -- the wait is made visible, never overridden");
});

test("FIFO: the oldest order is in the batch, whatever it costs", () => {
  // The failure being fixed is an order that waited ten hours. Filling a batch with whatever is newest
  // would starve exactly that order for ever while the queue looked like it was draining -- and a single
  // order bigger than the budget must still be attempted, for the same reason.
  const now = 10 * 60 * 60 * 1000;
  const huge = { id: "handoff/ceo/huge", session: "ceo", prompt: "y".repeat(HANDOFF_BATCH_BYTES * 2),
    queuedAt: now - 9 * 3_600_000 };
  const small = { id: "handoff/ceo/small", session: "ceo", prompt: "later", queuedAt: now - 60_000 };
  const { take, held } = fitBatch([small, huge], HANDOFF_BATCH_BYTES);
  assert.deepEqual(take.map((h) => h.id), [huge.id], "the oldest is taken even though it alone overflows");
  assert.deepEqual(held.map((h) => h.id), [small.id]);
});

test("each target gets its OWN delivery, and a busy one blocks only its own", () => {
  // The queue is per session and so is the stall. `product-manager` being unreachable must not hold an
  // order addressed to a reviewer who is sitting idle.
  const { run } = recorder();
  const now = 10 * 60 * 60 * 1000;
  const out = deliverHandoffs([...backlogOf("product-manager", 3, now), ...backlogOf("reviewer-2", 2, now)],
    agents({ "product-manager": "working", "reviewer-2": "idle" }), ROSTER, { run, now });

  assert.deepEqual([...out.busied], ["reviewer-2"]);
  assert.equal(out.ids.length, 2, "the reviewer's two orders landed");
  assert.deepEqual(out.refused, ['handoff/product-manager/batch-of-3: "product-manager" is working'],
    "ONE refusal for the stalled inbox, not three -- and it names how many it was carrying");
});

test("a refused BATCH retires nothing at all, not even part of it", () => {
  // The assertion the whole queue is for, at the batch's granularity: nothing leaves the queue until
  // herdr has accepted the delivery that carried it. Partial credit here would lose orders silently.
  const { run, calls } = recorder();
  const now = 10 * 60 * 60 * 1000;
  const dropped: string[][] = [];
  const out = deliverHandoffs(backlogOf("product-manager", 20, now),
    agents({ "product-manager": "working" }), ROSTER,
    { run, now, queuePath: "/q", drop: ((_p: string, ids: string[]) => dropped.push(ids)) as never });

  assert.deepEqual(out.ids, []);
  assert.deepEqual(dropped.flat(), [], "NOTHING was removed from the queue");
  assert.deepEqual(calls, [], "and the busy session was not typed at -- the refusal is load-bearing");
});

test("AN ORDER JUST DELIVERED IS NOT ANNOUNCED AS 'still not delivered'", () => {
  // `main` prints `STALE QUEUED ORDER <id> ... still not delivered` for anything past two hours, and
  // built those lines from the PRE-delivery list -- so an order handed over seconds earlier was announced
  // as undelivered. With a batch retiring dozens at once that is dozens of false statements per tick, in
  // the one output an operator is meant to trust.
  const { run } = recorder();
  const now = 10 * 60 * 60 * 1000;
  const queued = backlogOf("product-manager", 30, now);
  const out = deliverHandoffs(queued, agents({ "product-manager": "idle" }), ROSTER, { run, now });

  // THE POSITIVE CONTROL, and it is the pre-fix behaviour exactly: told nothing was retired, the same
  // function names every stale order. So the empty result below is a subtraction, not a mute reporter.
  const pretendNothingLanded = staleReport(queued, [], now);
  assert.ok(pretendNothingLanded.length > 0, "these orders ARE stale by age");
  assert.match(String(pretendNothingLanded[0]), /STALE QUEUED ORDER handoff\/product-manager\/.* still not delivered/);

  assert.equal(out.ids.length, 30, "the delivery carried all of them");
  assert.deepEqual(staleReport(queued, out.ids, now), [],
    "and none is announced as waiting, because none is");
});

test("stale lines survive for what the delivery did NOT carry", () => {
  // The other half: a bound that leaves orders behind must leave their stale lines behind too, or the
  // subtraction above would have silenced the very backlog this row is about.
  const now = 10 * 60 * 60 * 1000;
  const queued = backlogOf("product-manager", 30, now);
  const carried = queued.slice(0, 10).map((h) => h.id);
  const lines = staleReport(queued, carried, now).join("");
  assert.doesNotMatch(lines, new RegExp(queued[0].id.replace("/", "\\/")), "carried: not announced");
  assert.match(lines, new RegExp(queued[15].id.replace(/\//g, "\\/")), "left behind: still announced");
});

test("THE TICK PRINTS THE BACKLOG -- the entry point, not the two functions it calls", () => {
  const now = Date.now();
  const ages = [9.5, 8.5, 7.5]; // hours, so all three are stale and the oldest is the row's own 9.5h
  const queued = backlogOf("product-manager", ages.length, now)
    .map((h, i) => ({ ...h, queuedAt: now - ages[i] * 3_600_000 }));
  const ran = runTick({ queued });

  assert.match(ran.stderr, /QUEUE BACKLOG product-manager: 3 authored order\(s\) waiting/,
    "THE ASSERTION THE BLOCKER ASKED FOR: deleting the tick's own `backlogReport(handoffBacklog(...))` "
    + "call leaves this line unprinted, and this test red -- where every unit test above stays green");
  assert.match(ran.stderr, /oldest 9\.5h/, "with the age that made this row worth filing");
  assert.match(ran.stderr, /3 over 2h/);
  assert.match(ran.stderr, /BETWEEN TASKS/, "and the stalled-inbox warning, because all three are stale");
  assert.match(ran.stderr, /DEFERRED .*"product-manager" is working/,
    "and the tick really did run to its end: the stub says the target is mid-turn, so the batch is "
    + "deferred and stays queued -- the backlog is reported BEFORE that and regardless of it");
  assert.equal(ran.status, 0, "a seat mid-turn is waiting its turn (#3029), not an order with nowhere to go");
});

test("THE CONTROL: A REAL TICK OVER A QUIET QUEUE SAYS NOTHING ABOUT A BACKLOG", () => {
  // Without this the test above passes against a tick that prints the header unconditionally, and the
  // line becomes noise on the overwhelming majority of ticks. The gate's own order on stdin is what
  // keeps the tick from exiting QUIET before it would have printed anything at all -- an empty tick
  // proves nothing here.
  const order = JSON.stringify({ session: "product-manager", causeKey: "row/1", prompt: "a row" });
  const ran = runTick({ queued: [], stdin: `${order}\n` });

  assert.doesNotMatch(ran.stderr, /QUEUE BACKLOG/, "nothing is waiting, so nothing is said");
  assert.match(ran.stderr, /DEFERRED row\/1/,
    "and the tick reached its delivery, so the silence above is a quiet queue rather than a tick that "
    + "stopped before the report");
});

test("A TICK THAT CANNOT REACH herdr STILL PRINTS THE BACKLOG -- the worst tick to be silent on", () => {
  // `readAgents` returning null exits the tick without delivering anything, so this is the one tick
  // where a ten-hour backlog is most worth saying and the least likely to be said. The report sits
  // ABOVE that exit for exactly this case.
  const now = Date.now();
  const queued = backlogOf("product-manager", 2, now, 10).map((h) => ({ ...h, queuedAt: now - 3_600_000 }));
  const ran = runTick({ queued, herdr: null });

  assert.match(ran.stderr, /QUEUE BACKLOG product-manager: 2 authored order\(s\) waiting/);
  assert.match(ran.stderr, /CANNOT ASK: herdr did not answer/, "and the tick did take that exit");
  assert.equal(ran.status, 2, "CANNOT_ASK");
});

test("#2226 (1): an IDLE engineer that B2 refuses is not the pool's pick -- the Open-check, inverted", () => {
  const idle = agents({ "worker-judge": "idle" });
  assert.deepEqual(route("engineers", idle, ["worker-judge"]), { label: "worker-judge" },
    "unchanged when nobody says otherwise -- this is the row's Open-check reading");
  const got = route("engineers", idle, ["worker-judge"], () => "CHANGES_REQUESTED on #2213");
  assert.ok("refusal" in (got as object), `must not return ${JSON.stringify(got)}: B2 refuses it the instant it acts`);
});

test("#2226 (2): the row is still OFFERED to an eligible engineer -- a routing fix, not a queue cut", () => {
  const got = route("engineers", ALL_IDLE, ROSTER, (label) => VERDICTS[label]);
  assert.deepEqual(got, { label: "worker-tooling" },
    "the first two are refused and the THIRD is not, so the row goes there rather than nowhere");
  const second = route("engineers", agents({ "worker-capture": "idle", "worker-judge": "idle" }),
    ["worker-judge", "worker-capture"], (label) => (label === "worker-judge" ? "holds #1 in build" : null));
  assert.deepEqual(second, { label: "worker-capture" }, "roster order still decides among the eligible");
});

test("#2226 (3): a pool with NO eligible engineer says WHY each was skipped, both arms of B2", () => {
  const refusal = refusalText(route("engineers", ALL_IDLE, ROSTER, (label) => VERDICTS[label] ?? "holds #9 in build"));
  assert.match(refusal, /worker-capture=holds #1926 in build/);
  assert.match(refusal, /worker-judge=CHANGES_REQUESTED on #2213/);
  assert.doesNotMatch(refusal, /=idle/, "`worker-judge=idle` is the liveness reading this row says was not the point");
  assert.match(refusal, /no engineer is idle and allowed to claim/);
});

test("#2226 (3): a busy engineer still reads as its liveness, and is never asked about eligibility", () => {
  const asked: string[] = [];
  const refusal = refusalText(route("engineers",
    agents({ "worker-capture": "working", "worker-judge": "idle", "worker-tooling": "blocked" }), ROSTER,
    (label) => { asked.push(label); return "CHANGES_REQUESTED on #2213"; }));
  assert.deepEqual(asked, ["worker-judge"], "a lookup costs API calls, which a session that cannot be woken never earns");
  assert.match(refusal, /worker-capture=working, worker-judge=CHANGES_REQUESTED on #2213, worker-tooling=blocked/);
});

test("#2226: NAMED-session orders are untouched -- eligibility is a POOL question", () => {
  const got = route("worker-judge", agents({ "worker-judge": "idle" }), ROSTER, () => "refused");
  assert.deepEqual(got, { label: "worker-judge" }, "an order addressed to one session already chose it");
});

test("#2226: `b2Verdict` names each arm from the SHIPPED decider, and is null where B2 is not", () => {
  assert.equal(b2Verdict([ROW_IN_BUILD]), "holds #1926 in build");
  assert.equal(b2Verdict([ROW_REVIEW_REFUSED]), "CHANGES_REQUESTED on #2213");
  assert.equal(b2Verdict([ROW_FINE]), null, "positive control: a session holding a delivered row may claim");
  assert.equal(b2Verdict([]), null, "and one holding nothing");
  assert.equal(b2Verdict([{ ...ROW_REVIEW_REFUSED, openPrReview: { ...REVIEW_REFUSED, reviewDecision: "APPROVED" } }]),
    null, "a review that is not a refusal blocks nothing");
});

test("#2226 (4): a lookup that CANNOT ASK does not refuse -- pinned in both directions", () => {
  const warned: string[] = [];
  const cannotAsk = engineerEligibility({ lookup: () => null, warn: (line) => warned.push(line) });
  assert.equal(cannotAsk("worker-judge"), null, "B2 fails open: an outage must not stop engineers being woken");
  assert.match(warned.join(""), /could not read the rows "worker-judge" holds/, "and the quiet offer is SAID");
  assert.deepEqual(route("engineers", agents({ "worker-judge": "idle" }), ["worker-judge"], cannotAsk),
    { label: "worker-judge" });
  // The other direction, or the fail-open above passes against a reader that never refuses anything.
  const refusing = engineerEligibility({ lookup: () => [ROW_IN_BUILD], warn: () => {} });
  assert.equal(refusing("worker-judge"), "holds #1926 in build");
});

test("#2226: eligibility is read ONCE per session per tick, and for the session asked", () => {
  const calls: string[] = [];
  const reader = engineerEligibility({ lookup: (label: string) => { calls.push(label); return [ROW_FINE]; } });
  for (let i = 0; i < 3; i += 1) reader("worker-judge");
  reader("worker-tooling");
  assert.deepEqual(calls, ["worker-judge", "worker-tooling"], "a tick with 29 orders is not 29 lookups");
});

test("#2226: `deliver` skips the refused engineer, wakes the eligible one, and names the skip when none", () => {
  const herdr = recordingHerdr();
  const got = deliver([ROW_ORDER], ALL_IDLE, ROSTER, { run: herdr.run, ineligibleReason: (label) => VERDICTS[label] });
  assert.deepEqual(got.sent, ["worker-tooling <- engineers/ready-row-unclaimed/2131"]);
  assert.equal(herdr.said("agent prompt").length, 2, "one /clear and one order, both to the ELIGIBLE session");
  assert.ok(herdr.said("agent prompt").every((line) => line.includes("worker-tooling")), "never to a refused one");

  const none = recordingHerdr();
  const idle = agents({ "worker-capture": "idle", "worker-judge": "idle", "worker-tooling": "idle" });
  // #2403: with the spare family there is an address to START into, so the row is made unclaimable here -- the
  // refusal this pins is `route`'s, and it is only reported when the spawn path has also declined.
  const refused = deliver([ROW_ORDER], idle, ROSTER,
    { run: none.run, ineligibleReason: () => "CHANGES_REQUESTED on #2213", claimable: () => "held" });
  assert.deepEqual(none.said("agent prompt"), [], "no order reaches a session that will refuse it");
  assert.match(refused.refused[0], /CHANGES_REQUESTED on #2213/, "and the undelivered line says why, not silence");
  assert.deepEqual(refused.sent, []);
});

test("#2226 (5): a POOL delivery records its RECIPIENT; a named one records nothing extra", () => {
  const recorded: [string, string | undefined][] = [];
  const herdr = recordingHerdr();
  deliver([ROW_ORDER, { ...ROW_ORDER, session: "orchestrator", causeKey: "orchestrator/x/1" }],
    agents({ "worker-judge": "idle", orchestrator: "idle" }), ROSTER,
    { run: herdr.run, record: (key, recipient) => recorded.push([key, recipient]) });
  assert.deepEqual(recorded, [["engineers/ready-row-unclaimed/2131", "worker-judge"], ["orchestrator/x/1", undefined]]);
});
