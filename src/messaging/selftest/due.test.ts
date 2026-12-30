import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { isMessagingChange, selftestDue } from "./due.ts";
import { START } from "./selftest.test.support.ts";
import { RETRY_AFTER_MS } from "./selftest-state.ts";

describe("done-when 4: the trigger is a pure function", () => {
  const base = { lastPassed: "v0.49.1", current: "v0.49.2", changedFiles: ([]), pending: false, lastAttemptAt: (null), now: START };

  test("tag unchanged: no run", () => {
    assert.equal(selftestDue({ ...base, current: "v0.49.1", changedFiles: ["src/messaging/converse.ts"] }).run, false);
  });
  test("tag moved with a messaging change: run", () => {
    for (const file of ["src/messaging/converse.ts", "src/sessions/prompt-session.ts", "src/agents/herdr-agents.ts", "src/herdr-agents/open-pane.ts", "src/project/project-roles.ts"]) assert.equal(selftestDue({ ...base, changedFiles: [file, "README.md"] }).run, true, file);
  });
  test("tag moved with none, or with only a messaging TEST: no run", () => {
    assert.equal(selftestDue({ ...base, changedFiles: ["src/work-gate.ts", "README.md"] }).run, false);
    assert.equal(selftestDue({ ...base, changedFiles: ["src/messaging/converse.test.ts", "src/messaging/providers/fake-provider.ts"] }).run, true, "fake-provider.ts is a .ts under messaging/ and is a shipped path");
    assert.equal(selftestDue({ ...base, changedFiles: ["src/messaging/converse.test.ts"] }).run, false);
  });
  test("first ever run (no recorded version): run, whatever changed", () => {
    assert.deepEqual(selftestDue({ ...base, lastPassed: null, changedFiles: null }), { run: true, settled: false, reason: "no run is recorded as passed, so v0.49.2 is checked" });
  });
  test("a change that could not be read is a reason to run, never a reason not to", () => {
    assert.equal(selftestDue({ ...base, changedFiles: null }).run, true);
  });
  test("no release tag at HEAD: no run; a run still waiting for the seat: no second run", () => {
    assert.equal(selftestDue({ ...base, current: null, lastPassed: null }).run, false);
    assert.equal(selftestDue({ ...base, lastPassed: null, pending: true }).run, false);
  });
  test("a failed run is not a pass, and is retried once the back-off has passed", () => {
    const failed = { ...base, changedFiles: ["src/messaging/converse.ts"], lastAttemptAt: START };
    assert.equal(selftestDue({ ...failed, now: START + RETRY_AFTER_MS - 1 }).run, false);
    assert.equal(selftestDue({ ...failed, now: START + RETRY_AFTER_MS }).run, true);
  });
  test("the path list: positive control for the matcher, and what it deliberately leaves out", () => {
    assert.ok(isMessagingChange(["src/messaging/listen.ts"]));
    assert.ok(!isMessagingChange(["src/work-gate.ts", "docs/messaging.md", "src/messaging/listen.test.ts"]));
    assert.ok(!isMessagingChange(["src/messaging", "src/sessions/prompt-session.ts.bak", "lib/src/sessions/prompt-session.ts", "src/sessions/prompt-session.mts"]), "the pattern is anchored: a near miss is not a messaging path");
  });
});
