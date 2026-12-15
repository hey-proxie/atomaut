/**
 * HEY-118: THE DOOR POSTS ONE `needs a decision` PER HEAD AND BODY.
 *
 * On a11ign/announcement-emulator#84 the reviewer's `needs a decision` went through the door twice in 22 seconds, with a byte-identical body, and each post
 * set its own attribution status. The door's second-review guard deliberately skips COMMENTED reviews (a standing COMMENT refuses nothing, so the next verdict
 * posts), so nothing stopped the repeat. Both callers that could have made it, the reviewer itself and the pool's `repostVerdict`, go through the door, so the door
 * is the one place the repeat is stopped.
 *
 * NO CAPABILITY DECLARATION: nothing here reaches the network. `gh` is a shell stub first on `PATH`, answering from files in a temporary directory and logging its
 * argv, built as `door-refuses-second-review.test.ts` builds it (a smaller copy: that file's harness is private to it). `git patch-id` is real.
 *
 * THE CONTROLS ARE THE POINT. A door that refuses every `needs a decision` passes the refusals, so each has a posting case beside it that differs by one fact:
 * the body, the verdict, the commit.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { skipUnlessProgram } from "../lib/needs-program.ts";

const NEEDS_JQ = skipUnlessProgram("jq", "the stand-in gh applies the door's --jq filters with it");

const DOOR = fileURLToPath(new URL("../../plugins/github/reviewer/pr-review-verdict.sh", import.meta.url));

const EXIT_POSTED_OR_ALREADY_STANDING = 0;
const EXIT_UNDETERMINED = 4;

/** The head the question is asked at, and the commit before a merge of `main` that leaves the same patch. */
const HEAD = "9d41e0cccccccccccccccccccccccccccccccccc";
const BEFORE_MERGE_OF_MAIN = "f3879426aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

/** A real diff: a merge of `main` moves the hunk (at `hunkStart`) and the `index` line and leaves the patch, which is what makes two commits one patch. */
const diffOf = (hunkStart: number, index: string): string =>
  ["diff --git a/src/x.mjs b/src/x.mjs", `index ${index} 100644`, "--- a/src/x.mjs", "+++ b/src/x.mjs", `@@ -${hunkStart},3 +${hunkStart},4 @@`, " one", "+two", " three", " four", ""].join("\n");
const DIFFS: Record<string, string> = { [HEAD]: diffOf(41, "aaaaaaa..bbbbbbb"), [BEFORE_MERGE_OF_MAIN]: diffOf(1, "1111111..2222222") };

type Word = "needs a decision" | "convinced";

/** A verdict line naming `commit` and saying `word`, as the door requires, then `reasons`. */
const verdictAt = (commit: string, word: Word, reasons = "Reading 1 (hold the plan): score it.\n\nReading 2 (accept the departure): record it."): string =>
  `**Review of #7 at \`${commit.slice(0, 8)}\`, by reviewer-7: ${word} (CI run 41)**\n\n${reasons}`;

const DECIDED_BY = "<!-- decided-by: reviewer-7 run: 01a27a96-0000-0000-0000-000000000000 -->";

interface Review { when: string; state: string; commit: string; body: string | null }

interface Run { status: number | null; calls: string[]; stderr: string }
interface Scenario {
  /** The verdict the door is asked to post, and its file's whole text. */
  verdict: "needs-decision" | "convinced" | "not-convinced";
  file: string;
  reviews?: Review[];
  failingReviews?: true;
  /** The reviewer instance the door runs for (`AGENT_ORG_INSTANCE`), whose claim on the head it finishes. */
  instance?: string;
}

/** The door's `gh` calls that WRITE a review or a status, among `calls`. Everything else it asks is a read. */
const writes = (calls: string[]): string[] => calls.filter((call) => call.startsWith("pr review") || call.includes("--method POST"));

/**
 * The `gh` stand-in in `dir`. One log line per call, argv joined. A read answers by running the door's OWN `--jq` over the API-shaped JSON, as `gh` does, so the door's `select` and `@tsv` are what is under test. The read-back of the review
 * the door just sent is that list plus the verdict file, so a posted review is a full run through the attribution.
 */
