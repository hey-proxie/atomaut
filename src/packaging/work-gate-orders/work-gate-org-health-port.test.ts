// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the ticket port is a fake and the state directory is a temporary one; nothing here spawns `gh`
/**
 * The standing row is written out as 928 here, never as a constant, since a test built from the constant would move with it.
 * The orders the settle leaves alone are told apart by their cause, not by a key that names `overdue`.
 */
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SIGNALS } from "../../org-health/thresholds.ts";
import type { Reading } from "../../org-health/index.types.ts";
import { orgHealthOrders } from "../../org-health/fleet-build-readings.ts";
import { overdueReading } from "../../org-health/overdue-readings.ts";
import type { OverdueCandidate } from "../../org-health/overdue-readings.types.ts";
import { OVERDUE_LAST_WRITTEN_FILE, OVERDUE_LIST_SWITCH_ENV, settleOverdueLists } from "../../work-gate/tick.ts";
import type { FakePortOptions, PostedDecision } from "./work-gate-org-health-port.types.ts";
import { workGateSource } from "../../lib/source-reading/work-gate-source.ts";
import type { TicketPort } from "../../ticket-port/port.types.ts";
import assert from "node:assert/strict";

const HOME = "a11ign/a11ign";
const NOW = Date.parse("2026-10-10T12:00:00Z");
const MIN = 60_000;

/**
 * An item open for `ageMinutes`, which is over the 100-minute bound of a PR.
 * A reason that moved is a change, because it says who owes the next move.
 * @param number the pull request number
 * @param reason why the item is overdue, such as `red` or `no-owner`
 * @param ageMinutes how long the item has been open, in minutes
 */
const pr = (number: number, reason = "red", ageMinutes = 240): OverdueCandidate =>
  ({ kind: "pr", number, reason, owner: "worker-1", since: NOW - ageMinutes * MIN });

/**
 * The orders `org-health` makes for one tick whose overdue list is `items`: the real reading through the real order builder.
 * The list's member order is not a change, because the detector sorts the key and so does the reading of it.
 * @param items the overdue items the tick records
 * @param now the time the reading is taken at, `NOW` by default
 */
const overdueOrders = (items: OverdueCandidate[], now = NOW) => orgHealthOrders([overdueReading({ now, items })]);

const STUCK_LINKS: Reading[] = [
  { signal: SIGNALS.NO_MERGE, status: "tripped", detail: "nothing has merged in 190 min while 6 rows wait", discriminator: `${SIGNALS.NO_MERGE}@2026-10-10T09`, firstTrippedAt: NOW - 190 * MIN },
  { signal: SIGNALS.RED_PR, status: "tripped", detail: "#4001 has been red for 130 min with nobody on it", discriminator: `${SIGNALS.RED_PR}@4001`, firstTrippedAt: NOW - 130 * MIN },
  { signal: SIGNALS.REFUSED_ROW, status: "tripped", detail: "#4002 has been refused for 160 min", discriminator: `${SIGNALS.REFUSED_ROW}@4002`, firstTrippedAt: NOW - 160 * MIN },
];

function withScenario(body: (scene: ReturnType<typeof scenario>) => void, environment: Record<string, string | undefined> = {}) {
  const scene = scenario(environment);
  try {
    body(scene);
  } finally { scene.done(); }
}

/**
 * A fresh state directory per scenario; the one thing that survives between its ticks is the last key written, as in the gate.
 * @param environment the environment the settle reads its switch from, empty by default
 */
function scenario(environment: Record<string, string | undefined> = {}) {
  const directory = mkdtempSync(join(tmpdir(), "overdue-list-"));
  const said: string[] = [];
  return {
    dir: directory, said,
    tick(orders: any[], { port = fakePort(), at = NOW }: { port?: ReturnType<typeof fakePort>; at?: number } = {}) {
      const delivered = settleOverdueLists(orders, { portFor: port.portFor, dir: directory, env: environment, log: (line) => { said.push(line); }, now: at, scope: HOME });
      return { delivered, ...port };
    },
    done: () => rmSync(directory, { recursive: true, force: true }),
  };
}

function assertStuckLinkDeliveredUntouched(scene: ReturnType<typeof scenario>, reading: Reading) {
  const orders = orgHealthOrders([reading]);
  assert.equal(orders.length, 1);
  const { delivered, writes } = scene.tick(orders);
  assert.deepEqual(delivered, orders, `${reading.signal}: the order is delivered untouched, text and key and session`);
  assert.equal(writes.length, 0, "and no row is written for it");
}

function fakePort({ failWrites = false }: FakePortOptions = {}) {
  const writes: PostedDecision[] = [];
  const scopesAsked: string[] = [];
  const portFor = (scope: string): TicketPort => {
    scopesAsked.push(scope);
    return {
      readItem() { throw new Error("recording the list must not read a row"); },
      postDecision(ref, decision) {
        if (failWrites) throw new Error("HTTP 502: the tracker could not be written");
        writes.push({ ref, decision });
        return "1";
      },
      changeState() { throw new Error("recording the list must not change a row's state"); },
      subscribe() { throw new Error("recording the list must not subscribe"); },
    };
  };
  return { portFor, writes, scopesAsked };
}

