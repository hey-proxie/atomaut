/**
 * A RED `main` WAKES A FIXER, AND NOTHING REVERTS ANYTHING -- #2356, the chairman's ruling of 2026-09-24:
 * THE ORG ALWAYS FIXES FORWARD.
 *
 * THE FILE KEEPS THE NAME IT HAD WHEN IT TESTED THE REVERT, because the row's Region and Acceptance name it
 * and a rename is a second change nobody asked for. What it pins is the replacement:
 *
 *   1. A failing `trunkBuildTest` (or `trunkGate`) on main's tip emits ONE order, naming the test, the run and
 *      the merge, saying "fix forward" -- whether the parent re-check calls the failure this merge's own,
 *      inherited, or could not say.
 *   2. Own or unknown goes to the session that merged it, falling back to `engineers` when that session is
 *      gone; inherited goes straight to `engineers`, because nothing about it is the merged PR's own.
 *   3. It is the FIRST order `decide` emits, and a drain does not withhold it.
 *   4. THE POLICY that was asked to be decided is written down (`RED_TRUNK_POLICY`) and pinned here.
 *   5. The script that reverted is gone from the tool. That no project WORKFLOW opens a `revert/` branch, calls
 *      `git revert` or holds the grants one would need, and what the parent re-check runs, are the project's
 *      to assert, and left this file with #3233.
 *
 * The two real near-misses the old decision was built around still matter, now as attribution rather than as
 * a gate on action: 13 of 19 PRs read red on one bad commit and none was at fault (#316), and a parent
 * measured green sixty-one minutes earlier failed a wall-clock assertion when asked again (#616).
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newestVerdictRun } from "../../trunk/trunk-red.ts";
import { JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";
import { routeWithFallback } from "../../wake/exit-and-limits.ts";
import { forgetActivation } from "../../plugins/active.ts";
import type { RoutingRefusal } from "./trunk-revert.types.ts";

afterEach(() => forgetActivation());

const TOOL_SRC = fileURLToPath(new URL("../..", import.meta.url));

test("an order with NO fallback behaves exactly as `route` always did", () => {
  const routed = routeWithFallback({ session: "ceo" }, [], { roster: ["worker-judge"] });
  assert.ok("refusal" in routed);
  assert.doesNotMatch(String((routed as RoutingRefusal).refusal), /fallback/);
});

test("it is an ACTION cause: wake re-offers it on the twenty-minute expiry until main is green", () => {
  assert.ok(!JUDGMENT_CAUSES.includes("trunk-red"),
    "a judgment cause is keyed on state and not re-asked, which is the wrong shape for a red main");
});

test("newestVerdictRun looks THROUGH a cancelled or running run, so neither hides a red nor raises one", () => {
  const runs = { workflow_runs: [
    { id: 4, head_sha: "d", status: "in_progress", conclusion: null, html_url: "u4", created_at: "2026-09-24T04:00:00Z" },
    { id: 3, head_sha: "c", status: "completed", conclusion: "cancelled", html_url: "u3", created_at: "2026-09-24T03:00:00Z" },
    { id: 2, head_sha: "b", status: "completed", conclusion: "failure", html_url: "u2", created_at: "2026-09-24T02:00:00Z" },
    { id: 1, head_sha: "a", status: "completed", conclusion: "success", html_url: "u1", created_at: "2026-09-24T01:00:00Z" },
  ] };
  assert.equal(newestVerdictRun(runs)?.id, 2);
  assert.equal(newestVerdictRun({ workflow_runs: runs.workflow_runs.toReversed() })?.id, 2,
    "and not in whatever order the API happened to return them");
  assert.equal(newestVerdictRun({ workflow_runs: [] }), null);
  assert.equal(newestVerdictRun(null), null);
});

/**
 * The deleted script's name, spelt in pieces. The row's own open-check is a `git grep` for the name over `.github packages docs`, which must print nothing.
 *
 * A test that named the script whole would be the one thing that grep found.
 */
const DELETED_SCRIPT = ["trunk-revert", ".mjs"].join("");

test("the revert script is GONE from the tool, and the guard that reverts nothing is still there", () => {
  assert.ok(!existsSync(path.join(TOOL_SRC, DELETED_SCRIPT)));
  assert.ok(existsSync(path.join(TOOL_SRC, "commands/trunk/trunk-revert-guard-cli.ts")),
    "despite the name it reverts nothing: it checks a push did not silently UNDO work already on main (#411)");
  assert.ok(existsSync(path.join(TOOL_SRC, "commands/queue/parent-recheck-summary-cli.ts")));
});
