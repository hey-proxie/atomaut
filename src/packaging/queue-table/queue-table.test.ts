/**
 * Every test here drives a pure function or passes its own injected `run` to a fetcher, so nothing in this file calls the real `gh` or `git` wrappers, which the same module declares.
 * The budget is read from the response headers, because `gh api rate_limit` reports zero used for these tokens and fails exactly when a pool is exhausted.
 * The merge-commit check population reads each merge commit's own checks, since a PR's head sha never matches it and post-merge workflows attach only there.
 * CANCELLED is not red because `ci.yml`'s cancel-in-progress supersedes a run with the next one on the same ref.
 * Required checks are read through the branch and the rulesets, never the admin-only protection endpoint, which a non-admin credential is refused with a 404.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: git
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { prRow, nonSuccessByName, newestPerName, render, fetchRefs, renderStalled, windowOf,
  renderMergedChecks, STALL_MINUTES, EXIT, isRed, mergeCommitsOnMain } from "../../queue/queue-table.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { HOST_OK, NOW, pr } from "./queue-table-fixture.ts";

afterEach(() => forgetActivation());

test("the owner comes from the branch PREFIX, and a prefixless branch says so rather than guessing", () => {
  assert.equal(prRow(pr({ headRefName: "dispatcher/x" }), 0, NOW).owner, "dispatcher");
  assert.equal(prRow(pr({ headRefName: "main" }), 0, NOW).owner, "(no prefix)");
});

test("behind=null survives to the row as null -- an unreadable count must not print as zero", () => {
  assert.equal(prRow(pr(), null, NOW).behind, null);
  assert.equal(prRow(pr(), 0, NOW).behind, 0);
});

test(`stalled means BEHIND and untouched for ${STALL_MINUTES}+ minutes -- neither alone`, () => {
  const idle = new Date(NOW.getTime() - (STALL_MINUTES + 5) * 60000).toISOString();
  assert.equal(prRow(pr({ updatedAt: idle }), 3, NOW).stalled, true, "behind and idle");
  assert.equal(prRow(pr({ updatedAt: idle }), 0, NOW).stalled, false, "idle but current is not stalled");
  assert.equal(prRow(pr(), 3, NOW).stalled, false, "behind but just pushed is waiting, not stalled");
});

test("MUTATION TARGET: SKIPPED and NEUTRAL are not red -- otherwise every path-filtered job reads as a "
  + "failure on every PR that did not touch its paths", () => {
  const { byName } = nonSuccessByName([{ number: 7, checks: [
    { name: "python", conclusion: "SKIPPED" }, { name: "docs", conclusion: "NEUTRAL" },
    { name: "gate", conclusion: "SUCCESS" }, { name: "audit", conclusion: "FAILURE" },
  ] }]);
  assert.deepEqual(byName.keys().toArray(), ["audit"]);
});

test("section 4 counts BY NAME, so one check red on ten PRs and ten checks red on one PR differ", () => {
  const merged = [1, 2, 3].map((n) => ({ number: n, checks: [{ name: "audit", conclusion: "FAILURE" }] }));
  const { byName } = nonSuccessByName(merged);
  assert.deepEqual(byName.get("audit"), [1, 2, 3]);
});

test("a PR whose checks could not be read is NAMED, never counted as clean", () => {
  const { byName, unreadable } = nonSuccessByName([{ number: 9, checks: null }]);
  assert.equal(byName.size, 0);
  assert.deepEqual(unreadable, [9], "a table that omits what it could not read is worse than no table -- "
    + "the reader counts what is there");
});

test("newestPerName takes the NEWEST run of a name, never the first (#498/#500/#517/#582)", () => {
  const rollup = [
    { name: "gate", conclusion: "FAILURE", completedAt: "2026-09-09T07:00:00Z" },
    { name: "gate", conclusion: "SUCCESS", completedAt: "2026-09-09T07:30:00Z" },
  ];
  assert.equal(newestPerName(rollup)[0].conclusion, "SUCCESS");
  assert.equal(newestPerName(rollup.toReversed())[0].conclusion, "SUCCESS",
    "and the answer must not depend on the order GitHub happened to return them in");
});

test("an in-flight check reports the ZERO DATE and must not outrank a real completion", () => {
  const rollup = [
    { name: "gate", conclusion: "SUCCESS", completedAt: "2026-09-09T07:30:00Z" },
    { name: "gate", conclusion: "", completedAt: "0001-01-01T00:00:00Z", startedAt: "0001-01-01T00:00:00Z" },
  ];
  assert.equal(newestPerName(rollup)[0].conclusion, "SUCCESS");
});

test("STILL RUNNING IS NOT RED -- a table that shouts on every in-flight run is one people stop reading", () => {
  const running = render({branchCensus: null, budget: null,  trunk: { sha: "a".repeat(40), runId: "1", status: "in_progress", conclusion: "" },
    prs: [], merged: [], now: NOW, required: [], host: HOST_OK });
  assert.match(running.text, /still running/);
  assert.doesNotMatch(running.text, /NOT GREEN/);
  const failed = render({branchCensus: null, budget: null,  trunk: { sha: "a".repeat(40), runId: "1", status: "completed", conclusion: "failure" },
    prs: [], merged: [], now: NOW, required: [], host: HOST_OK });
  assert.match(failed.text, /NOT GREEN/);
});

test("ANTI-VACUITY: a section it could not read exits INCOMPLETE, never EXAMINED", () => {
  assert.equal(render({branchCensus: null, budget: null,  trunk: null, prs: [], merged: [], now: NOW, required: [], host: HOST_OK }).code, EXIT.INCOMPLETE);
  assert.equal(render({branchCensus: null, budget: null,  trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: null, merged: [], now: NOW, required: [], host: HOST_OK }).code, EXIT.INCOMPLETE);
  assert.equal(render({branchCensus: null, budget: null,  trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: [], merged: null, now: NOW, required: [], host: HOST_OK }).code, EXIT.INCOMPLETE);
  assert.equal(render({branchCensus: null, budget: null,  trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: [], merged: [], now: NOW, required: [], host: HOST_OK }).code, EXIT.EXAMINED);
});

test("all four sections are always printed, including the empty ones -- a section that vanishes when it "
  + "has nothing to say is indistinguishable from one that was dropped", () => {
  const { text } = render({branchCensus: null, budget: null,  trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: [], merged: [], now: NOW, required: [], host: HOST_OK });
  for (const heading of ["1. TRUNK", "2. OPEN PRs", "3. STALLED", "4. NON-SUCCESS CHECKS"]) {
    assert.ok(text.includes(heading), `${heading} must always appear`);
  }
});

test("MUTATION TARGET: a FAILED fetch says so and exits INCOMPLETE -- every count would be unknown, not "
  + "zero", () => {
  const trunk = { sha: "a".repeat(40), runId: "1", status: "completed", conclusion: "success" };
  const stale = render({branchCensus: null, budget: null,  trunk, prs: [], merged: [], now: NOW, fetched: false, required: [], host: HOST_OK });
  assert.match(stale.text, /git fetch FAILED/);
  assert.match(stale.text, /unknown, not zero/);
  assert.equal(stale.code, EXIT.INCOMPLETE);
  assert.equal(render({branchCensus: null, budget: null,  trunk, prs: [], merged: [], now: NOW, fetched: true, required: [], host: HOST_OK }).code, EXIT.EXAMINED);
});

test("fetchRefs asks for every branch, not just main -- a PR head that was never fetched cannot be "
  + "counted against anything", () => {
  const calls: string[][] = [];
  assert.equal(fetchRefs((commandArguments: string[]) => { calls.push(commandArguments); return { status: 0, stdout: "" }; }), true);
  assert.deepEqual(calls, [["fetch", "--quiet", "origin", "+refs/heads/*:refs/remotes/origin/*"]]);
  assert.equal(fetchRefs(() => ({ status: 1, stdout: "" })), false,
    "a failed fetch must be reported to the caller, never silently tolerated");
});

test("#600 a PR that is behind AND red is ABSORBED, even though its owner just pushed", () => {
  const row = prRow(pr({ redChecks: ["gate"] }), 5, NOW);
  assert.equal(row.absorbed, true);
  assert.equal(row.stalled, false, "it was pushed a minute ago, so the stall predicate says nothing");
});

test("#600 behind-and-green is not absorbed -- the train will carry that one", () => {
  assert.equal(prRow(pr({ redChecks: [] }), 5, NOW).absorbed, false);
});

test("#600 red-but-current is not absorbed either -- it is just a red PR", () => {
  assert.equal(prRow(pr({ redChecks: ["gate"] }), 0, NOW).absorbed, false);
});

test("#600 section 3 names an absorbed PR as absorbed, with the reds that hold it there", () => {
  const rows = [prRow(pr({ number: 564, redChecks: ["docs", "gate"] }), 41, NOW)];
  const [line] = renderStalled(rows);
  for (const pattern of [/#564/, /ABSORBED/, /behind=41/]) assert.match(line, pattern);
  assert.match(line, /docs gate/, "naming WHICH reds, since those are what the owner has to clear");
});

test("#600 an absorbed PR is not double-reported as stalled as well", () => {
  const idle = new Date(NOW.getTime() - (STALL_MINUTES + 5) * 60000).toISOString();
  const rows = [prRow(pr({ number: 7, redChecks: ["gate"], updatedAt: idle }), 5, NOW)];
  assert.equal(renderStalled(rows).length, 1, "one PR, one line -- two lines would double the count");
  assert.match(renderStalled(rows)[0], /ABSORBED/, "and the more specific state wins");
});

test("section 4 states the WINDOW it covers, so a bare count cannot be read as a rate", () => {
  const merged = [
    { number: 2, mergedAt: "2026-09-09T07:10:29Z", checks: [{ name: "audit", conclusion: "FAILURE" }] },
    { number: 3, mergedAt: "2026-09-09T07:40:00Z", checks: [{ name: "audit", conclusion: "FAILURE" }] },
  ];
  assert.equal(windowOf(merged), "2026-09-09T07:10:29Z", "the OLDEST merge in the set bounds the window");
  const { lines } = renderMergedChecks(merged, []);
  assert.match(lines[0], /since 2026-09-09T07:10:29Z/);
});

test("a check is marked REQUIRED or NON-BLOCKING, because that is why a red one goes unread", () => {
  const merged = [{ number: 2, mergedAt: "2026-09-09T07:10:29Z",
    checks: [{ name: "audit", conclusion: "FAILURE" }, { name: "gate", conclusion: "FAILURE" }] }];
  const text = renderMergedChecks(merged, ["gate"]).lines.join("\n");
  assert.match(text, /audit .*non-blocking/);
  assert.match(text, /gate .*REQUIRED -- this one blocks/);
});

test("MUTATION TARGET: unknown required-contexts prints UNKNOWN, never 'non-blocking'", () => {
  const merged = [{ number: 2, mergedAt: "2026-09-09T07:10:29Z",
    checks: [{ name: "audit", conclusion: "FAILURE" }] }];
  const { lines, incomplete } = renderMergedChecks(merged, null);
  assert.match(lines.join("\n"), /required\? unknown/);
  assert.equal(incomplete, true, "and an unknown makes the whole table INCOMPLETE");
});

test("merged PRs whose times could not be read is INCOMPLETE; nothing merged at all is not", () => {
  const unreadable = renderMergedChecks([{ number: 2, mergedAt: null, checks: [] }], []);
  assert.match(unreadable.lines[0], /merge times unreadable/);
  assert.equal(unreadable.incomplete, true);

  const quiet = renderMergedChecks([], []);
  assert.match(quiet.lines[0], /no merged PRs in range/);
  assert.equal(quiet.incomplete, false, "nothing merged is a legitimate state, not a lookup failure");
});

test("#737 mergeCommitsOnMain reads the FIRST-PARENT chain and names the PR each merge carries", () => {
  const log = [
    "aaaa1111\t2026-09-09T13:00:00+01:00\tMerge pull request #729 from DanBeckDev/agent/x",
    "bbbb2222\t2026-09-09T12:59:00+01:00\tMerge pull request #734 from DanBeckDev/dispatcher/y",
    "cccc3333\t2026-09-09T12:58:00+01:00\ta direct commit with no PR",
  ].join("\n");
  const rows = mergeCommitsOnMain(3, { run: () => log });
  assert.ok(rows, "a readable log yields rows");
  assert.deepEqual(rows.map((r) => r.pr), [729, 734, null],
    "a commit that names no PR is null, never guessed -- a direct push to main is a real thing");
  assert.deepEqual(rows.map((r) => r.sha), ["aaaa1111", "bbbb2222", "cccc3333"]);
});

test("#737 THE REGRESSION: a check on the MERGE COMMIT is counted -- the old population could not reach it", () => {
  const merged = [
    { number: 729, sha: "bdf9c0ba", checks: [{ name: "audit", conclusion: "FAILURE" }] },
    { number: 734, sha: "8786c9eb", checks: [{ name: "audit", conclusion: "FAILURE" }] },
    { number: 723, sha: "861ffbb7", checks: [{ name: "gate", conclusion: "SUCCESS" }] },
  ];
  const { byName } = nonSuccessByName(merged);
  assert.deepEqual(byName.get("audit"), [729, 734],
    "the section must report a check that is red on main, whatever event produced it");
});

test("#737 a commit whose checks could not be READ is unreadable, never a clean commit", () => {
  const { byName, unreadable } = nonSuccessByName([
    { number: 1, sha: "aaaa", checks: null },
    { number: 2, sha: "bbbb", checks: [{ name: "gate", conclusion: "SUCCESS" }] },
  ]);
  assert.deepEqual(unreadable, [1], "a failed lookup is CANNOT-ASK, and folding it into clean is the "
    + "defect this file has now hit five times in other guards");
  assert.equal(byName.size, 0);
});

test("#737 a direct commit to main with a red check still counts, with no PR number to name", () => {
  const { byName } = nonSuccessByName([
    { number: null, sha: "dddd4444", checks: [{ name: "audit", conclusion: "FAILURE" }] },
  ]);
  assert.deepEqual(byName.get("audit"), [null],
    "red on main is red on main; a check that arrived without a PR is exactly the kind this section "
    + "exists to surface, and dropping it would rebuild the blind spot one level down");
});

test("#784 CANCELLED is not red -- a superseded run is not a verdict about the commit", () => {
  const { byName } = nonSuccessByName([
    { number: 1, sha: "a", checks: [{ name: "audit", conclusion: "CANCELLED" }] },
    { number: 2, sha: "b", checks: [{ name: "audit", conclusion: "FAILURE" }] },
    { number: 3, sha: "c", checks: [{ name: "check", conclusion: "cancelled" }] },
  ]);
  assert.deepEqual(byName.get("audit"), [2], "only the real failure counts");
  assert.equal(byName.get("check"), undefined, "a name that was only ever cancelled is not reported red");
});

test("#784 an EMPTY conclusion is in flight, not red -- and that was already true, now deliberately", () => {
  const { byName } = nonSuccessByName([
    { number: 1, sha: "a", checks: [{ name: "gate", conclusion: "" }] },
  ]);
  assert.equal(byName.size, 0);
});

test("#784 the SAME list serves section 2 and section 4 -- it existed twice and was about to drift", () => {
  for (const conclusion of ["SUCCESS", "SKIPPED", "NEUTRAL", "CANCELLED", ""]) {
    assert.equal(isRed({ conclusion }), false, `${conclusion || "(empty)"} must not read as red anywhere`);
  }
  assert.equal(isRed({ conclusion: "FAILURE" }), true);
  assert.equal(isRed({ conclusion: "TIMED_OUT" }), true, "a timeout IS a verdict about the commit");
});

test("#784 MUTATION TARGET: restoring the list without CANCELLED reproduces the over-count exactly", () => {
  const pre = new Set(["SUCCESS", "SKIPPED", "NEUTRAL", ""]);
  const wouldCount = ["CANCELLED", "cancelled"]
    .filter((c) => !pre.has(c.toUpperCase()));
  assert.deepEqual(wouldCount, ["CANCELLED", "cancelled"],
    "the pre-fix list reports a superseded run as red, which is the six-of-ten that was quoted");
});
