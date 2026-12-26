// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git runs on a temporary repository with sandboxGitEnvironment; herdr is an injected seam and gh is never reached
/**
 * #2401 and #2827: a reviewer instance's review checkout, prepared before its pane opens, re-pointed on a push, removed with
 * the instance, and recorded in the removal log.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, existsSync } from "node:fs";
import { deliver } from "../wake/fyi-queue.ts";
import { reviewCheckoutPath } from "../wake/pull-request-spawn-orders.ts";
import { prepareReviewCheckout, removeReviewCheckout, withReviewCheckout } from "../wake/reviewer-tokens-and-checkouts.ts";
import { REMOVAL_LOG_ENV } from "../worktree/worktree-removal.ts";
import { agents, ROSTER, reviewOrder, world, REVIEW_ROOT, headOf, fakeCheckout } from "./reviewer-instance-fixture.ts";
import type { Events } from "./reviewer-instance-fixture.types.ts";

test("#2401 (7a): the checkout is prepared BEFORE the pane opens, the pane opens IN it, and the order names that path", () => {
  const scene = world();
  deliver([reviewOrder(2398)], { agents: agents({}), roster: ROSTER }, scene.deps);
  const path = `${REVIEW_ROOT}/reviewer-2398`;
  const at = (needle: string) => scene.events.findIndex((event) => event.includes(needle));
  assert.ok(at("worktree add") >= 0 && at("worktree add") < at("workspace create"), "tree first, pane second");
  assert.ok(scene.events[at("worktree add")].includes(`${path} ${headOf(2398)}`), "at PR 2398's head, detached");
  assert.ok(scene.events[at("workspace create")].includes(`--cwd ${path}`), "the workspace starts IN the tree");
  assert.ok(at("workspace create") < at("agent prompt"));
  const [typed] = scene.herdr.said("agent prompt reviewer-2398");
  assert.ok(typed.includes(`\`${path}\``), "the order names the path");
  assert.ok(typed.includes(headOf(2398).slice(0, 8)), "and the head it is at");
  assert.match(typed, /cannot write `\.git`/, "and says what it cannot do there, measured");
  assert.equal(scene.co.exists(path), true, "and the path it names exists");
});

test("#2401 (7b): a HEAD-CHANGING PUSH re-points the SAME tree and the same instance -- the order names the new head", () => {
  const scene = world();
  deliver([reviewOrder(2398)], { agents: agents({}), roster: ROSTER }, scene.deps);
  scene.co.push(2398);
  const out = deliver([{ ...reviewOrder(2398), causeKey: "reviewer-2398/draft-awaiting-verdict/pr-2398/eeee5555" }], { agents: agents({ "reviewer-2398": "idle" }), roster: ROSTER }, scene.deps);
  assert.equal(out.sent.length, 1);
  assert.equal(scene.co.trees.get(`${REVIEW_ROOT}/reviewer-2398`), headOf(2398, 2), "the tree is at the NEW head");
  assert.equal(scene.events.filter((event) => event.includes("worktree add")).length, 1, "re-pointed, not re-created");
  assert.equal(scene.herdr.said("workspace create").length, 1, "and no second workspace");
  const typed = scene.herdr.said("agent prompt reviewer-2398").filter((c) => c.includes("Your checkout of #2398"));
  assert.equal(typed.length, 2, "one order per head, and each names its checkout");
  assert.ok(typed[1].includes(headOf(2398, 2).slice(0, 8)), "the second order names the second head");
  assert.ok(!typed[1].includes(headOf(2398, 1).slice(0, 8)));
});

test("#2401 (7c): a checkout that CANNOT be made refuses the order -- no pane, no prompt, no path named", () => {
  const scene = world({ failFetch: true });
  const out = deliver([reviewOrder(2398)], { agents: agents({}), roster: ROSTER }, scene.deps);
  assert.deepEqual(out.sent, []);
  assert.match(out.refused[0], /no review checkout for PR #2398 at \/reviews-root\/reviewer-2398 \(fatal: couldn't find remote ref/);
  assert.equal(scene.herdr.said("workspace create").length, 0);
  assert.equal(scene.herdr.said("agent prompt").length, 0, "an order naming a missing path is a review of nothing");
  const idle = world({ failFetch: true });
  const again = deliver([reviewOrder(2398)], { agents: agents({ "reviewer-2398": "idle" }), roster: ROSTER }, idle.deps);
  assert.deepEqual([again.sent, idle.herdr.said("agent prompt")], [[], []], "an EXISTING instance is not prompted either");
});

test("#2401 (7d): `prepareReviewCheckout` and `removeReviewCheckout` are a pair -- what one makes the other removes, "
  + "including the private ref, and a tree that is already gone is done", () => {
  const co = fakeCheckout();
  const made = prepareReviewCheckout({ pr: 7, session: "reviewer-7", ...co.seams });
  assert.deepEqual(made, { path: `${REVIEW_ROOT}/reviewer-7`, head: headOf(7) });
  assert.equal(co.refs.has(7), true);
  assert.equal(removeReviewCheckout({ pr: 7, session: "reviewer-7", ...co.seams }), null);
  assert.deepEqual([co.trees.size, co.refs.has(7)], [0, false]);
  assert.equal(removeReviewCheckout({ pr: 7, session: "reviewer-7", ...co.seams }), null, "twice is still done");
  const stuck = fakeCheckout({ failRemove: true });
  prepareReviewCheckout({ pr: 7, session: "reviewer-7", ...stuck.seams });
  assert.match(String(removeReviewCheckout({ pr: 7, session: "reviewer-7", ...stuck.seams })), /could not remove \/reviews-root\/reviewer-7 \(fatal: cannot remove: locked\)/);
});

/**
 * The removal log's lines, parsed; `[]` when nothing was ever written.
 * @param file the removal log's path
 */
