/** `evaluateTicket`: one ticket from its throwaway clone to its row of scores, with its worker run and review. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { OPTIONS, WORKS, world } from "../readings/run-eval.test.support.ts";
import { REVIEWER_EFFORT, REVIEWER_MODEL } from "../review/review-eval/reviewer.ts";
import { PULL_BODY_FILE } from "./sandbox.ts";
import type { Git } from "./sandbox.types.ts";
import { evaluateTicket } from "./ticket-evaluation.ts";
import { ticketReviewPrompt } from "./ticket-review.ts";
import { failureOf,WORKER_FAILED_FILE } from "./worker-run.ts";


test("a ticket is worked in a throwaway clone at its base sha, and scored on every column", async () => {
  const { root, deps, entry, calls } = world();
  const result = await evaluateTicket(entry, deps, OPTIONS(root));
  assert.deepEqual(result.notes, []);
  assert.equal(result.scores.tests, true);
  assert.equal(result.scores.verdict, "convinced");
  assert.equal(result.scores.similarity, 1 / 2, "the worker's +two matches; its +creep in extra.ts does not");
  assert.deepEqual(result.scores.outside, ["extra.ts"]);
  assert.equal(result.scores.tokens, 150);
  assert.equal(result.scores.wallMs, 90_000);
  const tree = join(result.dir, "folder", "agent-org");
  assert.deepEqual(calls.tests.map(({ cwd, command }) => ({ cwd, command })), [{ cwd: tree, command: "pnpm install --frozen-lockfile && pnpm run check:changed" }]);
  assert.equal(calls.tests[0].env.GIT_ALLOW_PROTOCOL, "file", "the tests run offline too, with the stand-ins first on PATH");
  assert.equal(calls.reviews.length, 1);
  assert.equal(calls.reviews[0].cwd, tree);
  assert.equal(existsSync(join(tree, ".agents", "skills", "row-review", "SKILL.md")), true, "the reviewer reviews with the shipped skill");
});

test("the worker runs headless with the current model and effort, the brief in its ticket directory, and the offline environment", async () => {
  const { root, deps, entry, calls } = world();
  const result = await evaluateTicket(entry, deps, OPTIONS(root));
  const [{ cwd, args, env }] = calls.work;
  assert.equal(cwd, join(result.dir, "folder"));
  assert.deepEqual(args.slice(1, 5), ["-p", "--output-format", "json", "--strict-mcp-config"]);
  assert.deepEqual([args[args.indexOf("--model") + 1], args[args.indexOf("--effort") + 1]], ["sonnet", "medium"]);
  const brief = readFileSync(join(result.dir, "ticket", "brief.md"), "utf8");
  assert.match(brief, /^# A11-1: Fix the thing/);
  assert.match(brief, new RegExp(`${join(result.dir, "ticket", "plan.md")}`), "the ticket's attachments are listed");
  assert.equal(env.GIT_ALLOW_PROTOCOL, "file");
  assert.equal(env.GH_TOKEN, undefined);
  const settings = readFileSync(join(result.dir, "folder", ".claude", "settings.local.json"), "utf8");
  assert.deepEqual(Object.keys(JSON.parse(settings).hooks), ["SessionStart"], "only the hook that closes a command's input stays (HEY-430)");
});

test("the reviewer is the reviewer eval's, asked with the ticket as the spec, the worker's diff and its pull request", async () => {
  const { root, deps, entry, calls } = world();
  const result = await evaluateTicket(entry, deps, OPTIONS(root));
  const [{ prompt, model, effort }] = calls.reviews;
  assert.deepEqual([model, effort], [REVIEWER_MODEL, REVIEWER_EFFORT]);
  assert.equal(prompt, ticketReviewPrompt({ ticket: join(result.dir, "ticket.md"), diff: join(result.dir, "worker.patch"), pullRequest: join(result.dir, "record", PULL_BODY_FILE) }));
  assert.match(readFileSync(join(result.dir, "worker.patch"), "utf8"), /^\+two$/m);
  assert.doesNotMatch(prompt, /merged/i, "the reviewer is not told there is an answer to compare with");
});

test("a worker that fails keeps its row: its tokens are unknown, its wall time is kept, and what it left is still scored", async () => {
  const { root, deps, entry } = world({ worker: (folder) => { WORKS({ "a.ts": "one\ntwo\n" })(folder); throw new Error("the fake worker failed: exit 3"); } });
  const result = await evaluateTicket(entry, deps, OPTIONS(root));
  assert.match(result.notes.join("\n"), /worker failed: the fake worker failed/);
  assert.equal(result.scores.tokens, null);
  assert.equal(result.scores.wallMs, 90_000);
  assert.equal(result.scores.similarity, 1, "its uncommitted change is its diff");
  assert.equal(result.scores.verdict, "convinced");
});

test("a worker that changed nothing is not reviewed, and scores 0 against the merged diff", async () => {
  const { root, deps, entry, calls } = world({ worker: () => {} });
  const result = await evaluateTicket(entry, deps, OPTIONS(root));
  assert.equal(calls.reviews.length, 0);
  assert.equal(result.scores.verdict, null);
  assert.equal(result.scores.similarity, 0);
  assert.match(result.notes.join("\n"), /no review: the worker changed nothing/);
});

test("a reply with no verdict, failing tests and a failing review are unknowns or fails with their reasons, never a skip", async () => {
  const noVerdict = world({ review: async () => "I could not decide." });
  const scored = await evaluateTicket(noVerdict.entry, noVerdict.deps, OPTIONS(noVerdict.root));
  assert.equal(scored.scores.verdict, null);
  const failing = world({ test: async () => false, review: async () => { throw new Error("codex: not logged in"); } });
  const result = await evaluateTicket(failing.entry, failing.deps, OPTIONS(failing.root));
  assert.equal(result.scores.tests, false);
  assert.equal(result.scores.verdict, null);
  assert.match(result.notes.join("\n"), /the review failed: codex: not logged in/);
});

test("a ticket whose merged diff or clone cannot be read is a row of unknowns, and its worker never starts", async () => {
  const unread = world({ readMergedDiff: () => { throw new Error("gh: HTTP 404\nmore"); } });
  const result = await evaluateTicket(unread.entry, unread.deps, OPTIONS(unread.root));
  assert.deepEqual(result.notes, ["reading the merged diff failed: gh: HTTP 404"]);
  assert.deepEqual(result.scores, { tests: null, verdict: null, similarity: null, outside: [], tokens: null, wallMs: 0 });
  assert.equal(unread.calls.work.length, 0);
  const missing = world();
  const noSha = await evaluateTicket({ ...missing.entry, baseSha: "f".repeat(40) }, missing.deps, OPTIONS(missing.root));
  assert.match(noSha.notes.join("\n"), /^the clone failed:/m);
  assert.equal(missing.calls.work.length, 0);
});

test("a worker's diff that cannot be read leaves similarity, outside and the verdict unknown, never a worker that changed nothing", async () => {
  const { root, deps, entry, calls } = world();
  const failingDiff: Git = (arguments_, cwd) => {
    if (arguments_[0] === "diff") throw new Error("fatal: bad object");
    return deps.git(arguments_, cwd);
  };
  const result = await evaluateTicket(entry, { ...deps, git: failingDiff }, OPTIONS(root));
  assert.deepEqual([result.scores.similarity, result.scores.outside, result.scores.verdict], [null, [], null]);
  assert.equal(calls.reviews.length, 0);
  assert.deepEqual(result.notes, ["reading the worker's diff failed: fatal: bad object"]);
});

test("a ticket whose folder cannot be made is a row of unknowns, and the run goes on", async () => {
  const { root, deps, entry } = world();
  const result = await evaluateTicket(entry, deps, OPTIONS(join(root, "no-such-dir")));
  assert.match(result.notes.join("\n"), /^making its folder failed: ENOENT/);
  assert.equal(result.scores.tests, null);
});

test("a ticket that cannot be read is a row of unknowns, and its worker never starts", async () => {
  const { root, deps, entry, calls } = world({ readTicket: async () => { throw new Error("the tracker has no ticket A11-1"); } });
  const result = await evaluateTicket(entry, deps, OPTIONS(root));
  assert.deepEqual(result.notes, ["reading the ticket failed: the tracker has no ticket A11-1"]);
  assert.equal(calls.work.length, 0);
});

test("the worker's environment names a host file that does not exist, so atomaut code it runs cannot reach the board's tracker", async () => {
  const { root, deps, entry, calls } = world();
  const result = await evaluateTicket(entry, deps, OPTIONS(root));
  assert.equal(calls.work[0].env.ATOMAUT_HOST, join(result.dir, "no-host.json"));
  assert.equal(existsSync(join(result.dir, "no-host.json")), false);
});

test("an entry's own test command is the one run", async () => {
  const { root, deps, entry, calls } = world();
  await evaluateTicket({ ...entry, test: "npm test" }, deps, OPTIONS(root));
  assert.equal(calls.tests[0].command, "npm test");
});

test("A11-432 step 3: a worker that fails says why in its note, from its result's error or its stderr, and its output is kept in its record", async () => {
  const limit = JSON.stringify({ type: "result", is_error: true, result: "Claude AI usage limit reached|1794870000" });
  const { root, deps, entry } = world({
    work: async () => {
      throw Object.assign(new Error("claude exited 1"), { stdout: limit, stderr: "" });
    },
  });
  const result = await evaluateTicket(entry, deps, OPTIONS(root));
  assert.deepEqual(result.notes.filter((note) => note.startsWith("worker failed")), ["worker failed: claude exited 1 -- Claude AI usage limit reached|1794870000"]);
  assert.match(readFileSync(join(result.dir, "record", WORKER_FAILED_FILE), "utf8"), /usage limit reached/);
  assert.equal(failureOf("not json", "\nError: not logged in\nmore"), "Error: not logged in");
  assert.equal(failureOf(JSON.stringify({ type: "result", is_error: false, result: "done" }), ""), null, "a result that is not an error says nothing");
  assert.equal(failureOf(undefined, undefined), null);
});
