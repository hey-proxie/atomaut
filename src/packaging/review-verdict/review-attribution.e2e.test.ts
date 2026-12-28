/**
 * #2127 (owner rule changed by #2401: PR n belongs to `reviewer-<n>`, and the passages below that say odd/even
 * describe the rule as it stood when the defect was measured): THE REVIEWER PARITY RULE, MADE OBSERVABLE -- and the proof that this reader could not be
 * satisfied by the account that posts the review.
 *
 * THE DEFECT THIS PINS. `.claude/rules/agent-practices.md` gives odd pull requests to `reviewer` and
 * even ones to `reviewer-2`, and `work-gate.ts` routes on exactly that. On 2026-09-23 `reviewer-2`
 * reviewed #2105 -- an ODD number -- twice, including the APPROVED, and nothing could see it: all four
 * reviews on that pull request carry `user.login == "a11ign-bot"`, because the two sessions share one
 * GitHub account. The session's name lived only in the review's body prose. A rule nothing can observe
 * cannot be enforced, reported, or counted; a human reading four review bodies an hour later is what
 * found this one.
 *
 * THE POSITIVE CONTROL IS THE #2105 SHAPE ITSELF, and it is the test that must fail if this reader
 * stops working: an odd pull request with a `reviewer-2` attribution must read as a VIOLATION. The
 * `correct` cases below pass for a reader that answers "correct" to everything, so they are not the
 * control -- they are what stops the violation case being met by answering "violation" to everything.
 *
 * AND THE THIRD CASE IS THE WHOLE POINT: two reviews with the SAME `user.login` and different
 * reviewing sessions must come apart. A reader keyed on the login finds no disagreement anywhere in
 * this repository and looks like it works.
 *
 * FIELD NAMES ARE MEASURED, NOT GUESSED. The status fixtures below are the literal shapes GitHub
 * returned on 2026-09-23T12:40:51Z for a real status written by `a11ign-bot` (scopes `gist`,
 * `read:org`, `repo`; repository permission `push: true`) onto commit `74e4d1c5` of this row's own
 * branch: REST `commits/{sha}/statuses` spells `target_url`, GraphQL's `statusCheckRollup.contexts`
 * spells `targetUrl`, and a `StatusContext` node carries NO `name` -- which is why `newestPerName`
 * skips it and an attribution status cannot disturb the gate's read of the checks.
 */
/** This file spawns no `gh` and declares no capability: the only `gh` is the fake shim `fakeGh` writes first on `PATH`, and the module under test spawns nothing. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { oncePerInput } from "../../lib/git/once-per-input.test.support.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { attributionContext } from "../../review/review-attribution.ts";
import { DOOR } from "./review-attribution.test.support.ts";
import type { DoorRunOptions } from "./review-attribution.types.ts";

/** The return sign that stands for a newline in the `gh` log. */
const RETURN_SIGN = "\u{23CE}";

function assertPostedUnattributed(cwd: string): void {
  const { result, calls } = runDoor(null, TSV, { cwd });
  assert.equal(result.status, 0, `${cwd}: ${result.stderr}`);
  assert.ok(calls.some((c) => c.startsWith("pr review 2105 ")), `${cwd}: the review must still post`);
  assert.equal(statusOf(calls), undefined, `${cwd}: derived a name it had no proof of`);
  assert.match(result.stderr, /UNATTRIBUTED/, cwd);
}

/**
 * `cwd` is a path under the run's own temp dir, made if absent; the default is a directory no reviewer tree could be. A name is derived only from `reviews/reviewer-<n>` for this pull request's own number, never from a prefix of it, a longer name, or a tree outside `reviews/`.
 * @param session the session the tick gave the pane, or null for none
 * @param tsvLine the review as `gh api ... --jq @tsv` returns it
 * @param options the run's settings
 * @param options.failStatus whether the attribution status write fails
 * @param options.cwd the directory the door runs in; a restored pane may lose its session, so the door derives the name from this directory
 */
