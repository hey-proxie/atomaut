/** Tests of `tree-cleanliness.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { forgetActivation } from "../../../plugins/active.ts";
import { worktreeCleanliness } from "../../../row-claim-program.ts";
import type { WhyOf } from "../../../work-gate/claim-stalled/clean-tree.types.ts";

afterEach(() => forgetActivation());

test("#2842 `worktreeCleanliness` -- a git that cannot answer is NOT clean, and says so", () => {
  const out = worktreeCleanliness({ worktree: "/nonexistent/wt" }, { run: (() => { throw new Error("fatal: cannot change to '/nonexistent/wt'"); }) as never });
  assert.equal(out.clean, false);
  assert.match((out as WhyOf).why, /git could not answer \(fatal: cannot change.*"could not ask" is not "clean"/);
});
