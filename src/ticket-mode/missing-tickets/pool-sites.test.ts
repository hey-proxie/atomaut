import assert from "node:assert/strict";
import { test } from "node:test";

import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { MergedOptions } from "./pool-sites.types.ts";
import { refusingWrite } from "./refusing-fixture.ts";

const PULL = "https://github.com/a11ign/agent-org/pull/1";
const LINES = "## Done-when\n\n### After merge (who runs it)\n\n- The page loads (ops)\n";

/** NBF-1's finished run with its pull request merged, over a tracker that answers `over`; its state is `trackerState`, and its text `description`. */
function merged(over: Partial<TicketSource>, { description = "", trackerState }: MergedOptions) {
  const fake = createFakeTracker();
  const source: TicketSource = { assigned: fake.assigned, read: fake.read, download: fake.download, keywords: fake.keywords, ...over };
  const made = poolFixture({ source, descriptions: { "NBF-1": description } });
  const [entry] = made.store.get().entries;
  made.store.set({ ...made.store.get(), entries: [{ ...entry, phase: "finished", finishedAt: 100, outcome: { kind: "ready-pr", prs: [{ repo: "agent-org", url: PULL }] }, pullStates: { [PULL]: "merged" }, ...(trackerState !== undefined && { trackerState }) }] });
  const refreshThenRestart = async (): Promise<void> => {
    for (let at = 0; at < 5; at += 1) await made.pool.refreshTracker();
    const restarted = made.restart({ source });
    for (let at = 0; at < 2; at += 1) await restarted.refreshTracker();
  };
  return { ...made, refreshThenRestart };
}

test("HEY-272: the After-merge list of a ticket the tracker does not have is tried three times, and stays on the board unposted", async () => {
  const gone = refusingWrite();
  const made = merged({ comment: gone.write }, { description: LINES, trackerState: "completed" });
  await made.refreshThenRestart();
  assert.equal(gone.calls.length, 3);
  assert.deepEqual([made.entry("NBF-1").afterMerge?.length, made.entry("NBF-1").afterMergePosted], [1, undefined]);
});

test("HEY-272: the completion of a merged run whose ticket the tracker does not have is tried three times", async () => {
  const gone = refusingWrite();
  const made = merged({ complete: gone.write, stateTypes: async () => new Map([["NBF-1", "started"]]) }, {});
  await made.refreshThenRestart();
  assert.equal(gone.calls.length, 3);
  assert.equal(made.entry("NBF-1").closedByBoard, undefined);
});