const runDoor = oncePerInput(startDoor);

function startDoor(session: string | null, tsvLine: string, options: DoorRunOptions = {}) {
  const directory = temporaryDirectory("pr-review-verdict-");
  const cwd = join(directory, options.cwd ?? "elsewhere");
  mkdirSync(cwd, { recursive: true });
  const bin = join(directory, "bin");
  const log = fakeGh(bin, tsvLine, options);
  const file = join(directory, "verdict.md");
  const body = "**Review of #2105 at `e1b8b7bc`, by reviewer: not convinced — the blocker.**";
  writeFileSync(file, `${body}\n\nAcceptance: npm test — 3/0\n`);
  const whole = `${body}\n\nAcceptance: npm test — 3/0`;
  const environment: Record<string, string> = { ...(process.env as Record<string, string>),
    PATH: `${bin}:${process.env.PATH}` };
  delete environment.A11Y_REVIEWER_SESSION;
  if (session !== null) environment.A11Y_REVIEWER_SESSION = session;
  const result = spawnSync("bash", [DOOR, "2105", "not-convinced", file], { env: environment, cwd, encoding: "utf8" });
  return { result, calls: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [], body, whole };
}

/**
 * A `gh` on `PATH` that records its argv and answers the reads the door makes. `tsvLine` is the line `gh api ... --jq ...` prints for the reviews read: the door asks for a tab-separated `[html_url, commit_id, body]`.
 * The answer goes in a file, because a backtick inside a double-quoted shell literal would be command substitution and mangle the body.
 * A multi-line body must stay one log line, so a newline is logged as a return sign.
 * @param bin the directory the shim is written into, which goes first on `PATH`
 * @param tsvLine the review line the shim answers the reviews read with
 * @param given the status settings
 * @param given.failStatus whether the attribution status write fails
 */
function fakeGh(bin: string, tsvLine: string, { failStatus = false } = {}) {
  mkdirSync(bin, { recursive: true });
  const log = join(bin, "calls.log");
  const answer = join(bin, "reviews.tsv");
  writeFileSync(answer, `${tsvLine}\n`);
  writeFileSync(join(bin, "gh"), [
    "#!/usr/bin/env bash",
    `a="$*"; printf '%s\\n' "\${a//$'\\n'/${RETURN_SIGN}}" >> ${JSON.stringify(log)}`,
    `if [[ "$1" == "api" && "$2" == --method ]]; then exit ${failStatus ? 1 : 0}; fi`,
    String.raw`if [[ "$*" == *"/pulls/2105 "* ]]; then printf 'e1b8b7bc0000000000000000000000000000abcd\tmain\n'; exit 0; fi`,
    `if [[ "$*" == *"select("* ]]; then exit 0; fi`,
    `if [[ "$1" == "api" ]]; then cat ${JSON.stringify(answer)}; fi`,
    "exit 0",
  ].join("\n"));
  chmodSync(join(bin, "gh"), 0o755);
  return log;
}

/** The review as `gh api ... --jq @tsv` returns it: the whole body, with newlines spelled `\n`. */
const TSV = "https://github.com/a11ign/a11ign/pull/2105#pullrequestreview-5290399999\t"
  + "e1b8b7bc0000000000000000000000000000abcd\t"
  + "**Review of #2105 at `e1b8b7bc`, by reviewer: not convinced — the blocker.**\\n\\nAcceptance: npm test — 3/0";

test("#2127: the door posts the review AND a `review/<session>` status pointing at that review", () => {
  const { result, calls } = runDoor("reviewer", TSV);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(calls.some((c) => c.startsWith("pr review 2105 ")), `no review posted: ${calls.join(" | ")}`);
  const status = calls.find((c) => c.includes("statuses/"));
  assert.ok(status, `no attribution status written: ${calls.join(" | ")}`);
  assert.match(status, /statuses\/e1b8b7bc0000000000000000000000000000abcd/);
  assert.ok(status.includes(`context=${attributionContext("reviewer")}`), status);
  assert.ok(status.includes("target_url=https://github.com/a11ign/a11ign/pull/2105#pullrequestreview-5290399999"),
    status);
  assert.ok(status.includes("state=success"),
    "ALWAYS success: this records who reviewed, never whether the review passed");
});

