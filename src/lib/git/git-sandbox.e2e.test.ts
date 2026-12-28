/**
 * The case of `git-sandbox.test.ts` (which says what (1) to (3) pin) that asks a real sandbox repository for its settings, so that starts `git`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { withGitSandbox } from "./git-sandbox.ts";

test("A11-301 (3) BEHAVIOUR: the sandbox repository is made with automatic maintenance off", () => {
  withGitSandbox((box) => {
    assert.equal(box.run(["config", "--get", "maintenance.auto"]).trim(), "false");
    assert.equal(box.run(["config", "--get", "gc.auto"]).trim(), "0");
  });
});
