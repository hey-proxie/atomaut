// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure queue transition
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeTicket } from "../../plugins/fakes/tracker.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { enqueue } from "./queue-entries-and-outcomes.ts";
import { recordPlanBlockers } from "./queue-plan-blockers.ts";
import { resumeQueue } from "./queue-transitions.ts";

const queue = resumeQueue(enqueue(emptyQueue(1), [fakeTicket("NBF-1")], { choice: { model: "sonnet", effort: "high" }, now: 0 }));

test("A11-272: recording a plan's blockers drops the entry's read blockers and sets its waitMerged; no keys change nothing", () => {
  assert.equal(recordPlanBlockers(queue, "NBF-1", []), queue);
  const read = { ...queue, entries: queue.entries.map((entry) => ({ ...entry, blockers: [] })) };
  const [after] = recordPlanBlockers(read, "NBF-1", ["NBF-2", "NBF-9"]).entries;
  assert.equal(after.blockers, undefined);
  assert.deepEqual(after.waitMerged, ["NBF-2", "NBF-9"]);
});