test("#3030 (1): the door posts the verdict file's WHOLE text as the review body, and posts no comment", () => {
  const { result, calls, whole } = runDoor("reviewer", TSV);
  assert.equal(result.status, 0, result.stderr);
  const reviews = calls.filter((c) => c.startsWith("pr review "));
  assert.equal(reviews.length, 1, `exactly one review: ${calls.join(" | ")}`);
  assert.ok(reviews[0].includes(`--body ${whole.split("\n").join(RETURN_SIGN)}`),
    `the review body must be the whole file, not its first line: ${reviews[0]}`);
  assert.ok(reviews[0].includes("Acceptance: npm test"), "the evidence rides in the review");
  assert.equal(calls.filter((c) => /^pr comment|\/comments|issues\/\d+\/comments/.test(c)).length, 0,
    `a second write is the defect: ${calls.join(" | ")}`);
});

test("#3030 (1): the attribution read-back proves the newest review is ours by equality over the WHOLE body", () => {
  const { calls } = runDoor("reviewer", TSV);
  assert.ok(statusOf(calls), "a multi-line body must still match its own `@tsv` read-back, or nothing is attributed");
  const firstLineOnly = "https://github.com/a11ign/a11ign/pull/2105#pullrequestreview-5290399999\te1b8b7bc00\t"
    + "**Review of #2105 at `e1b8b7bc`, by reviewer: not convinced — the blocker.**";
  const { result, calls: other } = runDoor("reviewer", firstLineOnly);
  assert.equal(statusOf(other), undefined, "it would have labelled a review that is not the one just posted");
  assert.match(result.stderr, /not the one just posted/);
});

