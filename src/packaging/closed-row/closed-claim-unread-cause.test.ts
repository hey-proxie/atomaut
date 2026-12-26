// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fake code host's rows answer from a world held in memory; `log` is an injected seam; nothing here reaches `gh` or the network (A11-160, step 6)
/**
 * Each case calls the gate's own read, never a copy of it.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { closedClaimsWhenWorkerListed } from "../../work-gate/tick.ts";

const agents = [{ label: "worker-5011", status: "working" }];
const CLAIM = ["in-progress", "session:worker-5011"];

afterEach(() => forgetActivation());

/** The fake code host in place, holding row 5011 closed and still carrying the claim. */
function closedClaim() {
  const host = createFakeCodeHost();
  host.rowsWorld.rows.set(5011, fakeRow(host.rowsWorld, 5011, { state: "CLOSED", labels: CLAIM, closedAt: "2026-10-12T19:00:00Z" }));
  substituteCodeHost(host);
  return host.rowsWorld;
}

test("#948 (1) a refused call names gh's own first stderr line on the log", () => {
  const log: string[] = [];
  closedClaim().failures.set("closedClaimedRowsOf", Object.assign(new Error("Command failed: gh api repos/a11ign/agent-org/issues/5011"), { status: 1,
    stderr: "gh: Could not resolve to an Issue with the number 5011.\nmore detail\n" }));
  assert.deepEqual(closedClaimsWhenWorkerListed(agents, undefined, (line) => { log.push(line); }), { rows: null, agents }, "a refusal is still UNREAD, not an empty list");
  assert.ok(log.some((line) => /^closed-claim: the read of \S+ was refused: gh: Could not resolve to an Issue with the number 5011\.\n$/.test(line)), `the cause is on the log: ${JSON.stringify(log)}`);
});

test("#948 (4) CONTROL: a closed claimed row read successfully logs NOTHING", () => {
  const log: string[] = [];
  closedClaim();
  const read = closedClaimsWhenWorkerListed(agents, undefined, (line) => { log.push(line); });
  assert.deepEqual(read?.rows?.map((row) => row.number), [5011], "the closed claim is read");
  assert.deepEqual(log, [], "no cause is printed for a read that succeeded");
});
