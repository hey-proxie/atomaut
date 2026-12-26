// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `herdr` and `git` call here is an injected seam; nothing imported reaches the real one
import { test } from "node:test";
import type { DeliveryCheck } from "../../index.types.ts";
import assert from "node:assert/strict";
import { CLEAR_SETTLE_MS, deliver as settlingDeliver } from "../../wake/fyi-queue.ts";
import { MAX_SPAWNS_PER_TICK } from "../../wake/pull-request-spawn-orders.ts";
import { hostLoadRefusal } from "../../wake/fyi-delivery-and-limits.ts";
import { startedPanes } from "../started-programs/started-pane.ts";
import { INSIDE } from "../../review/review-trust.ts";
import { testEach } from "../../lib/test-each.ts";

/** A test that is not about the clear's settle does not wait it; `wake-clear-settle.test.ts` pins the delay. */
const noSettle = () => {};
const deliver: typeof settlingDeliver = (orders, { agents, roster }, dependencies) =>
  settlingDeliver(orders, { agents, roster }, { ...dependencies, sleep: noSettle });

const agents = (spec: Record<string, string>) => Object.entries(spec).map(([label, status]) => ({ label, status }));
const reading = (load: number) => () => ({ load, cores: 16 });

const engineerOrder = {
  session: "engineers", cause: "ready-row-unclaimed", causeKey: "engineers/ready-row-unclaimed/2131",
  prompt: "Ready row #2131 is unclaimed.",
};
const reviewerOrder = {
  session: "reviewer-18", cause: "draft-awaiting-verdict", causeKey: "reviewer-18/draft-awaiting-verdict/pr-18/abc12345",
  prompt: "Draft #18 is green with no verdict at its head.", trust: INSIDE,
};
const promptToCeo = {
  session: "ceo", cause: "state-reading", causeKey: "ceo/state-reading/1", prompt: "Read the state.",
};
const checkoutSeams = {
  git: (_command: string, commandArguments: string[]) => (commandArguments.join(" ").includes("rev-parse") ? `${"d".repeat(40)}\n` : ""),
  link: () => null,
  exists: () => true,
  root: "/reviews-root",
  repoRoot: "/primary",
};

/** A herdr that opens a workspace and starts whatever it is asked to, recording every call. */
function recordingHerdr() {
  const calls: string[] = [];
  const pane = startedPanes();
  const run = (commandArguments: string[]) => {
    calls.push(commandArguments.join(" "));
    const answered = pane(commandArguments);
    if (answered !== null) return answered;
    if (commandArguments.includes("workspace") && commandArguments.includes("create")) {
      return JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } });
    }
    return "{}";
  };
  return { run, started: () => calls.filter((c) => c.includes("agent start")), said: (verb: string) => calls.filter((c) => c.includes(verb)) };
}

const BUSY = agents({ ceo: "working" });

