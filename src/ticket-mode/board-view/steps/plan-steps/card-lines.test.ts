import assert from "node:assert/strict";
import { test } from "node:test";

import { PR } from "../../waits/blocker-cleared.test.support.ts";
import { stepQueuedLine, stepRunningLine } from "./card-lines.ts";

test("A11-168: the line names the last merged step and the next, queued until it runs", () => {
  assert.equal(stepQueuedLine([{ step: 1, of: 9 }]), "step 1 of 9 merged; step 2 queued");
  assert.equal(stepRunningLine([{ step: 1, of: 9 }, { step: 2, of: 9 }]), "step 2 of 9 merged; step 3 running");
  assert.equal(stepQueuedLine([]), null, "a run that is no later step says nothing");
});

test("A11-173: a step the board counted says so in the queued and running lines, and a step the declaration named does not", () => {
  assert.equal(stepQueuedLine([{ step: 2, of: 9, counted: true }]), "step 2 of 9 merged (counted by the board: the Partial line named no step); step 3 queued");
  assert.equal(stepRunningLine([{ step: 2, of: 9, counted: true }]), "step 2 of 9 merged (counted by the board: the Partial line named no step); step 3 running");
  assert.equal(stepQueuedLine([{ step: 2, of: 9 }]), "step 2 of 9 merged; step 3 queued");
});

test("A11-258: the line of the step queued after a cleared blocker names the merged pull requests, and a step that cleared none reads as it did", () => {
  assert.equal(stepQueuedLine([{ step: 1, of: 2, prs: [PR], cleared: true }]), "the blocker cleared: a11ign/agent-org #1885 merged; step 2 of 2 queued");
  assert.equal(stepRunningLine([{ step: 1, of: 3, prs: [PR], cleared: true }]), "the blocker cleared: a11ign/agent-org #1885 merged; step 2 of 3 running");
  assert.equal(stepQueuedLine([{ step: 1, of: 3, prs: [PR] }]), "step 1 of 3 merged; step 2 queued");
  assert.equal(stepQueuedLine([{ step: 1, of: 3, prs: [], cleared: true }]), "step 1 of 3 merged; step 2 queued", "no pull request to name");
});
