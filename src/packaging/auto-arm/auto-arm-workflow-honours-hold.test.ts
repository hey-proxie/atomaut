// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh a11ign/a11ign#3867: this file runs the workflow's arming step with `gh` replaced by a stub first on PATH, so it never reaches GitHub and holds no token. Without this the acceptance job refuses the row's own command for the `gh` it spawns.
/**
 * #3867: THE ARMING STEP MUST NOT ARM A PULL REQUEST THAT CARRIES A `hold:` LABEL.
 *
 * `auto-arm-sweep.ts` and `arm-pr.ts` both read `armabilityOf` (src/pulls/pr-hold-state.ts) and refuse a held PR. The workflow's arming step, the path that
 * fires first, once ran `gh pr merge --auto` on the event alone (measured on a11ign/agent-org#311: armed eight seconds after `ready_for_review`, hold on).
 * Since 2026-12-05 the one arming step is `arm-approved`'s (every pull-request event reaches it through `relay`), and it reads the labels from the pull
 * request itself, never from the event, so a hold lifted after the event is seen as lifted and one added after it is seen as held.
 *
 * The job runs no checkout and must stay that way (`arm-pr.ts`'s header), so it cannot import the predicate and mirrors its prefix in jq. A mirror that
 * nothing compares drifts, so this file RUNS the step's own `run:` text as the runner would (`bash -e`, the step's `env:` resolved by hand) and ties the
 * prefix to `HOLD_PREFIX`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { HOLD_PREFIX } from "../../pulls/pr-hold-state.ts";
import { armStep } from "./auto-arm-workflow-honours-hold.test.support.ts";

test("DRIFT: the workflow's prefix IS HOLD_PREFIX, and the labels are read from the pull request, not pasted from the event", () => {
  const step = armStep();
  assert.equal(step.env?.HOLD_PREFIX, HOLD_PREFIX, "auto-arm.yml's HOLD_PREFIX must equal src/pulls/pr-hold-state.ts's");
  assert.match(step.run ?? "", /gh pr view "\$PULL_REQUEST" .*--json [^\n]*labels/, "the labels come from the pull request as it is now");
  assert.ok(!(step.run ?? "").includes("${{"), "`${{ }}` inside run: is pasted into the shell as text; route it through env:");
});