const removalLines = (file: string): Record<string, unknown>[] =>
  existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];

test("#2827 (done-when 1, 2): `removeReviewCheckout` WRITES THE REMOVAL LOG -- `removing` BEFORE the delete, `removed` after, "
  + "naming the path, the caller and the reason, and nothing when the tree is already gone", () => {
  const events: Events = [];
  const co = fakeCheckout({ events });
  const lines: Record<string, unknown>[] = [];
  const record = (line: Record<string, unknown>) => { events.push(`record ${line.event}`); lines.push(line); };
  prepareReviewCheckout({ pr: 7, session: "reviewer-7", ...co.seams });
  assert.equal(removeReviewCheckout({ pr: 7, session: "reviewer-7", ...co.seams, record }), null);
  assert.deepEqual(lines, ["removing", "removed"].map((event) => ({ event, path: `${REVIEW_ROOT}/reviewer-7`,
    caller: "wake.ts removeReviewCheckout", reason: "the reviewer instance reviewer-7 ended (#2401)" })));
  const at = (needle: string) => events.findIndex((event) => event.includes(needle));
  assert.ok(at("record removing") < at("worktree remove") && at("worktree remove") < at("record removed"),
    `the line is written BEFORE the delete and the outcome after it: ${events.join(" | ")}`);
  lines.length = 0;
  assert.equal(removeReviewCheckout({ pr: 7, session: "reviewer-7", ...co.seams, record }), null);
  assert.deepEqual(lines, [], "a tree that is already gone is not a removal, so it writes no line");
});

test("#2827 (done-when 1): a removal git refuses is recorded `failed` with its reason, and a LOG THAT CANNOT BE WRITTEN "
  + "REFUSES THE REMOVAL -- a delete nobody can see is the defect #2782 ended", () => {
  const stuck = fakeCheckout({ failRemove: true });
  prepareReviewCheckout({ pr: 7, session: "reviewer-7", ...stuck.seams });
  const lines: Record<string, unknown>[] = [];
  removeReviewCheckout({ pr: 7, session: "reviewer-7", ...stuck.seams, record: (line) => { lines.push(line); } });
  assert.deepEqual(lines.map((line) => [line.event, line.detail]), [["removing", undefined], ["failed", "fatal: cannot remove: locked"]]);

  const co = fakeCheckout();
  prepareReviewCheckout({ pr: 7, session: "reviewer-7", ...co.seams });
  const refusal = removeReviewCheckout({ pr: 7, session: "reviewer-7", ...co.seams,
    record: () => { throw new Error("ENOSPC: no space left on device"); } });
  assert.match(String(refusal), /could not remove \/reviews-root\/reviewer-7 \(ENOSPC: no space left on device\)/);
  assert.deepEqual([co.trees.size, co.refs.has(7)], [1, true], "the tree and its ref are both still there");
});

test("#2827 (done-when 2): with NO seam, the default writes the line to the real log file `A11Y_WORKTREE_REMOVAL_LOG` names", () => {
  const log = process.env[REMOVAL_LOG_ENV] as string;
  const before = removalLines(log).length;
  const co = fakeCheckout();
  prepareReviewCheckout({ pr: 8, session: "reviewer-8", ...co.seams });
  assert.equal(removeReviewCheckout({ pr: 8, session: "reviewer-8", ...co.seams }), null);
  const written = removalLines(log).slice(before);
  assert.deepEqual(written.map((line) => [line.event, line.path, line.caller]),
    [["removing", `${REVIEW_ROOT}/reviewer-8`, "wake.ts removeReviewCheckout"], ["removed", `${REVIEW_ROOT}/reviewer-8`, "wake.ts removeReviewCheckout"]]);
});

test("#2401 (7f): the path is named for the INSTANCE, so two pull requests can never share a tree", () => {
  assert.equal(reviewCheckoutPath("reviewer-7", "/r"), "/r/reviewer-7");
  assert.notEqual(reviewCheckoutPath("reviewer-7", "/r"), reviewCheckoutPath("reviewer-8", "/r"));
  assert.match(withReviewCheckout({ prompt: "P", session: "reviewer-7" }, { path: "/r/reviewer-7", head: "a".repeat(40) }, 7).prompt,
    /^P\n\nYour checkout of #7 is `\/r\/reviewer-7`, detached at the pull request's current head `aaaaaaaa`/);
});
