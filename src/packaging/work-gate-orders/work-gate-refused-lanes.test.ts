// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- imports the gate, whose default readers spawn `gh`; every lane is read through an injected `run` that refuses, and the per-tick reads are stubs, so nothing is spawned
/**
 * A lane whose read was refused is `null`, and the tick turns it into an empty list once. The functions that make the orders take a list and
 * no longer allow for `null`, so a lane that reached them unread would stop the tick for every repository.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { scopesOf } from "../../work-gate/vocabulary.ts";
import { readLanes, scopeTick } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import type { TickReadings } from "../host-project/keyed-scope-without-tracker.types.ts";

const REPO = "a11ign/a11ign";
const [scope] = scopesOf([{ tracker: [{ key: "", repo: REPO }], code: [{ key: "", repo: REPO }] }]);

const readings = {
  code: (prs: unknown[]) => ({ prs, required: null, baseTip: null, unarmed: null }),
  tracker: () => ({ claimedComments: [], epics: [], closedRows: [], closings: null }),
} as unknown as TickReadings;

function refusedRun(): string {
  throw new Error("gh: HTTP 403: API rate limit exceeded");
}

test("a tick whose every lane was refused makes no order, says which lanes, and does not stop", () => {
  const read = readLanes(scope, refusedRun);
  assert.deepEqual([read.prs, read.readyRows, read.openRows], [null, null, null], "CONTROL: a refused lane is null, or this test reads empty lists");
  const tick = scopeTick(scope, { drain: false, read, readings, identities: { exact: [], pattern: [] }, ownerlessAsk: true });
  assert.deepEqual(tick.orders, []);
  assert.equal(tick.refused.length, 2);
});
