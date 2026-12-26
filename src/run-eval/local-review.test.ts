// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- a fake reviewer and files in a temporary directory, and the stand-in's program refusing before any review; nothing here reaches codex, GitHub or the tracker
/**
 * The stand-in's program is named by its literal path, so the spawn is shown not to be git.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { codexTokensOf } from "./codex-reviewer.ts";
import { hostFilePath } from "../ticket-mode/settings/settings.ts";
import { countingReview, LOCAL_REVIEW_TOKENS_FILE, localReviewsOf, reviewerProgram } from "./local-review.ts";
import { offlineEnvironment } from "./sandbox.ts";

const ASK = { cwd: "/tree", prompt: "review", model: "m", effort: "e" };

test("each review's tokens are appended to the record and its reply handed back; unknown tokens, and a reviewer that threw, are `?`", async () => {
  const record = temporaryDirectory("eval-local-review-");
  assert.equal(await countingReview(record, async () => ({ text: "VERDICT: convinced\n", tokens: 1500 }))(ASK), "VERDICT: convinced\n");
  await countingReview(record, async () => ({ text: "no usage\n", tokens: null }))(ASK);
  await assert.rejects(countingReview(record, async () => {
    throw new Error("codex: not logged in");
  })(ASK), /not logged in/, "a reviewer that could not run still fails the review, as ticket:review-local records it");
  assert.equal(readFileSync(join(record, LOCAL_REVIEW_TOKENS_FILE), "utf8"), "started\n1500\nstarted\n?\nstarted\n?\n");
});

test("a ticket's reviews are counted and their tokens added up; one unknown makes the total unknown; none is 0 reviews of 0 tokens", async () => {
  const known = temporaryDirectory("eval-local-review-");
  for (const tokens of [1500, 2500]) await countingReview(known, async () => ({ text: "", tokens }))(ASK);
  assert.deepEqual(localReviewsOf(known), { count: 2, tokens: 4000 });
  const unknown = temporaryDirectory("eval-local-review-");
  for (const tokens of [1500, null]) await countingReview(unknown, async () => ({ text: "", tokens }))(ASK);
  assert.deepEqual(localReviewsOf(unknown), { count: 2, tokens: null });
  assert.deepEqual(localReviewsOf(temporaryDirectory("eval-local-review-")), { count: 0, tokens: 0 });
});

test("a review killed before it answered (the worker's command timed out) is counted, with its tokens unknown rather than free", async () => {
  const record = temporaryDirectory("eval-local-review-");
  await countingReview(record, async () => ({ text: "", tokens: 1500 }))(ASK);
  void countingReview(record, () => new Promise<never>(() => {}))(ASK);
  assert.deepEqual(localReviewsOf(record), { count: 2, tokens: null });
});

test("codex's tokens are every completed turn's input (cached included) and output (reasoning included), and unknown when no turn completed", () => {
  const turn = (input: number, output: number) => JSON.stringify({ type: "turn.completed", usage: { input_tokens: input, cached_input_tokens: input - 1, output_tokens: output, reasoning_output_tokens: 1 } });
  assert.equal(codexTokensOf([JSON.stringify({ type: "thread.started" }), turn(11890, 5), "Reading additional input from stdin...", turn(100, 20), ""].join("\n")), 12015);
  assert.equal(codexTokensOf(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "ok" } })), null);
  assert.equal(codexTokensOf(""), null);
  assert.equal(codexTokensOf([turn(100, 20), JSON.stringify({ type: "turn.completed", usage: {} })].join("\n")), null, "a turn whose usage does not say is unknown, never 0");
  assert.equal(codexTokensOf(JSON.stringify({ type: "turn.completed" })), null);
});

test("the stand-in's program starts in the worker's offline environment, whose host file does not exist, and refuses a call that names no ticket folder", () => {
  const record = temporaryDirectory("eval-local-review-");
  const environment = offlineEnvironment({ ...process.env }, { standIns: join(record, "bin"), ghConfig: join(record, "gh"), noHost: join(record, "no-host.json") });
  const [program, ...commandArguments] = reviewerProgram(hostFilePath(process.env));
  assert.equal(program, "/usr/bin/env");
  const run = (words: readonly string[]) => spawnSync("/usr/bin/env", words, { cwd: record, env: environment, encoding: "utf8" });
  const ran = run(commandArguments);
  assert.equal(ran.stderr, "eval-review-local: the eval's stand-in names --ticket-dir and --record; run it as eval-review-local [--base <branch>]\n",
    "it loaded agent-org's modules, which read the host file as they load, and reached its own refusal");
  assert.equal(ran.status, 2);
  assert.equal(run([...commandArguments, "--ticket-dir", record, "--record", record, "--repo", "x"]).status, 2, "an unknown flag is refused");
  const redirected = run([...commandArguments, "--ticket-dir", record, "--record", record, "--record", join(record, "elsewhere")]);
  assert.deepEqual([redirected.status, redirected.stderr], [2, "eval-review-local: --record is the eval's to give; run it as eval-review-local [--base <branch>]\n"],
    "a worker that names the record again would have its review read as free");
});