const ghStub = (dir: string): string => `#!/usr/bin/env bash
D="${dir}"
a="$*"; printf '%s\\n' "\${a//$'\\n'/ }" >> "$D/log"
jq_arg=""; prev=""
for x in "$@"; do [[ "$prev" == --jq ]] && jq_arg="$x"; prev="$x"; done
case "$a" in
  "pr review"*|*"--method POST"*) exit 0 ;;
  *"/compare/"*) sha="\${a##*...}"; sha="\${sha%% *}"; f=("$D"/diff-"$sha"*); cat "\${f[0]}" ;;
  *"/pulls/7/reviews?"*"select("*) [[ ! -f "$D/fail-reviews" ]] || exit 1; jq -r "$jq_arg" "$D/reviews.json" ;;
  *"/pulls/7/reviews?"*) jq --rawfile b "$D/verdict.md" '. + [{html_url: "https://example/review/1", commit_id: "deadbeef", body: ($b | rtrimstr("\\n"))}]' \\
    "$D/reviews.json" | jq -r "$jq_arg" ;;
  *"/pulls/7 "*) jq -r "$jq_arg" "$D/pr.json" ;;
esac
`;

/** Run the door for `scenario` in a directory of its own, which is removed again. */
function runDoor(scenario: Scenario): Run {
  const dir = mkdtempSync(join(tmpdir(), "door-repeat-"));
  try {
    return runIn(dir, scenario);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Run the door for `scenario` laid out in `dir`, with its `gh` stand-in first on `PATH`. */
function runIn(dir: string, scenario: Scenario): Run {
  layOut(dir, scenario);
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${dir}:${process.env.PATH}`, A11Y_REVIEWER_SESSION: "reviewer-7" };
  delete env.GH_REPO;
  delete env.AGENT_ORG_INSTANCE;
  if (scenario.instance !== undefined) env.AGENT_ORG_INSTANCE = scenario.instance;
  const run = spawnSync("bash", [DOOR, "7", scenario.verdict, join(dir, "verdict.md")], { env, encoding: "utf8" });
  const log = join(dir, "log");
  return { status: run.status, calls: existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [], stderr: run.stderr };
}

/** Lay `scenario` out in `dir`: the verdict file, the pull request, its reviews, the diffs the patch ids are read from, and the `gh` stand-in. */
function layOut(dir: string, scenario: Scenario): void {
  writeFileSync(join(dir, "verdict.md"), `${scenario.file}\n`);
  writeFileSync(join(dir, "pr.json"), JSON.stringify({ head: { sha: HEAD }, base: { ref: "main" } }));
  writeFileSync(join(dir, "reviews.json"), JSON.stringify((scenario.reviews ?? []).map((r, i) => ({
    id: 1000 + i, submitted_at: r.when, state: r.state, commit_id: r.commit, html_url: `https://example/pull/7#review-${r.when}`, body: r.body, user: { login: "a11ign-bot" } }))));
  for (const [sha, diff] of Object.entries(DIFFS)) writeFileSync(join(dir, `diff-${sha}`), diff);
  if (scenario.failingReviews === true) writeFileSync(join(dir, "fail-reviews"), "");
  writeFileSync(join(dir, "gh"), ghStub(dir), { mode: 0o755 });
}

const QUESTION = verdictAt(HEAD, "needs a decision");
const STANDING: Review = { when: "2026-12-15T16:47:12Z", state: "COMMENTED", commit: HEAD, body: QUESTION };

test("HEY-118: a repeat of the standing `needs a decision`, with an equal body, posts nothing, sets no status and exits 0", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({ verdict: "needs-decision", file: QUESTION, reviews: [STANDING] });
  assert.equal(status, EXIT_POSTED_OR_ALREADY_STANDING, stderr);
  assert.deepEqual(writes(calls), [], "no review, no attribution status and no claim");
  assert.match(stderr, /NOT POSTED: this needs a decision already stands at https:\/\/example\/pull\/7#review-2026-12-15T16:47:12Z for head 9d41e0cc; post nothing more\./);
});

test("HEY-118: a refused repeat still sets the claim on the head to the verdict, so a re-review's claim does not stand, and attributes nothing", { skip: NEEDS_JQ }, () => {
  const { calls } = runDoor({ verdict: "needs-decision", file: QUESTION, reviews: [STANDING], instance: "agents.3df81b40" });
  assert.deepEqual(writes(calls).map((call) => call.includes("context=agent-org/review")), [true], calls.join("\n"));
  assert.ok(!calls.some((call) => call.includes("context=review/")), "no attribution status");
  assert.ok(!calls.some((call) => call.startsWith("pr review")));
});

test("HEY-118: a standing `needs a decision` that carries the wrapper's `decided-by` trailer is still the same question", { skip: NEEDS_JQ }, () => {
  const stamped: Review = { ...STANDING, body: `${QUESTION}\n\n${DECIDED_BY}` };
  const { status, calls, stderr } = runDoor({ verdict: "needs-decision", file: QUESTION, reviews: [stamped] });
  assert.equal(status, EXIT_POSTED_OR_ALREADY_STANDING, stderr);
  assert.deepEqual(writes(calls), []);
});

test("HEY-118: the file's own `decided-by` trailer and trailing blank lines do not make a question new", { skip: NEEDS_JQ }, () => {
  const { calls, stderr } = runDoor({ verdict: "needs-decision", file: `${QUESTION}\n\n${DECIDED_BY}\n\n`, reviews: [{ ...STANDING, body: `${QUESTION}\n` }] });
  assert.deepEqual(writes(calls), [], stderr);
});

test("HEY-118: control: a `needs a decision` with a different body is a new question and posts", { skip: NEEDS_JQ }, () => {
  const answered = verdictAt(HEAD, "needs a decision", "Reading 1 (hold the plan): score it.\n\nReading 2 (accept the departure): record it, and say where.");
  const { status, calls, stderr } = runDoor({ verdict: "needs-decision", file: answered, reviews: [STANDING] });
  assert.equal(status, EXIT_POSTED_OR_ALREADY_STANDING, stderr);
  assert.equal(calls.filter((call) => call.startsWith("pr review")).length, 1, "the new question is posted once");
  assert.ok(calls.some((call) => call.includes("/statuses/")), "and attributed");
});

test("HEY-118: control: with no review at the head, a `needs a decision` posts", { skip: NEEDS_JQ }, () => {
  const { calls } = runDoor({ verdict: "needs-decision", file: QUESTION });
  assert.equal(calls.filter((call) => call.startsWith("pr review")).length, 1);
});

test("HEY-118: control: a `convinced` after the standing `needs a decision` posts", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({ verdict: "convinced", file: verdictAt(HEAD, "convinced", "The question is answered."), reviews: [STANDING] });
  assert.equal(status, EXIT_POSTED_OR_ALREADY_STANDING, stderr);
  assert.equal(calls.filter((call) => call.startsWith("pr review")).length, 1);
});

test("HEY-118: control: a `needs a decision` is asked again once a later review stands over the question", { skip: NEEDS_JQ }, () => {
  const reviews: Review[] = [STANDING, { when: "2026-12-15T16:56:25Z", state: "COMMENTED", commit: HEAD, body: verdictAt(HEAD, "convinced", "A comment that is not the question.") }];
  const { calls } = runDoor({ verdict: "needs-decision", file: QUESTION, reviews });
  assert.equal(calls.filter((call) => call.startsWith("pr review")).length, 1, "the newest review at the head is not the question, so the question stands no longer");
});

test("HEY-118: control: a standing `needs a decision` at an earlier commit with the same patch (before a merge of main) does not stop a post at the head", { skip: NEEDS_JQ }, () => {
  const earlier = verdictAt(BEFORE_MERGE_OF_MAIN, "needs a decision");
  const { status, calls, stderr } = runDoor({ verdict: "needs-decision", file: earlier, reviews: [{ ...STANDING, commit: BEFORE_MERGE_OF_MAIN, body: earlier }] });
  assert.equal(status, EXIT_POSTED_OR_ALREADY_STANDING, stderr);
  assert.equal(calls.filter((call) => call.startsWith("pr review")).length, 1);
});

test("HEY-118: when the reviews cannot be read, nothing is posted and the door exits as undetermined", { skip: NEEDS_JQ }, () => {
  const { status, calls } = runDoor({ verdict: "needs-decision", file: QUESTION, reviews: [STANDING], failingReviews: true });
  assert.equal(status, EXIT_UNDETERMINED);
  assert.deepEqual(writes(calls), []);
});
