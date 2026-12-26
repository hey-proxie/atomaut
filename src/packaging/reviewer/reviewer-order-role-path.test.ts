// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the pull requests are in memory and the order is built by `perPullRequestOrders`; nothing here spawns `gh` or reaches a tracker.
/**
 * A keyed repository's reviewer works in its own checkout, which has no `.agent-org/`, so a relative role path cannot be opened there.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { perPullRequestOrders } from "../../work-gate/pr-orders.ts";
import type { PromptedOrder } from "./reviewer-order-role-path.types.ts";

const NOW = Date.parse("2026-10-12T10:20:00Z");
const HEAD = "1142face1142face1142face1142face1142face";
const GREEN = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-10-12T10:00:00Z" }];
const RELATIVE = ".agent-org/roles/reviewer.md";
const ABSOLUTE = join(HOME_CHECKOUT, RELATIVE);

/**
 * The author is a declared identity, so the order is the inside one these tests were written against.
 */
const DECLARED = { exact: ["worker-1"], pattern: [] };
/**
 * A green, ready pull request with no verdict at its head, the state that earns the reviewer's order.
 *
 * @param number the pull request's number
 * @param repositoryKey the keyed repository's name, or undefined for the project's own
 */
const awaiting = (number: number, repositoryKey?: string) => ({
  number, headRefOid: HEAD, isDraft: false, isCrossRepository: false, statusCheckRollup: GREEN, updatedAt: "2026-10-12T09:50:00Z", mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN", headRefName: `agent/some-slug-${number}`, comments: [], closingIssuesReferences: [],
  author: { login: "worker-1" }, reviewDecision: null, labels: [], reviews: [], ...(repositoryKey === undefined ? {} : { repoKey: repositoryKey, repo: `a11ign/${repositoryKey}` }),
});

/**
 * The one reviewer order a pull request earns, with its prompt.
 *
 * @param pr the pull request the order is for
 */
function reviewerPromptFor(pr: ReturnType<typeof awaiting>): string {
  const asked = perPullRequestOrders([pr] as never, null, { baseTip: null, now: { nowMs: NOW, identities: DECLARED } }).filter((o) => o.cause === "draft-awaiting-verdict");
  assert.equal(asked.length, 1, "the pull request earns one reviewer order");
  return (asked[0] as PromptedOrder).prompt;
}

test("a keyed repository's review order names the role file by an absolute path under the project root", () => {
  const prompt = reviewerPromptFor(awaiting(1139, "agent-org"));
  assert.ok(prompt.includes(`Review it per ${ABSOLUTE} `), `the order names ${ABSOLUTE}: ${prompt}`);
  assert.ok(isAbsolute(ABSOLUTE), "the named path is absolute");
  assert.ok(existsSync(ABSOLUTE), `the named path exists under the project root ${HOME_CHECKOUT}`);
  assert.doesNotMatch(prompt, /Review it per \.agent-org\//, "no bare relative path is left in the order");
});

test("control: the project's own pull request keeps the relative path it always had", () => {
  const prompt = reviewerPromptFor(awaiting(1140));
  assert.ok(prompt.includes(`Review it per ${RELATIVE} `), `the project's order names ${RELATIVE}: ${prompt}`);
});
