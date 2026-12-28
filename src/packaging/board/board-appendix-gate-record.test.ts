/**
 * #429, ON THE TRACKED RECORD -- the one assertion about the appendix's verdict slot that no fixture can make.
 *
 * `board-appendix-gate-kind.test.ts` tests `latestVerdictGate` directly, so a revert at `reported()`'s CALL
 * SITE -- the slot back to "newest entry of any kind" -- leaves every one of its tests green. This reads the
 * slot `reported()` actually fills from `docs/board/reported/`, and it is the test that catches that revert.
 * In its own file because it imports `board-data.ts`, whose `gh` is the code host's runner (it spawned `gh` itself
 * until A11-160, step 8), and CI's acceptance job refuses a test that reaches `gh`; it runs in the ordinary `ts` suite.
 * It reads the tracked record and stubs no answer of GitHub's, so step 8 left its case as it was.
 */
import { declareWalkScope } from "../../lib/walk-scope.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import { isConformanceGate, reported, worstVerdict } from "../../board/board-data.ts";
import type { GateOutput } from "./board-appendix-gate-record.types.ts";

/**
 * This guard reads only `docs` and `.agent-org` (read by `repo-identity.mjs`), so a diff that cannot reach them need not run it.
 * `declareWalkScope` fails the file when it reads outside the scope, so a scope that is too narrow is loud, and an undeclared one would run on every pull request.
 */
export const WALK_SCOPE = ["docs", ".agent-org"];
await declareWalkScope(import.meta.url);

/** A checkout whose record holds no gate has nothing for the slot to hold, so this subtest skips there with that reason rather than asserting over nothing. The acceptance fixture's record is empty by design (its `gates/` holds only `.gitkeep`). */
const SKIP_NO_GATE = reported().gates.length > 0 ? false
  : "the checkout's board record holds no gate (the acceptance fixture's is empty by design: its gates/ holds only .gitkeep), so the appendix slot has nothing to hold";

test("#429, ON THE TRACKED RECORD: the appendix slot holds a conformance gate that carries a verdict, or nothing", { skip: SKIP_NO_GATE }, () => {
  const { latestGate, gates } = reported();
  assert.ok(gates.length > 0, "no gate recorded, so this asserts over nothing");
  if (latestGate === null) {
    assert.ok(gates.every((g: unknown) => !isConformanceGate(g) || worstVerdict((g as GateOutput).output) === null),
      "the slot is empty while a verdict-bearing conformance gate is recorded");
    return;
  }
  assert.ok(isConformanceGate(latestGate), `the slot holds a non-conformance entry: ${String(latestGate.command).split("\n", 1)[0]}`);
  assert.notEqual(worstVerdict(latestGate.output), null, "the slot holds a conformance run with no verdict line");
});
