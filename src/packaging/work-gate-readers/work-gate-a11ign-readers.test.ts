/**
 * #1602: THE WORK-GATE SUBTESTS THAT READ A11IGN'S OWN CHECKOUT, NOT THE FIXTURE PROJECT.
 *
 * `work-gate.test.ts` is pointed at `src/packaging/fixtures/project-tree/` by the row-1602 Acceptance. The tests here
 * read a fact that tree cannot supply -- its git index (`declaredRegionFiles` reads `git ls-files`, and the Acceptance
 * copies the tree without staging it), a11ign's roster (`worker-capture`), its CI job names (`ci.yml`), its shipped units,
 * or the text of a role brief. Each is moved here whole, byte-for-byte, with the reader named in
 * `docs/project-tree-dependency.md`. Against a11ign's checkout they run; against the fixture each one skips with
 * the reason `SKIP_FIXTURE` names (#1651), and nothing is weakened. The runner serves the fixture whatever `ATOMAUT_HOST` names (HEY-74,
 * `src/test-host/test-host.ts`), so they run only when `ATOMAUT_TEST_PROJECT_TREE` names a11ign's checkout (HEY-76). The imports after the tests run nothing on import, and the `beforeEach` clears the process-wide refusal a rate-limit fake would leave behind.
 */
/**
 * #912: THE TICK IS A SCRIPT, AND THESE ARE THE ANSWERS IT MUST NOT GET WRONG.
 *
 * Six sessions each held a standing cron and woke every 10-30 minutes to ask a question one API call
 * answers -- 672 model turns a day, most finding nothing, which exhausted a weekly allowance in three
 * days. `work-gate.ts` is that question, asked for free. So the failures that matter here are the ones
 * that would either put the org back to sleep or wake all of it:
 *
 * A REFUSED READ MUST NEVER READ AS QUIET. Both readers return `null` for a refusal and never `[]`
 * (#1286's rule, and its reason: a refused `gh` exits non-zero with EMPTY stdout, so `[]` reports "nothing
 * is queued" and the org acts on it). The positive control is that an empty queue still returns `[]` and
 * still means quiet -- a reader answering `refused` whenever unsure blocks every quiet morning.
 *
 * AND THE POSITIVES ARE NOT OPTIONAL, for `review-verdict.test.ts`'s reason one level up: a `decide` that
 * returned `[]` for everything satisfies every "no order" case perfectly and would wake nobody, ever.
 */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { shippedUnits } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { SKIP_FIXTURE, NOT_A11IGN } from "./work-gate-readers-fixture.ts";
import { CAUSES, START_CAUSES } from "../../failures/cause-declaration.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { PROJECT_TREE_ENV } from "../../test-host/test-host-project-tree.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
beforeEach(() => forgetRefusedReads());
afterEach(() => forgetActivation());

const projectTreeNamed = process.env[PROJECT_TREE_ENV];
test(`the a11ign readers RAN: the checkout ${PROJECT_TREE_ENV} names carries packages/`, { skip: projectTreeNamed ? false : `${PROJECT_TREE_ENV} is unset: ${NOT_A11IGN}` }, () => {
  assert.ok(trackedTopLevelDirectories().includes("packages"), `${PROJECT_TREE_ENV} is set but the checkout it names tracks no packages/: the a11ign readers skipped`);
});

test("#2493: product-manager's brief says `SOLE HOLDER IS A HELD PR`, and what to read next, in ONE bullet", { skip: SKIP_FIXTURE }, () => {
  const brief = readFileSync(join(HOME_CHECKOUT, ".agent-org/roles/product-manager.md"), "utf8");
  const start = brief.indexOf("- **A ready audit that names a B4 holder");
  assert.ok(start !== -1, "the bullet is gone");
  const bullet = brief.slice(start, brief.indexOf("\n- **", start + 1));
  assert.match(bullet, /`SOLE HOLDER IS A HELD PR`/);
  assert.match(bullet, /only holder carries `hold:`/, "the condition that makes the line true");
  assert.match(bullet, /FIRST audit/, "the point of the row: the cycle is named at the first reading, not the fifth");
  assert.match(bullet, /--add-blocked-by/, "and the remedy is the edge, which is data, not a comment");
});

test("every cause is classified as START or FINISH -- a new one cannot default into a window", { skip: SKIP_FIXTURE }, () => {
  const finish = CAUSES.filter((c: string) => !START_CAUSES.includes(c)).toSorted(compareCodeUnits);
  assert.deepEqual(START_CAUSES.toSorted(compareCodeUnits),
    ["blocked-unexaminable", "epic-finished", "epic-unfiled", "fleet-batch-due",
      "lane-backlog-unpromoted", "org-stalled", "ready-queue-empty", "ready-row-unclaimed",
      "unclaimed-blocker-cleared"]);
  assert.deepEqual(finish, ["answer-given", "answer-label-unexplained", "answer-owed", "awaiting-evidence-stale", "backlog-aged-unpromoted", "blocker-cleared", "chairman-answered", "chairman-blocked",
    "claim-stalled", "claimed-row-amended", "closes-unresolved-repo-wide", "disk-headroom-low", "draft-awaiting-verdict", "draft-convinced-not-ready", "hold-holder-idle", "host-units-stale",
    "lab-job-finished", "org-health", "org-retrospective", "pr-approval-not-counted", "pr-checks-failing", "pr-codeowner-review-missing", "pr-green-unarmed", "pr-merge-conflict", "pr-review-blocked", "primary-stale", "ready-row-incomplete", "ready-row-unclaimable", "ready-rows-untiered", "repeating-log-line", "reviewer-auth-failed",
    "row-branch-unshipped", "row-call-count-signal", "row-closed-under-open-half", "row-off-board", "tick-overran", "trunk-red", "verdict-comment-unreviewed", "verdict-not-convinced",
    "verified-close"]);
  for (const cause of START_CAUSES) {
    assert.ok(CAUSES.includes(cause), `${cause} is withheld by a drain but no longer exists`);
  }
});

test("#1941: the retired timer's units are gone from the shipped host set", { skip: SKIP_FIXTURE }, () => {
  const units = shippedUnits();
  assert.ok(units.every((u: string) => !u.startsWith("a11ign-fleet-gated-nightly")),
    `a11ign-fleet-gated-nightly.* must not ship any more -- found ${units.join(", ")}`);
  assert.ok(units.includes("a11ign-work-tick.timer"), "POSITIVE CONTROL: the tick's own units still ship");
});
