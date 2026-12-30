import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { liveRuns, T0 } from "../../pool-resume/pool-resume-fixture.ts";
import { find } from "../../queue/queue-entries-and-outcomes.ts";
import { queueOf } from "../../queue/queue-resume-records.test.support.ts";
import { clockOf } from "../run-view/update-banner.ts";
import { resumeLine } from "./worker-words.ts";

test("A11-279: a running run's card says the board's resume of it, and nothing once it has none or is not running", () => {
  const running = present(find(queueOf(["NBF-1"]), "NBF-1"), "the queue entry of NBF-1");
  assert.equal(resumeLine(running), null);
  assert.equal(resumeLine({ ...running, resume: { at: T0, after: "restart" } }), `Resumed after a restart at ${clockOf(T0)}`);
  assert.equal(resumeLine({ ...running, resume: { at: T0 + 10 * 60_000, after: "idle", idleSince: T0 } }), `Idle since ${clockOf(T0)}, resumed at ${clockOf(T0 + 10 * 60_000)}`);
  assert.equal(resumeLine({ ...running, resume: { at: T0, after: "restart", refused: "agent target w1:p1 is busy" } }), "could not be prompted: agent target w1:p1 is busy");
  assert.equal(resumeLine({ ...running, phase: "finished", resume: { at: T0, after: "restart" } }), null);
});

test("A11-279: a card whose prompt herdr refused still says the environment is missing", async () => {
  const run = await liveRuns(["NBF-1"]);
  const entry = { ...run.entry("NBF-1"), resume: { at: T0, after: "restart" as const, refused: "agent target w1:p1 is busy", environment: "missing" as const } };
  assert.equal(resumeLine(entry as never), "could not be prompted: agent target w1:p1 is busy; environment missing: the gh wrapper will refuse its pull request until it is restarted");
});
