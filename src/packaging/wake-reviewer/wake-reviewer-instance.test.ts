/**
 * `packages/agent-org/src/wake.ts`, #2401: ONE CODEX REVIEWER PER PULL REQUEST, addressed by herdr name.
 *
 * Its own file, and not a block in `wake.test.ts`, for #2280's reason: that file reaches `gh`, so the token-less
 * acceptance job refused it and verified nothing. Every fact read here -- herdr, GitHub, git -- is an injected seam
 * or a stub on PATH.
 *
 * WHAT IS PINNED, in the row's own order: the instance for PR n is the workspace `reviewer-<n>` started with
 * `A11Y_REVIEWER_SESSION=reviewer-<n>` and the reviewer's own account, IN a checkout of PR n's head that exists before
 * the order is typed; the SAME instance answers the next head, re-pointed; there is NO count limit (12 live and one
 * more is placed); `reviewer-<n>` receives PR n's orders and nobody else's; the checkout goes when the instance does;
 * and the engineer path -- `spawnableRole`, `SPAWN_CAUSES`, `registerSpawn`, the `spare-cycles` ledger -- reads
 * exactly as it did.
 *
 * The real git checkout and the real wake entry are in `wake-reviewer-instance.e2e.test.ts`; this file starts no program.
 * No test here may write the host's real removal record: `removeReviewCheckoutAsync` writes it.
 * A pane that herdr restores after a restart keeps none of the `--env` given to `workspace create`, so a new site that opens or starts a reviewer pane must carry `reviewerEnvironment` and be pinned in (2a).
 * This file has no path that resumes a process, so a pane with no `A11Y_REVIEWER_SESSION` is one this file did not start.
 * `work-tick` must call the teardown on a quiet gate, where a merge produces no order and `wake` never runs, and `wake` must register what it starts: neither is reachable by a test that injects the seam.
 * A reviewer order's own `fallback` is never consulted, since it would name another instance.
 */
import { agents, reviewOrder } from "../../wake-reviewer-instance/reviewer-instance-fixture.ts";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { parityOwner } from "../../review/review-attribution.ts";
import { REVIEWER_GH_CONFIG_DIR } from "../../review/review-trust.ts";
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import { reviewCheckoutPath, reviewerEnvironment } from "../../ticket-mode/reviewer-gate/reviewer-environment.ts";
import { isReviewerOrder, REVIEWER_CAUSES, spawnableReviewer } from "../../ticket-mode/reviewer-gate/reviewer-invocation/may-start.ts";
import type { RefusalReading } from "./wake-reviewer-instance.types.ts";

test("#2401 (1b): the reviewer's own account is `/home/agent/reviewer/gh`, never the workers' -- and an "
  + "override wins key by key", () => {
  assert.equal(REVIEWER_GH_CONFIG_DIR, "/home/agent/reviewer/gh");
  assert.notEqual(REVIEWER_GH_CONFIG_DIR, "/home/agent/workers/gh");
  assert.deepEqual(reviewerEnvironment("reviewer-7", {}, "/r/reviewer-7"), { GH_CONFIG_DIR: "/home/agent/reviewer/gh", ATOMAUT_GH_ROLE: "reviewer",
    A11Y_REVIEWER_SESSION: "reviewer-7", npm_config_cache: "/r/reviewer-7/node_modules/.cache/npm",
    A11Y_APP_TOKEN_DIR: "/r/reviewer-7/node_modules/.cache/app-tokens" });
  assert.equal(reviewerEnvironment("reviewer-7").npm_config_cache, `${reviewCheckoutPath("reviewer-7")}/node_modules/.cache/npm`,
    "the default tree is the instance's own checkout");
  assert.equal(reviewerEnvironment("reviewer-7", { GH_CONFIG_DIR: "/x" }).GH_CONFIG_DIR, "/x");
});

test("#2401 (1c): the owner of PR n is `reviewer-<n>` for every n, and no two pull requests share one", () => {
  const spread = [1, 2, 3, 4, 9, 10, 2398, 2410];
  assert.deepEqual(spread.map(parityOwner), spread.map((n) => `reviewer-${n}`));
  assert.equal(new Set(spread.map(parityOwner)).size, spread.length, "a name is never reused for another pull request");
});

