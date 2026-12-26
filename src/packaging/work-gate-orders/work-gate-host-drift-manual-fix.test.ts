// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure: `hostDriftOrders` over in-memory findings; nothing reaches `gh`, `git`, `herdr` or the network
/** The `causeKey` keeps every finding, manual ones included, so an order already in the ledger is not minted again by this change. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { hostDriftOrders } from "../../work-gate-program.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";

const STALE = { unit: "a11ign-board-report.service", problem: "STALE", detail: "the installed copy differs from the one in the repository." };
/** The manualFix fixtures copy the shape host-units.ts gives a finding, because this file may not import that module: the acceptance job has no git history and that module reaches it. host:check still reports every manualFix finding, and host-units.test.ts pins that, so it goes red if the detector drops the field. */
const MANUAL_LOGIN = { unit: "/home/agent/.config/gh", problem: "HUMAN LOGIN ON THE HOST", manualFix: true, detail: "it is logged in as `DanBeckDev`." };
const MANUAL_CODEX = { unit: "/home/agent/repos/a11ign", problem: "CLONE NOT TRUSTED BY CODEX", manualFix: true, detail: "a trust grant is a ruling." };

test("#3703: a drift set of only manualFix findings is not delivered to orchestrator, on this tick or the next", () => {
  for (const set of [[MANUAL_LOGIN], [MANUAL_LOGIN, MANUAL_CODEX]]) {
    assert.deepEqual(hostDriftOrders(set), [], `${set.length} manual finding(s): nothing orchestrator can run clears them`);
    assert.deepEqual(hostDriftOrders(set), [], "and the same set a tick later mints no order under the same key either");
  }
});

test("#3703 CONTROL: a set holding one finding host:install CAN clear still orders orchestrator, with the full procedure, unchanged", () => {
  const [order, ...rest] = hostDriftOrders([MANUAL_LOGIN, STALE]);
  assert.deepEqual(rest, [], "one order for the whole set");
  assert.equal(order.session, "orchestrator");
  assert.equal(order.cause, "host-units-stale");
  assert.equal(order.causeKey, `orchestrator/host-units-stale/${[MANUAL_LOGIN, STALE].map((f) => `${f.unit}:${f.problem}`).toSorted(compareCodeUnits).join(".")}`);
  assert.match(order.prompt, /2 finding\(s\)/, "the manual finding is still listed beside the one the remedy clears");
  assert.match(order.prompt, /THIS IS A DETECTOR, NOT AN INSTALLER/);
  assert.match(order.prompt, /SO READ BEFORE YOU RUN/, "the second-reading procedure is intact");
  assert.match(order.prompt, /pnpm run host:install/);
  assert.match(order.prompt, /REMOVED/);
  assert.equal(hostDriftOrders([STALE]).length, 1);
});

test("#3703: the order ends by itself once the remedy has run and only the manual finding remains", () => {
  assert.equal(hostDriftOrders([MANUAL_LOGIN, STALE]).length, 1, "before host:install");
  assert.deepEqual(hostDriftOrders([MANUAL_LOGIN]), [], "after it: the STALE finding is gone, the person's login is not, and nobody is ordered");
});

test("HEY-35: a failed unit is listed in a drift order and is no part of its key, so a unit that fails and recovers wakes nobody again", () => {
  const failed = { unit: "a11ign-tmp-prune.service", problem: "UNIT FAILED", manualFix: true, detail: "its last run failed." };
  const [[alone], [both]] = [hostDriftOrders([STALE]), hostDriftOrders([STALE, failed])];
  assert.equal(both.causeKey, alone.causeKey);
  assert.match(both.prompt, /a11ign-tmp-prune\.service: UNIT FAILED/);
  assert.deepEqual(hostDriftOrders([failed]), []);
});