test("#3030 (1): the first line is STILL validated as the verdict opener, and nothing is posted when it is not", () => {
  const directory = temporaryDirectory("pr-review-verdict-");
  const bin = join(directory, "bin");
  const log = fakeGh(bin, TSV);
  const file = join(directory, "verdict.md");
  writeFileSync(file, "Looks fine to me.\n\n**Review of #2105 at `e1b8b7bc`, by reviewer: convinced.**\n");
  const result = spawnSync("bash", [DOOR, "2105", "convinced", file],
    { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /first line .* is not the verdict line/);
  assert.equal(existsSync(log), false, "a refused opener must post nothing");
});

test("#2127: the door writes `reviewer-2`'s own name, not a constant -- the mutation that would make "
  + "every review read as `reviewer` and hide the #2105 violation", () => {
  const { calls } = runDoor("reviewer-2", TSV);
  const status = present(calls.find((c) => c.includes("statuses/")), "the status post the door made");
  assert.ok(status.includes(`context=${attributionContext("reviewer-2")}`), status);
});

test("#2127: with no session declared the review STILL POSTS, and the door says it is unattributed", () => {
  const { result, calls } = runDoor(null, TSV, { cwd: "elsewhere" });
  assert.equal(result.status, 0, "an attribution that cannot be made must never cost a verdict");
  assert.ok(calls.some((c) => c.startsWith("pr review 2105 ")), "the review is the thing that must happen");
  assert.ok(calls.every((c) => !c.includes("statuses/")), "nothing to attribute it to");
  assert.match(result.stderr, /UNATTRIBUTED/);
  assert.match(result.stderr, /A11Y_REVIEWER_SESSION/);
});

const statusOf = (calls: string[]) => calls.find((c) => c.includes("statuses/"));

test("#2528 (1): unset, run in `reviews/reviewer-<n>` for THIS pull request -> attributed to it, and stderr says how", () => {
  const { result, calls } = runDoor(null, TSV, { cwd: "reviews/reviewer-2105" });
  assert.equal(result.status, 0, result.stderr);
  const status = statusOf(calls);
  assert.ok(status, `no attribution status written: ${calls.join(" | ")}`);
  assert.ok(status.includes(`context=${attributionContext("reviewer-2105")}`), status);
  assert.match(result.stderr, /derived `reviewer-2105` from the checkout/);
  assert.doesNotMatch(result.stderr, /UNATTRIBUTED/);
});

test("#2528 (1): a SUBDIRECTORY of that tree derives the same name -- the pane may have `cd`-ed", () => {
  const { calls } = runDoor(null, TSV, { cwd: "reviews/reviewer-2105/packages/agent-org" });
  assert.ok(present(statusOf(calls), "the status post of a subdirectory run").includes(`context=${attributionContext("reviewer-2105")}`));
});

test("#2528 (1): NOT derivable -> the #2127 behaviour is unchanged: posts, no status, UNATTRIBUTED", () => {
  for (const cwd of [
    "elsewhere",
    "reviews/reviewer-21050",
    "work/reviewer-2105",
    "reviews/reviewer-2105-old/x",
  ]) {
    assertPostedUnattributed(cwd);
  }
});

test("#2528 (2): a derived name still needs the exact-body proof -- another session's newest review is NOT labelled", () => {
  const otherBody = "**Review of #2105 at `e1b8b7bc`, by reviewer-2126: convinced.**";
  const tsv = `https://github.com/a11ign/a11ign/pull/2105#pullrequestreview-1\tdeadbeef\t${otherBody}`;
  const { result, calls } = runDoor(null, tsv, { cwd: "reviews/reviewer-2105" });
  assert.equal(result.status, 0);
  assert.equal(statusOf(calls), undefined, "it would have attributed somebody else's review");
  assert.match(result.stderr, /not the one just posted/);
});

test("#2528: a session the tick DID give the pane wins over the checkout -- derivation fills a gap, never overrides", () => {
  const { calls } = runDoor("reviewer-9", TSV, { cwd: "reviews/reviewer-2105" });
  assert.ok(present(statusOf(calls), "the status post of a subdirectory run").includes(`context=${attributionContext("reviewer-9")}`));
});

test("#2127: a review that is not the newest one back from GitHub is NOT attributed -- the door never "
  + "labels a review it cannot prove it just posted", () => {
  const otherBody = "**Review of #2105 at `e1b8b7bc`, by reviewer-2: convinced.**";
  const tsv = `https://github.com/a11ign/a11ign/pull/2105#pullrequestreview-1\tdeadbeef\t${otherBody}`;
  const { result, calls } = runDoor("reviewer", tsv);
  assert.equal(result.status, 0);
  assert.ok(calls.every((c) => !c.includes("statuses/")), "it would have attributed somebody else's review");
  assert.match(result.stderr, /not the one just posted/);
});

test("#2127: the read-back takes the LAST review, not the first -- a pull request with a page of "
  + "earlier reviews still attributes the one just posted", () => {
  const earlier = "https://github.com/a11ign/a11ign/pull/2105#pullrequestreview-1\tdeadbeef\t"
    + "**Review of #2105 at `aaaaaaaa`, by reviewer-2: convinced.**";
  const { result, calls } = runDoor("reviewer", `${earlier}\n${TSV}`);
  assert.equal(result.status, 0, result.stderr);
  const status = calls.find((c) => c.includes("statuses/"));
  assert.ok(status, `no attribution status written: ${calls.join(" | ")}`);
  assert.match(status, /statuses\/e1b8b7bc0000000000000000000000000000abcd/);
  assert.ok(!status.includes("deadbeef"), "it attributed the older review's commit");
});

test("#2127: a failed status write is reported and still does not fail the verdict", () => {
  const { result } = runDoor("reviewer", TSV, { failStatus: true });
  assert.equal(result.status, 0);
  assert.match(result.stderr, /could not record the attribution status/);
});