test("#3560 CONTROL: load 4 on 16 cores starts the engineer", () => {
  const herdr = recordingHerdr();
  const got = deliver([engineerOrder], { agents: BUSY, roster: [] }, { run: herdr.run, hostLoad: reading(4) });

  assert.deepEqual(got.refused, []);
  assert.equal(got.sent.length, 1);
  assert.match(got.sent[0], /^worker-2131 <- engineers\/ready-row-unclaimed\/2131 \(STARTED /);
  assert.equal(herdr.started().length, 1, "a process was started");
});

type Delivery = ReturnType<typeof deliver>;
type Herdr = ReturnType<typeof recordingHerdr>;

const REFUSED_AT_LOAD_98: DeliveryCheck<Delivery, Herdr>[] = [
  { name: "sends nothing", check: (got) => assert.deepEqual(got.sent, []) },
  { name: "refuses one order", check: (got) => assert.equal(got.refused.length, 1) },
  {
    name: "names the order it refuses",
    check: (got) => assert.ok(got.refused[0].startsWith("engineers/ready-row-unclaimed/2131: "), got.refused[0]),
  },
  {
    name: "names both numbers",
    check: (got) => assert.ok(got.refused[0].includes("host load 98 is over its 16 cores: no new engineer is started"), got.refused[0]),
  },
  { name: "starts no process", check: (_got, herdr) => assert.deepEqual(herdr.started(), [], "no process was started") },
];

testEach("#3560: load 98 on 16 cores refuses the spawn, naming both numbers, and starts nothing", REFUSED_AT_LOAD_98, (testCase) => {
  const herdr = recordingHerdr();
  const got = deliver([engineerOrder], { agents: BUSY, roster: [] }, { run: herdr.run, hostLoad: reading(98) });
  testCase.check(got, herdr);
});

test("#3560: it clears itself -- the same order on the next tick, with the load down, starts", () => {
  const first = deliver([engineerOrder], { agents: BUSY, roster: [] }, { run: recordingHerdr().run, hostLoad: reading(98) });
  const next = deliver([engineerOrder], { agents: BUSY, roster: [] }, { run: recordingHerdr().run, hostLoad: reading(4) });

  assert.equal(first.sent.length, 0);
  assert.equal(next.sent.length, 1, "no state was kept between the two");
});

test("#3560: a load exactly EQUAL to the cores does not refuse, and the least amount over does", () => {
  assert.equal(hostLoadRefusal({ load: 16, cores: 16 }), null);
  assert.equal(hostLoadRefusal({ load: 15.99, cores: 16 }), null);
  assert.equal(hostLoadRefusal({ load: 16.01, cores: 16 }), "host load 16.01 is over its 16 cores: no new engineer is started");
  assert.equal(hostLoadRefusal(undefined), null, "no reading is no refusal");
  assert.equal(hostLoadRefusal({ load: NaN, cores: 16 }), null, "an unreadable load is not a refusal either");

  const got = deliver([engineerOrder], { agents: BUSY, roster: [] }, { run: recordingHerdr().run, hostLoad: reading(16) });
  assert.equal(got.sent.length, 1, "through `deliver` too");
});

test("#3560: a reviewer start is untouched at load 98", () => {
  const herdr = recordingHerdr();
  const got = deliver([reviewerOrder], { agents: BUSY, roster: [] }, { run: herdr.run, checkout: checkoutSeams, hostLoad: reading(98) });

  assert.deepEqual(got.refused, []);
  assert.equal(got.sent.length, 1);
  assert.match(got.sent[0], /^reviewer-18 /);
  assert.equal(herdr.started().length, 1);
});

test("#3560: a prompt to a live seat is untouched at load 98", () => {
  const got = deliver([promptToCeo], { agents: agents({ ceo: "idle" }), roster: [] }, { run: recordingHerdr().run, hostLoad: reading(98) });

  assert.deepEqual(got.refused, []);
  assert.equal(got.sent.length, 1);
  assert.match(got.sent[0], /^ceo /);
});

test("#3560: a free engineer taking a row is untouched at load 98", () => {
  const herdr = recordingHerdr();
  const got = deliver([engineerOrder], { agents: agents({ ceo: "working", "worker-1": "idle" }), roster: ["worker-1"] }, { run: herdr.run, hostLoad: reading(98) });

  assert.deepEqual(got.refused, []);
  assert.match(got.sent.join("\n"), /^worker-1 <- /, "the idle engineer was prompted");
  assert.deepEqual(herdr.started(), [], "and nothing new was started");
});

test("#3560: MAX_SPAWNS_PER_TICK still reads 1", () => {
  assert.equal(MAX_SPAWNS_PER_TICK, 1);
});

test("#3549 THE WRAPPER DOES NOT WAIT THE SETTLE: a standing seat is still cleared, and the delivery returns in less than the settle it would have slept", () => {
  const herdr = recordingHerdr();
  const began = Date.now();
  deliver([promptToCeo], { agents: agents({ ceo: "idle" }), roster: [] }, { run: herdr.run, hostLoad: reading(98) });
  const elapsed = Date.now() - began;
  assert.equal(herdr.said("/clear").length, 1, "the order was preceded by a /clear (no clock on record: every unreadable fact is a clear), so there was a settle to skip");
  assert.ok(elapsed < CLEAR_SETTLE_MS, `the wrapper returned in ${elapsed} ms; the real settle is ${CLEAR_SETTLE_MS} ms`);
});