test("#2401: the retired standing pair are NOT instances -- they are not started into", () => {
  const standing = agents({ reviewer: "idle", "reviewer-2": "idle", "reviewer-101": "working", "reviewer-102": "working" });
  assert.ok("session" in spawnableReviewer(reviewOrder(105), standing));
  assert.equal(isReviewerOrder({ session: "reviewer-2", cause: "draft-awaiting-verdict" }), false,
    "`reviewer-2` is the retired pane, so no instance is ever started under its name");
  assert.equal(isReviewerOrder({ session: "reviewer", cause: "draft-awaiting-verdict" }), false);
});

test("#2401: only the two reviewer causes start an instance -- a `pr-checks-failing` order to `reviewer-<n>` does not", () => {
  assert.deepEqual([...REVIEWER_CAUSES], ["draft-awaiting-verdict", "verdict-comment-unreviewed"]);
  assert.equal(isReviewerOrder({ session: "reviewer-9", cause: "pr-checks-failing" }), false);
  assert.equal(isReviewerOrder({ session: "worker-4", cause: "draft-awaiting-verdict" }), false);
  const { refusal } = spawnableReviewer(reviewOrder(9, "pr-checks-failing"), []) as RefusalReading;
  assert.match(refusal, /"reviewer-9" is not a reviewer instance for a reviewer cause/);
});

test("#2465 a label started earlier that herdr does not list is refused a second start, and is startable once the record is cleared", () => {
  const { refusal } = spawnableReviewer(reviewOrder(2453), [], { "reviewer-2453": { spawnedAt: 1_790_298_923_494 } }) as RefusalReading;
  assert.match(refusal, /"reviewer-2453" was started at 2026-\S+Z and herdr does not list it now/);
  assert.deepEqual(spawnableReviewer(reviewOrder(2453), [], {}), { session: "reviewer-2453" }, "CONTROL: with no record a fresh one may start");
});

test("#2534 a label in use is refused, and one whose workspace holds NO agent is refused by that name", () => {
  const { refusal: busy } = spawnableReviewer(reviewOrder(2453), agents({ "reviewer-2453": "working" })) as RefusalReading;
  assert.match(busy, /a workspace labelled "reviewer-2453" already exists$/);
  const { refusal: agentless } = spawnableReviewer(reviewOrder(2453), agents({ "reviewer-2453": "unknown" })) as RefusalReading;
  assert.match(agentless, /already exists and holds NO agent \(unknown\)/);
});


/**
 * One `## ` section of a file: from its heading to the next `## `, so a phrase elsewhere in the file cannot satisfy a pin on it.
 * @param text the whole file
 * @param heading the heading that opens the section
 */
function section(text: string, heading: RegExp): string {
  const start = text.search(heading);
  assert.notEqual(start, -1, `no section matching ${heading}`);
  const rest = text.slice(start + 1);
  const end = rest.search(/\n## /);
  return end === -1 ? rest : rest.slice(0, end);
}

/** #1604: this subtest reads a11ign's own `reviewer.md` brief (docs/project-tree-dependency.md, row 1604). The fixture project's copy is a stub, so it skips there and runs wherever the tracked `packages/` tree is present. */
const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "the fixture's reviewer.md is a stub: this asserts a11ign's own reviewer brief text, which only the a11ign checkout carries";

test("#2498 (3): `reviewer.md` pins the rule for a verdict whose Acceptance did not execute -- environmental is never "
  + "`not runnable`, a `convinced` names the CI run it relies on, and an environment that still fails posts NO review (#3049)", { skip: SKIP_FIXTURE }, () => {
  const document = readFileSync(join(HOME_CHECKOUT, ".agent-org/roles/reviewer.md"), "utf8");
  const rule = section(document, /^## A verdict whose Acceptance did not execute/m).replaceAll(/\s+/g, " ");
  assert.match(rule, /never says the Acceptance is "not runnable" for an ENVIRONMENTAL reason/);
  assert.match(rule, /A `convinced` verdict whose Acceptance did not execute for you may rely on a named CI run\*\* \(run id or job URL\) in the verdict line/);
  assert.match(rule, /If it still does not execute, post NO review/);
  assert.doesNotMatch(rule, /not convinced \(environment\) —/);
});
