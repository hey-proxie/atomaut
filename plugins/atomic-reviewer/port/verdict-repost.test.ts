// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, git and the clock are all injected; nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { REPO } from "../../../src/project/project-identity.ts";
import { loadReviewerGate } from "../../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { PR_URL, verdictFileIn, H1, H2, verdictLine, verdictPort, verdictTree } from "./port-fixture.ts";
import type { DoorRecord } from "./verdict-repost.types.ts";

test("a verdict file is posted again through the door: the token is minted first, and the door is given the word the file opens with", async () => {
  await loadReviewerGate();
  const { tree, file } = verdictTree("reviewer-repost-", `${verdictLine(H1, "not convinced")}\n\nfindings\n`);
  const doorCalls: DoorRecord[] = [];
  const made = verdictPort(tree, { door: async (path, arguments_, environment) => { doorCalls.push({ file: path, args: arguments_, env: environment }); } });
  assert.deepEqual(await made.port.repostVerdict({ pr: PR_URL, head: H1 }, file), { posted: true });
  assert.deepEqual(made.order, [`mint ${tree}`, "door"], "the token is minted before the door posts");
  assert.deepEqual(doorCalls.map((call) => call.args), [["7", "not-convinced", file]]);
  assert.equal(doorCalls[0].env.A11Y_REVIEWER_SESSION, "reviewer-7", "the door posts with the reviewer's own identity");
  assert.equal(doorCalls[0].env.A11Y_APP_TOKEN_DIR, join(tree, "node_modules", ".cache", "app-tokens"), "from the token directory the reviewer reads");
});

test("a repost names the pull request's repository to the door for a seat that is not cloned-only, so a declaration it cannot read does not leave the repository unknown (A11-485)", async () => {
  await loadReviewerGate();
  const { tree, file } = verdictTree("reviewer-repost-repo-", `${verdictLine(H1, "convinced")}\n\nbody\n`);
  const doorCalls: Record<string, string>[] = [];
  const made = verdictPort(tree, { door: async (_path, _arguments, environment) => { doorCalls.push(environment); } });
  assert.deepEqual(await made.port.repostVerdict({ pr: PR_URL, head: H1 }, file), { posted: true });
  assert.equal(doorCalls[0].GH_REPO, REPO, "the door posts to the repository the pull request's URL names");
});

test("a token that will not mint stops the repost before the door runs, and its reason is the refusal, which a later attempt may cure", async () => {
  await loadReviewerGate();
  const { tree, file } = verdictTree("reviewer-mint-", `${verdictLine(H1, "convinced")}\n\nbody\n`);
  const doorCalls: string[][] = [];
  const made = verdictPort(tree, { mint: async () => "the reviewer's app token could not be minted: no key", door: async (_path, arguments_) => { doorCalls.push(arguments_); } });
  assert.deepEqual(await made.port.repostVerdict({ pr: PR_URL, head: H1 }, file), { refusal: "the reviewer's app token could not be minted: no key", final: false });
  assert.deepEqual(doorCalls, [], "the door is not run without a token");
});

test("a door refusal is said with the door's own last line: a refusal a repost would repeat is final, and one for the token is not", async () => {
  await loadReviewerGate();
  const { tree, file } = verdictTree("reviewer-refused-", `${verdictLine(H1, "convinced")}\n\nbody\n`);
  for (const [status, reason, final] of [
    [5, "The head moved since you reviewed it: your verdict names a1a1a1a1.", true],
    [3, "#7 already has a review at an equal patch: APPROVED", true],
    [6, "the reviewer App token could not be minted: no key", false],
  ] as const) {
    const made = verdictPort(tree, { door: async () => { throw Object.assign(new Error("door"), { status, stderr: `pr-review-verdict: NOT POSTED. ${reason}\n` }); } });
    assert.deepEqual(await made.port.repostVerdict({ pr: PR_URL, head: H1 }, file), { refusal: reason, final }, `door exit ${status}`);
  }
});

test("a verdict file that names another head, or no verdict, is not posted", async () => {
  await loadReviewerGate();
  const { tree, file } = verdictTree("reviewer-wrong-", `${verdictLine(H2, "convinced")}\n\nbody\n`);
  const made = verdictPort(tree);
  assert.deepEqual(await made.port.repostVerdict({ pr: PR_URL, head: H1 }, file), { refusal: `the verdict file ${file} does not open with a verdict for ${H1.slice(0, 8)}`, final: true });
  assert.deepEqual(made.order, [], "nothing is minted or posted");
});

test("HEY-82: a `needs a decision` verdict file is found and posted again with the door's word `needs-decision`", async () => {
  await loadReviewerGate();
  const { tree, file } = verdictTree("reviewer-asks-", `${verdictLine(H1, "needs a decision")}\n\nReading 1 and Reading 2\n`);
  assert.equal(verdictFileIn(tree, 7, H1), file);
  const doorCalls: string[][] = [];
  const made = verdictPort(tree, { door: async (_path, arguments_) => { doorCalls.push(arguments_); } });
  assert.deepEqual(await made.port.repostVerdict({ pr: PR_URL, head: H1 }, file), { posted: true });
  assert.deepEqual(doorCalls, [["7", "needs-decision", file]]);
});
