// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the code host and the reviewer are injected; the pool is driven over fakes and its state is in a throwaway folder
/** HEY-159: a command the board stopped is in the log of the run it belonged to, and of no other */
import assert from "node:assert/strict";
import { test } from "node:test";
import { poolFixture } from "../pool/pool-fixture.ts";
import { logOf } from "../queue/run-log.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { hostSample } from "./samples.test.support.ts";

const STOPPED = { kind: "command-stopped", command: "ugrep -rli foresay .", pid: 4242, resource: "io", heldMs: 600_000, figure: "41.0 GB" } as const;

test("HEY-159: the log of the run whose command was stopped says so, with the time, and another run's log does not", async () => {
  const made = poolFixture({ keys: ["NBF-1", "NBF-2"] });
  const pool = made.restart({ hostView: () => ({ sample: hostSample({ at: 0 }), state: { state: "calm", why: "nothing stalls", quiet: 0 }, ledger: [], peaks: {} }) });
  await pool.tick();
  pool.noteCommandStopped(runUnitName("NBF-1"), STOPPED);
  const events = logOf(made.store.get(), "NBF-1").filter((event) => event.kind === "command-stopped");
  assert.equal(events.length, 1);
  assert.deepEqual({ ...events[0]!, at: 0 }, { ...STOPPED, at: 0 });
  assert.equal(typeof events[0]!.at, "number");
  assert.deepEqual(logOf(made.store.get(), "NBF-2").filter((event) => event.kind === "command-stopped"), []);
});

test("HEY-159: a run the queue does not name is logged nowhere, and nothing throws", async () => {
  const made = poolFixture({ keys: ["NBF-1"] });
  const pool = made.restart({});
  await pool.tick();
  pool.noteCommandStopped("agent-org-run-NBF_9", STOPPED);
  assert.deepEqual(Object.values(made.store.get().runLog ?? {}).flat().filter((event) => event.kind === "command-stopped"), []);
});
