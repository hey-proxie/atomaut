// @ts-check
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { blankComments } from "../lib/blank-comments.ts";

const ATOMAUT_SRC = fileURLToPath(new URL("../", import.meta.url));
/** The decider, which defines red and so cannot be asked to import itself -- excluded in CODE, with the reason beside it. */
const SELF = "pulls/red-pr.ts";
/**
 * Modules that read the rollup and decide something that is NOT "how many PRs are red, or for how long", each with the reason. SHRINK-ONLY:
 * the ceiling is today's length, a stale entry fails below, and a module that starts counting red PRs belongs on `isBrokenRed`, not here.
 */
const EXEMPT: Record<string, string> = {
  "pulls/merge-queue.ts": "decides whether ONE queued PR may merge from its required checks; counts and ages nothing",
  "ticket-mode/hook/ci-wait.ts": "names `statusCheckRollup` among the `gh pr view --json` fields that make a command a read of CI, so the Bash hook can refuse a pause before it (HEY-46); it judges a command's text, reads no rollup and counts no red PR",
  "queue/queue-stalled.ts": "reads the gate verdict of an ARMED PR to tell a stalled queue from a slow one",
  "work-gate/pr-state.ts": "the gate's own settled-green / still-running reading of a rollup (`checksSettledGreen`, `blockingChecks`): it asks whether checks have SETTLED, and counts and ages no red PR (a11ign#5152: it was one file with `redPrFacts`, which imports the decider)",
  "work-gate/reads/read-memo-and-exit.ts": "names `statusCheckRollup` in the `gh pr list --json` field list and marks `checksPending` from it; reads no verdict (a11ign#5152)",
  "work-gate/causes/pr-reviews.ts": "narrows a rollup to the newest run per name to tell a PR that is still RUNNING from one that is settled, for the review-blocked order; counts no red (a11ign#5152)",
  "work-gate/causes/org-health-github-incident.ts": "reads a FAILED job's own conclusion to tell a runner that never started from a red check; it names one job's failure, not how many PRs are red (a11ign#5152)",
  "work-gate/pr-orders.ts": "the order assembly that calls the red-only logic: who is asked, not how many are red (`HOLD_RED_JOBS` is pinned equal to red-pr.ts's in org-retro.test.ts)",
  "work-gate/pr-orders/pr-gate-readings.ts": "the order logic (`redOnlyFromAHold` asks `isHeldRed`, #2993; the rest is who is asked, not how many are red), `HOLD_RED_JOBS` pinned equal to red-pr.ts's in org-retro.test.ts",
  "ticket-mode/reviewer-gate/verdict-orders.ts": "the settled-green and blocking-checks readings the reviewer's gate takes, moved out of `work-gate/pr-state.ts` and `work-gate/pr-orders.ts` (HEY-91): they ask whether checks have SETTLED and word a reviewer's order, and count and age no red PR",
  "org-health/board-truth-and-access-readings.types.ts": "its `CirclePr` type names the rollup field so the circle reader can carry it; it reads no verdict and counts no red PR",
  "org-retro/retro-window-and-journal-patterns.ts": "`checksPendingOf` asks whether a PR's checks are still RUNNING from its newest run per name; it counts no red PR",
  "plugins/contracts/code-host-rows.ts": "its `QueuePull` type names the rollup field so the merge queue's dispatcher (`plugins/github/merge-flow/merge-queue.ts`, exempt above) can read it off the code host's open pull requests; it reads no verdict and counts no red PR (A11-160)",
  "plugins/fakes/code-host-rows-world.ts": "the fake world's pull request carries the rollup a test seeded (`rollup`, typed as `QueuePull[\"statusCheckRollup\"]`) for the merge queue's dispatcher; it reads no verdict and counts no red PR (A11-160)",
  "plugins/fakes/code-host-messaging.ts": "the fake code host hands the messaging reads of the open pull requests the rollup a test seeded (`statusCheckRollup: pull.rollup`); it reads no verdict and counts no red PR (A11-160, step 8)",
  "plugins/fakes/code-host-merge.ts": "the fake code host hands the dispatcher the rollup a test seeded on a pull request (`QueuePull.statusCheckRollup`); it reads no verdict and counts no red PR (A11-160)",
  "work-gate/tick/tick-decisions-and-flags.ts": "hands the newest run per name to the shadow guards' job selectors (`guardSweepJobOf`, `ownedPathsJobOf`, `acceptanceJobOf`); it decides no red count",
};
const EXEMPT_CEILING = 17;

