// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the `gh` here is a stub first on PATH of a spawned sweep; nothing reaches GitHub
/** THE SWEEP AS A PROCESS, once: the real program reaches `gh` through the GitHub plugin, and says, exits and writes as the unit tests beside it have it. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { casesFor, EJECTED_3460, LAST_REMOVAL, REPO } from "./arm-refuses-an-ejected-pr.test.support.ts";
import { processSweep } from "../../../src/pulls/auto-arm-sweep-process.test.support.ts";

/** The sweep program over `ejection`, the queue read. */
const driveSweep = (ejection: unknown) => processSweep(REPO, casesFor(ejection));

test("#3487 (1) sweep, as a process: #3460's timeline is SKIPPED with the ejection time and nothing is merged", () => {
  const out = driveSweep(EJECTED_3460);
  assert.equal(out.merged, false, out.said);
  assert.match(out.said, /SWEEP: #3460 SKIPPED -- the merge queue EJECTED it/);
  assert.ok(out.said.includes(LAST_REMOVAL), out.said);
  assert.equal(out.status, 0, "a PR waiting for a push is not an arming failure, as a hold is not");
});
