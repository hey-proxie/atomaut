// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network.
/**
 * (#1518) (b) THE CONTROL of the pacing bounds in `gh-secondary-burst.e2e.test.ts`: the same 40 calls with the bound lifted overlap. Its own file, since one file may start at most 50 programs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { IN_FLIGHT, WINDOW_MS, pacedRun, peakInFlight } from "./gh-secondary-burst.test.support.ts";

test("(b) POSITIVE CONTROL: the same calls with the bound lifted overlap beyond the in-flight bound", async () => {
  const { events } = await pacedRun({ A11Y_GH_PACE_INFLIGHT: "20", A11Y_GH_PACE_PER_MINUTE: "1000", A11Y_GH_PACE_WINDOW_MS: String(WINDOW_MS) });
  assert.ok(peakInFlight(events) > IN_FLIGHT, `unpaced, the producers overlap beyond ${IN_FLIGHT}, read a peak of ${peakInFlight(events)}`);
});