/** What makes a module a reader of red: the rollup itself, a red conclusion spelt out, or the decider's own vocabulary. */
const READS_RED = /\bstatusCheckRollup\b|["'](?:FAILURE|TIMED_OUT|STARTUP_FAILURE)["']|\b(?:redChecks|brokenChecks|isBrokenRed)\b/;
/** `brokenChecks` IS the decider (`isBrokenRed` is its `.length > 0`), so importing either is asking `red-pr.ts` rather than re-deciding. */
const IMPORTS_DECIDER = /import\s*\{[^}]*\b(?:isBrokenRed|brokenChecks)\b[^}]*\}\s*from\s*["'][^"']*red-pr\.ts["']/;

/**
 * `null` when the module is not a reader of red or is on the decider; otherwise WHY it is an offender.
 * @param file the module's path in the tree
 * @param source the module's text
 */
function redOffence(file: string, source: string): string | null {
  const code = blankComments(source);
  if (!READS_RED.test(code) || IMPORTS_DECIDER.test(code) || Object.keys(EXEMPT).some((exempt) => isPartOf(file, exempt))) return null;
  return `${file} reads red state and neither imports isBrokenRed from red-pr.ts nor is exempt with a reason`;
}

/**
 * Whether a file is the named module, or one of the files in the folder that module is split into: an exemption is of the module, however many files it is in.
 * @param file the file's path in the tree
 * @param module the module's path, as `EXEMPT` names it
 */
function isPartOf(file: string, module: string): boolean {
  return file === module || file.startsWith(`${module.replace(/\.ts$/, "")}/`);
}

/** What the tests share: a fixture of `packaging/` and a `*.test.support.ts` are test code, as the `*.test.ts` files they were moved out of are. */
const TEST_FIXTURE = /^packaging\/.*-fixture\.ts$|\.test\.support\.ts$/;

/**
 * Every atomaut module outside the tests and their fixtures, with its source. A module split into a directory of its own is in the population through any of its files.
 */
function agentOrgModules(): { file: string; source: string }[] {
  const listed = readdirSync(ATOMAUT_SRC, { recursive: true, encoding: "utf8" }).filter((f) => /\.(mjs|ts)$/.test(f) && !f.includes("node_modules"));
  return listed.filter((f) => !/\.test\.(mjs|ts)$/.test(f) && !TEST_FIXTURE.test(f) && f !== SELF).map((file) => ({ file, source: readFileSync(join(ATOMAUT_SRC, file), "utf8") }));
}

test("#2956 ONE DECIDER: every atomaut module that reads red PR state imports `isBrokenRed` or is exempt WITH A REASON; the exemptions only shrink", () => {
  const modules = agentOrgModules();
  const readers = modules.filter((m) => READS_RED.test(blankComments(m.source))).map((m) => m.file);
  for (const control of ["org-retro.ts", "org-health.ts"]) {
    const stem = control.replace(/\.ts$/, "");
    assert.ok(readers.some((file) => file === control || file.startsWith(`${stem}/`)), `POSITIVE CONTROL: ${control} must be in the scanned population (${readers.join(", ")})`);
  }
  assert.deepEqual(modules.flatMap((m) => redOffence(m.file, m.source) ?? []), []);
  assert.deepEqual(Object.keys(EXEMPT).filter((exempt) => !readers.some((file) => isPartOf(file, exempt))), [], "a stale exemption: that module no longer reads red state, so remove the entry");
  assert.ok(Object.values(EXEMPT).every((why) => why.length > 20), "every exemption names its reason");
  assert.ok(Object.keys(EXEMPT).length <= EXEMPT_CEILING, `the exemption list may shrink, never grow: ${EXEMPT_CEILING}`);
});

test("#2956 ONE DECIDER, both directions: a fixture module with its own FAILURE set is an offender, and the same module importing the decider is not", () => {
  const own = `const RED = new Set(["FAILURE", "TIMED_OUT"]);\nexport const count = (prs) => prs.filter((p) => p.statusCheckRollup.some((c) => RED.has(c.conclusion))).length;\n`;
  assert.match(redOffence("fixture-own-set.mjs", own) ?? "", /fixture-own-set\.mjs reads red state/);
  const comment = `// statusCheckRollup is read by org-health, "FAILURE" is its conclusion\nexport const x = 1;\n`;
  assert.equal(redOffence("fixture-comment-only.mjs", comment), null, "a comment that NAMES the rollup does not enlist the file");
  const decided = `import { isBrokenRed } from "./red-pr.ts";\nexport const count = (prs) => prs.filter(isBrokenRed).length; // statusCheckRollup\n`;
  assert.equal(redOffence("fixture-decided.mjs", decided), null, "the remedy, applied, stops the complaint");
  const afterAGlob = `// see agent/*\n${own}/* the closer */\n`;
  assert.match(redOffence("fixture-glob.mjs", afterAGlob) ?? "", /reads red state/, "a block opener inside a line comment hides no code (HEY-81)");
});

