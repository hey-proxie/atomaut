
/**
 * agent-org#1398: an environment failure is refused before any `gh` call unless it quotes the command that failed, and the same words elsewhere are not.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { NEEDS_JQ, EXIT_MALFORMED, AFTER_MERGE_OF_MAIN, posted, runDoor } from "./second-review-fixture.ts";

const ENVIRONMENT_REFUSAL = "**Review of #7 at `c7764afb`, by reviewer-7: not convinced (environment)**";

test("3: a not-convinced whose first line names (environment) is refused before ANY gh call, exit 2", () => {
  const { status, calls, stderr } = runDoor({ head: AFTER_MERGE_OF_MAIN, verdict: "not-convinced", opener: ENVIRONMENT_REFUSAL });
  assert.equal(status, EXIT_MALFORMED);
  assert.deepEqual(calls, [], "not one `gh` call, not even a read");
  assert.match(stderr, /an environment failure is not a verdict unless it quotes the command that failed/, "agent-org#1398: the hand-off is the verdict file");
});

test("3 CONTROL: the same text under `convinced` is not refused for the word", { skip: NEEDS_JQ }, () => {
  const opener = "**Review of #7 at `c7764afb`, by reviewer-7: convinced (environment)**";
  const { status, calls, stderr } = runDoor({ head: AFTER_MERGE_OF_MAIN, verdict: "convinced", opener });
  assert.equal(status, 0, stderr);
  assert.equal(posted(calls).length, 1);
});

test("3 CONTROL: `convinced` with (CI run <id>) is unchanged, and a not-convinced that does not say (environment) posts", { skip: NEEDS_JQ }, () => {
  assert.equal(runDoor({ head: AFTER_MERGE_OF_MAIN }).status, 0);
  const real = "**Review of #7 at `c7764afb`, by reviewer-7: not convinced (CI run 41)**";
  const { status, calls } = runDoor({ head: AFTER_MERGE_OF_MAIN, verdict: "not-convinced", opener: real });
  assert.equal(status, 0);
  assert.match(posted(calls)[0], /--request-changes/);
});

test("3: the first line only: (environment) in the BODY is not the opener's", { skip: NEEDS_JQ }, () => {
  const { status } = runDoor({ head: AFTER_MERGE_OF_MAIN, verdict: "not-convinced",
    opener: "**Review of #7 at `c7764afb`, by reviewer-7: not convinced (CI run 41)**\n\nThe (environment) was fine." });
  assert.equal(status, 0);
});