test("an overdue list that has not changed since the last write produces no order and no write", () => {
  withScenario((scene) => {
    const first = scene.tick(overdueOrders([pr(4001), pr(4002, "no-owner")]));
    assert.equal(first.writes.length, 1, "the first sight of the list is a write");
    const later = scene.tick(overdueOrders([pr(4001, "red", 300), pr(4002, "no-owner", 300)], NOW + 60 * MIN), { at: NOW + 60 * MIN });
    assert.deepEqual(later.delivered, [], "no order");
    assert.equal(later.writes.length, 0, "and no write");
    const reordered = scene.tick(overdueOrders([pr(4002, "no-owner", 10_000), pr(4001, "red", 10_000)]));
    assert.deepEqual([reordered.delivered, reordered.writes.length], [[], 0]);
    assert.deepEqual(scene.said.filter((line) => /overdue/.test(line)).length, 1, "only the change is said on stderr: a line written every tick is a repeating-log-line of its own");
  });
});

test("a changed overdue list is written once through a fake port and produces no order", () => {
  withScenario((scene) => {
    const first = scene.tick(overdueOrders([pr(4001)]));
    assert.deepEqual(first.delivered, []);
    assert.equal(first.writes.length, 1);
    assert.deepEqual(first.writes[0].ref, { tracker: "github", scope: HOME, id: 928 }, "the standing row the org-health prompts name, of the gate's own repository");
    assert.equal(first.writes[0].decision.role, "work-gate");
    assert.equal(first.writes[0].decision.kind, "overdue-list");
    assert.match(first.writes[0].decision.text, /pr#4001:red/);
    assert.match(first.writes[0].decision.text, /#4001 \(PR, red, open 4 h, owner worker-1\)/, "the detector's own wording of the item rides the comment");
    assert.deepEqual(first.scopesAsked, [HOME]);

    const second = scene.tick(overdueOrders([pr(4003, "needs-review")]));
    assert.deepEqual(second.delivered, []);
    assert.equal(second.writes.length, 1);
    assert.match(second.writes[0].decision.text, /pr#4003:needs-review/);
    assert.doesNotMatch(second.writes[0].decision.text, /4001/);

    const third = scene.tick(overdueOrders([pr(4003, "red")]));
    assert.equal(third.writes.length, 1);
    assert.deepEqual(third.delivered, []);
  });
});

test("a stuck-link number produces the order as today", () => {
  withScenario((scene) => {
    for (const reading of STUCK_LINKS) assertStuckLinkDeliveredUntouched(scene, reading);
    const together = orgHealthOrders([...STUCK_LINKS, overdueReading({ now: NOW, items: [pr(4001)] })]);
    const { delivered, writes } = scene.tick(together);
    assert.deepEqual(delivered, together.filter((order) => !/org-health\/overdue@/.test(order.causeKey)));
    assert.equal(delivered.length, 3);
    assert.equal(writes.length, 1, "the list is recorded in the same tick");
    for (const order of delivered) assert.match(order.prompt, /ALSO TRIPPED \(3\): .*overdue/, "the numbers still name the other signals tripped, as before");
  });
});

test("negative control: with the switch off, the overdue list produces today's order", () => {
  const orders = overdueOrders([pr(4001)]);
  withScenario((scene) => {
    const { delivered, writes, scopesAsked } = scene.tick(orders);
    assert.equal(orders.length, 1, "the control is a tick that does make the order");
    assert.deepEqual(delivered, orders, "the order comes back untouched");
    assert.deepEqual([writes.length, scopesAsked.length], [0, 0], "with no write and no port asked");
    assert.equal(orders[0].session, "ceo");
    assert.equal(orders[0].cause, "org-health");
  }, { [OVERDUE_LIST_SWITCH_ENV]: "off" });
  withScenario((on) => assert.deepEqual(on.tick(orders).delivered, []));
});

test("a write that fails keeps the order and records nothing, so the next tick writes the list", () => {
  withScenario((scene) => {
    const orders = overdueOrders([pr(4001)]);
    const failed = scene.tick(orders, { port: fakePort({ failWrites: true }) });
    assert.deepEqual(failed.delivered, orders, "a list that could not be recorded still wakes: every doubt is a wake");
    assert.ok(scene.said.some((line) => /COULD NOT WRITE the overdue list to #928 \(HTTP 502/.test(line)), scene.said.join(""));
    assert.throws(() => readFileSync(join(scene.dir, OVERDUE_LAST_WRITTEN_FILE), "utf8"), /ENOENT/, "no key was kept for a comment that did not land");
    const retried = scene.tick(orders);
    assert.deepEqual(retried.delivered, []);
    assert.equal(retried.writes.length, 1, "and the retry is the one write");
  });
});

test("an order that is not the overdue list is left alone, whoever it is for", () => {
  withScenario((scene) => {
    const others = [
      ...orgHealthOrders([{ signal: SIGNALS.TOOL_VERSION, status: "tripped", detail: "a runner is behind", discriminator: `${SIGNALS.TOOL_VERSION}@node` }]),
      { session: "orchestrator", cause: "repeating-log-line", prompt: "a line", causeKey: "orchestrator/repeating-log-line/x" },
      { session: "ceo", cause: "claim-stall", prompt: "p", causeKey: "ceo/org-health/overdue@pr#1:red" },
    ];
    const { delivered, writes } = scene.tick(others);
    assert.deepEqual(delivered, others);
    assert.equal(writes.length, 0);
  });
});

test("the gate's `main` passes its orders through the settle, after the dead man's switch and before the suppression", () => {
  const source = workGateSource();
  const switchAt = source.indexOf("...deadMansSwitch({ orders: tick.orders,");
  const callAt = source.indexOf("quietOrgHealth(settleOverdueLists(tick.orders, { portFor: portOf })");
  assert.ok(switchAt > 0 && callAt > switchAt, "the call site exists, and sits after the dead man's switch has read the orders");
});
