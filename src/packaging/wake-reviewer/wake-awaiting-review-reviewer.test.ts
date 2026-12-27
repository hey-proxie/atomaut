import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewStateOf, REVIEW_STATE } from "../../work-gate/pr-state.ts";
import { deliver } from "../../wake/fyi-queue.ts";
import { startedPanes } from "../started-programs/started-pane.ts";
import type { PullRequest, ReviewerPopulationEntry } from "./wake-awaiting-review-reviewer.types.ts";

const GREEN = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-10-04T23:00:00Z" }];
const HEAD = "41d131af00000000";
const KEYS = { primary: {}, "agent-org": { repoKey: "agent-org", repo: "a11ign/agent-org" }, "screenreader-worker": { repoKey: "screenreader-worker", repo: "a11ign/screenreader-worker" } };

const prOf = (number: number, over: PullRequest = {}): PullRequest => ({
  number, headRefOid: HEAD, isDraft: false, statusCheckRollup: GREEN, updatedAt: "2026-10-04T23:59:00Z", mergeable: "MERGEABLE", mergeStateStatus: "CLEAN",
  headRefName: `agent/some-slug-${number}`, labels: [], closingIssuesReferences: [], comments: [], reviews: [], author: { login: "worker-1" },
  reviewDecision: "REVIEW_REQUIRED", ...over,
});

/**
 * The cross product of what varies, kept when the gate's own reader says AWAITING_REVIEW.
 * The set is derived, not named: a pull request is in it because `reviewStateOf` reads it as AWAITING_REVIEW.
 */
function population(): ReviewerPopulationEntry[] {
  const seats = { primary: (n: number) => `reviewer-${n}`, "agent-org": (n: number) => `reviewer-agent-org-${n}`, "screenreader-worker": (n: number) => `reviewer-screenreader-worker-${n}` };
  const out = Object.entries(KEYS).flatMap(([key, keyed], index) => [false, true].map((isDraft) => {
    const number = 100 * (index + 1) + (isDraft ? 1 : 2);
    return { name: `${key} ${isDraft ? "draft" : "ready"} #${number}`, pr: prOf(number, { ...keyed, isDraft }), seat: seats[key as keyof typeof seats](number) };
  }));
  return out.filter(({ pr }) => reviewStateOf(pr).code === REVIEW_STATE.AWAITING_REVIEW);
}

test("population: the derived set holds the draft, the non-draft and a keyed-repository case -- the control every emptiness below is read against", () => {
  const found = population();
  assert.ok(found.some(({ pr }) => pr.isDraft === true), "a draft");
  assert.ok(found.some(({ pr }) => pr.isDraft === false && pr.repoKey === undefined), "a ready pull request of the primary");
  assert.ok(found.some(({ pr }) => pr.isDraft === false && pr.repoKey === "agent-org"), "a ready pull request of a keyed repository");
  assert.equal(found.length, 6, "every combination reads as AWAITING_REVIEW, so none was dropped by the filter");
});

const agents = (spec: Record<string, string>) => Object.entries(spec).map(([label, status]) => ({ label, status }));
const checkout = { git: (_c: string, a: string[]) => (a.join(" ").includes("rev-parse") ? `${"d".repeat(40)}\n` : ""), link: () => null, exists: () => true, root: "/reviews-root", repoRoot: "/primary" };

test("the start is a reviewer start: delivered at load 98 on 16 cores (#3560's pause gates a NEW ENGINEER only) while the seat the old order went to is busy", () => {
  const { pr, seat } = population().find(({ pr }) => pr.isDraft === false && pr.repoKey === undefined)!;
  const order = { session: seat, cause: "draft-awaiting-verdict", subject: `pr-${pr.number}`, prompt: "Your verdict is awaited.", trust: "inside",
    causeKey: `${seat}/draft-awaiting-verdict/pr-${pr.number}/${HEAD.slice(0, 8)}` };
  const pane = startedPanes();
  const calls: string[] = [];
  const run = (arguments_: string[]) => {
    calls.push(arguments_.join(" "));
    const answered = pane(arguments_);
    if (answered !== null) return answered;
    return arguments_.includes("workspace") && arguments_.includes("create")
      ? JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } }) : "{}";
  };
  const got = deliver([order] as never, { agents: agents({ "product-manager": "working" }), roster: [] }, { run, checkout, hostLoad: () => ({ load: 98, cores: 16 }) } as never);
  assert.deepEqual(got.refused, []);
  assert.equal(got.sent.length, 1);
  assert.match(got.sent[0], new RegExp(`^${seat} <- ${seat}/draft-awaiting-verdict/pr-${pr.number}/`));
  assert.equal(calls.filter((c) => c.includes("agent start")).length, 1, "one process, started for the reviewer");
});
