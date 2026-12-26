// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, git and the clock are all injected; nothing is spawned
/** HEY-443: every order a reviewer is sent carries the command that posts, with nothing left to fill in, and the verdict file's form. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadReviewerGate } from "../../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { reviewerDoorPath } from "../../../src/reviewer/reviewer-door-path.ts";
import { REPO } from "../../../src/project/project-identity.ts";
import { answeredReviewDiff } from "../review-diff.test.support.ts";
import type { ReviewBrief } from "../../../src/plugins/contracts/reviewer.types.ts";
import { PR_URL, H1, review, claiming, ghFor, herdr, atomicReviewerPort, refusalOf, BLOCK_STATUS, FIRST_CLAIM, REPLY } from "./port-fixture.ts";

const CHECKOUT = "/work/review checkout";

/** A port whose reviewer of pull request 7 at {@link H1} is started in {@link CHECKOUT}, and the orders it is sent: the pull request has `reviews`, and `isOutside` says its author is outside the org. */
function port({ reviews = [] as unknown[], isOutside = false } = {}) {
  const herd = herdr(new Map());
  const statuses = reviews.length === 0 ? [] : [FIRST_CLAIM(), BLOCK_STATUS()];
  const fake = ghFor({ head: H1, base: "main", reviews, outside: isOutside, statuses });
  const made = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(fake),
    spawn: async (order) => ({ label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }),
    checkout: async () => ({ path: CHECKOUT, head: H1 }), checkoutOf: () => CHECKOUT, reviewDiff: answeredReviewDiff().reviewDiff });
  const orders = (): string[] => herd.calls.filter((arguments_) => arguments_.includes("prompt")).map((arguments_) => arguments_.at(-1)!);
  return { port: made, orders };
}

function assertPostingWords(order: string): void {
  const command = (word: string): string => `GH_REPO=${REPO} A11Y_REVIEWER_SESSION=reviewer-7 ${reviewerDoorPath()} 7 ${word} '${CHECKOUT}/review-verdict.md'`;
  const lines = new Set(order.split("\n"));
  for (const word of ["convinced", "not-convinced", "needs-decision"]) assert.ok(lines.has(command(word)), `the ${word} command, in:\n${order}`);
  assert.ok(order.includes(`Write it as Markdown, not JSON, to ${CHECKOUT}/review-verdict.md. Its first line is the verdict line`), order);
  for (const said of ["convinced", "not convinced", "needs a decision"]) assert.ok(lines.has(`**Review of #7 at \`${H1.slice(0, 8)}\`, by reviewer-7: ${said}.**`), order);
}

const blockedBy = (state: string, body?: string) => ({ ...review({ login: "a11ign-reviewer", state, commit: H1, ms: Date.now() - 30 * 60_000 }), ...(body === undefined ? {} : { body }) });
const REREVIEW: ReviewBrief = { doneWhen: null, rereview: { replies: [REPLY] } };
const KINDS: readonly [string, unknown[], ReviewBrief | undefined][] = [
  ["a first review", [], undefined],
  ["a re-review of a block", [blockedBy("CHANGES_REQUESTED")], REREVIEW],
  ["a re-review of a `needs a decision`", [blockedBy("COMMENTED", `**Review of #7 at \`${H1.slice(0, 8)}\`, by reviewer-7: needs a decision.**`)], REREVIEW],
];

for (const [kind, reviews, brief] of KINDS) {
  test(`the order for ${kind} carries the commands that post and the file's form`, async () => {
    await loadReviewerGate();
    const run = port({ reviews });
    assert.deepEqual(await run.port.start({ pr: PR_URL, head: H1 }, brief), { label: "reviewer-7" });
    assertPostingWords(run.orders().at(-1)!);
  });
}

test("a reprompt carries the commands that post and the file's form", async () => {
  await loadReviewerGate();
  const run = port();
  await run.port.start({ pr: PR_URL, head: H1 });
  assert.deepEqual(await run.port.reprompt({ pr: PR_URL, head: H1 }), { prompted: true });
  assert.equal(run.orders().length, 2);
  assertPostingWords(run.orders()[1]);
});

test("a reviewer of an outside pull request is sent no command: the gate posts for it", async () => {
  await loadReviewerGate();
  const run = port({ isOutside: true });
  assert.match(refusalOf(await run.port.reprompt({ pr: PR_URL, head: H1 })), /outside the org, and the gate posts for its reviewer/);
  assert.deepEqual(run.orders(), []);
});
