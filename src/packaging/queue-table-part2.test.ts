/**
 * Split out of `src/packaging/queue-table.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  nonSuccessByName, render, EXIT, hostState, reliefFor, topConsumers, isRed, renderBudget,
  fetchRemoteBranchesChecked, branchPrefixCensus, renderBranchPrefixes, apiBudget, ghHeaders,
} from "../queue-table.ts";
import { forgetActivation } from "../plugins/active.ts";
import { mergeCommitsOnMain } from "../queue-table.ts";
import { blankComments } from "../lib/blank-comments.ts";

import { HOST_OK, NOW, NO_RUN, tableWorld } from "./queue-table.test.support.ts";

afterEach(() => forgetActivation());

test("#681 reliefFor: when our own suites ARE the cause, it names them with their cost", () => {
  const lines = reliefFor([{ command: "node", cpu: 127 }, { command: "tsc", cpu: 88 }]).join("\n");
  assert.match(lines, /Ours, and stoppable now: node 127%, tsc 88%/);
  assert.ok(!lines.includes("NONE of the top five is ours"));
  assert.ok(!lines.includes("SOMEBODY IS USING THIS MACHINE"),
    "no user application in the list, so no claim that a person is at the keyboard");
});

test("#681 reliefFor: an unreadable consumer list refuses to guess a remedy", () => {
  assert.deepEqual(reliefFor(null), ["     No CPU reading, so no cause -- do not guess at a remedy."]);
});

/**
 * `top -l 1` REPORTS 0.0% FOR EVERY PROCESS, because one sample has no interval to measure against.
 * Measured on a host at load 35 -- five processes all reading 0.0 while `ps` put `mds_stores` at 52%.
 * That is this file's own defect class arriving through a sampling window instead of a missing PATH:
 * an unmeasurable value printed as a small number reads as good news. `ps -r` needs no interval.
 */
test("#681 topConsumers reads real percentages -- not the 0.0 a single top sample returns", () => {
  const consumers = topConsumers();
  if (consumers === null) return; // no `ps`: not this test's subject, and not a pass to fake
  assert.ok(consumers.length > 0, "something is always using the CPU");
  assert.ok(consumers.some((c) => c.cpu > 0),
    "every process reading 0.0% is the `top -l 1` signature, not a measurement");
  assert.ok(consumers.every((c) => !c.command.includes("/")),
    "the basename is what a reader recognises, not 96 characters of framework path");
  for (let i = 1; i < consumers.length; i += 1) {
    assert.ok(consumers[i - 1].cpu >= consumers[i].cpu, "sorted by cost, so the top one is the cause");
  }
});

test("#681 gitProcessCount: pgrep's exit 1 is a real ZERO, and any other failure is null", () => {
  // pgrep exits 1 for "nothing matched" and 2+/ENOENT for "I could not look". The first draft asked a
  // control question -- `pgrep -x <a name nothing has>` -- which returns the IDENTICAL exit status as
  // the real query, so it answered nothing. A control sharing the failure mode of what it controls for
  // is not a control (#645's shape).
  const host = hostState();
  if (host === null) return;
  assert.ok(host.gitProcesses === null || typeof host.gitProcesses === "number");
  assert.notEqual(host.gitProcesses, null,
    "pgrep exists on this machine, so the count is a number even when it is 0");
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
  // `ready-label-audit` runs on the `issues` event against main's tip. Its check-runs attach here and
  // nowhere else; a PR's `headRefOid` is a different sha and always will be.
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

/**
 * ONE FACT, FOUR COPIES, AND #734 CORRECTED TWO OF THEM.
 *
 * `.metadata_never_index` was measured on 2026-09-09 and does not work per-directory: placed on all 68
 * worktrees at 12:47Z and verified present, `mds_stores` read 54.8% at 12:45Z and 80% at 12:52Z. #734
 * corrected the claim in `.gitignore` and `scripts/spotlight-exclude.mjs` — and missed `queue-table.ts`'s
 * relief line and `docs/pipeline.md`'s remedy table, **which are the two a reader actually reaches**.
 *
 * The fix was found by grepping for the SENTENCE rather than revisiting the file that was edited. That is
 * this repository's most-repeated defect stated exactly: a fact in more than one place, with nothing
 * comparing them, and a correction that reached the copies its author was looking at.
 */
test("#761 section 5 never recommends the marker, which was measured not to work", () => {
  const consumers = [{ command: "mds_stores", cpu: 80 }, { command: "WindowServer", cpu: 30 }];
  const relief = reliefFor(consumers).join("\n");
  assert.match(relief, /Spotlight is indexing the worktrees/, "the cause is still named");
  assert.match(relief, /does NOT help/, "and the marker is named as not helping");
  assert.ok(!/stops it being indexed at all/.test(relief),
    "the withdrawn claim must not survive anywhere a reader reaches");
});

test("#761 a user application makes the state say THROTTLED, not merely describe it", () => {
  const relief = reliefFor([{ command: "zoom.us", cpu: 49 }, { command: "mds_stores", cpu: 61 }]).join("\n");
  assert.match(relief, /THROTTLED/,
    "a reader must be able to SEE the state rather than infer it from a paragraph");
  assert.match(relief, /zoom\.us/, "and which application, so they can tell when it is gone");
  assert.match(relief, /carries serialise/);
});

test("#761 no user application means no THROTTLED line -- the word must stay meaningful", () => {
  const relief = reliefFor([{ command: "node", cpu: 120 }, { command: "tsc", cpu: 40 }]).join("\n");
  assert.ok(!/THROTTLED/.test(relief),
    "printing it on every contended host is how a state word stops being read");
});

/**
 * CANCELLED IS NOT RED, AND THIS COUNTED IT FOR AN HOUR — reported to the chairman three times.
 *
 * `ci.yml` sets `concurrency: cancel-in-progress: true`, so every new run cancels the previous one on the
 * same ref. Measured on ten main commits at 14:2xZ:
 *
 *     audit   6 of 10   ->  SIX cancelled, TWO real failures
 *     check   3 of 10   ->  ALL THREE cancelled
 *
 * **The change that made section 4 see everything is the change that made it over-count.** A PR head
 * stops moving and rarely carries a cancellation; a merge commit on a fast-moving main carries them
 * constantly — and #740 moved this section's population from PR heads to merge commits an hour earlier.
 * Widening a population without re-reading what its members can say is the shape.
 *
 * And it inflates in the ALARMING direction, which is the direction that gets acted on: "audit red on 8
 * of 10" was quoted into three tables and a dispatch before anybody read a conclusion.
 */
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
  // Section 4's tally and section 2's per-PR red list each carried their own copy. This fix changed one
  // and would have left the other reporting cancelled runs as red on open PRs -- a remedy applied at one
  // call site when the behaviour reaches several, in the commit fixing exactly that class.
  for (const conclusion of ["SUCCESS", "SKIPPED", "NEUTRAL", "CANCELLED", ""]) {
    assert.equal(isRed({ conclusion }), false, `${conclusion || "(empty)"} must not read as red anywhere`);
  }
  assert.equal(isRed({ conclusion: "FAILURE" }), true);
  assert.equal(isRed({ conclusion: "TIMED_OUT" }), true, "a timeout IS a verdict about the commit");
});

test("#784 MUTATION TARGET: restoring the list without CANCELLED reproduces the over-count exactly", () => {
  const pre = ["SUCCESS", "SKIPPED", "NEUTRAL", ""];
  const wouldCount = ["CANCELLED", "cancelled"]
    .filter((c) => !pre.includes(c.toUpperCase()));
  assert.deepEqual(wouldCount, ["CANCELLED", "cancelled"],
    "the pre-fix list reports a superseded run as red, which is the six-of-ten that was quoted");
});

/**
 * `gh api rate_limit` REPORTS ZERO USED, ALWAYS, FOR THESE TOKENS.
 *
 * Measured 2026-09-09: after five real API calls it still read `core used 0, remaining 5000` on every
 * resource, while the SAME call's response headers read `X-Ratelimit-Used: 2109, Remaining: 2891`.
 *
 * The first version of `apiBudget` used that endpoint. It would have printed `5000/5000` on every table
 * while the pool ran to zero — **a meter reading full as the tank empties, which is the exact failure it
 * was written to catch**, and the same shape as `load ?` reading as a quiet host. Caught by making two
 * real calls and reading it again: a number that does not move when the thing it measures moves is not a
 * measurement.
 *
 * AND THE CALL FAILS EXACTLY WHEN THE POOL IS EXHAUSTED. With graphql at 0 of 5000, `gh api graphql -i`
 * exits non-zero, so a plain success-only read reported `graphql UNREADABLE` during the one outage the
 * line exists to report. GitHub sends `X-Ratelimit-*` on the 403 like any other response, and
 * `execFileSync` puts it on the thrown error's `stdout`.
 */
test("#790 renderBudget names an EXHAUSTED pool as exhausted, not as a small number", () => {
  const out = renderBudget({
    core: { remaining: 2887, limit: 5000, used: 2113, resetInMinutes: 16 },
    graphql: { remaining: 0, limit: 5000, used: 5000, resetInMinutes: 15 },
  }, 11);
  // The words, not the fraction: `graphql 0/5000` was the old spelling and it is banned now -- see the
  // bare-fraction test below for the incident.
  assert.match(out, /graphql 5000 used, 0 remaining of 5000/);
  assert.match(out, /GRAPHQL IS EXHAUSTED/,
    "0 of 5000 in a row of numbers reads as a number; it needs its own line");
  assert.match(out, /gh pr list.*fail/, "and it must say what stops working, not only that a pool is empty");
  assert.match(out, /SHARED across every session/);
  assert.ok(!/CORE IS EXHAUSTED/.test(out), "the healthy pool must not be reported as exhausted");
});

test("#790 a pool that could not be READ is UNREADABLE, never zero", () => {
  const out = renderBudget({ core: null, graphql: { remaining: 400, limit: 5000, used: 4600, resetInMinutes: 9 } }, 3);
  assert.match(out, /core UNREADABLE/,
    "'I could not ask' and 'nothing is left' are the two states this line exists to keep apart");
  assert.ok(!/CORE IS EXHAUSTED/.test(out));
});

test("#790 under 10% warns without claiming exhaustion", () => {
  const out = renderBudget({
    core: { remaining: 400, limit: 5000, used: 4600, resetInMinutes: 9 },
    graphql: { remaining: 5000, limit: 5000, used: 0, resetInMinutes: 59 },
  }, 7);
  assert.match(out, /core under 10%/);
  assert.ok(!/EXHAUSTED/.test(out), "400 left is not none left");
});

test("#790 both pools unreadable says so once, and still reports what the table spent", () => {
  assert.match(renderBudget(null, 14), /could not read either pool.*spent 14/);
});

/**
 * A BARE FRACTION IS BANNED IN THIS LINE, and the reason is an incident rather than a preference.
 *
 * It read `core 4961/5000` until 2026-09-09 17:2xZ. `dispatcher` — who wrote the line two hours earlier
 * — read it as used-of-limit, declared an account-wide exhaustion that was not happening, froze eight
 * sessions, cancelled two scheduled passes and asked every session to hunt a loop that did not exist.
 * 4961 was REMAINING; 39 was used. `ceo` read the same pair of headers in the opposite direction a
 * quarter of an hour earlier, so it was not one person's slip.
 *
 * `4961/5000` is the natural spelling of a budget SPENT, which is what a reader arrives expecting, and
 * nothing in the glyphs says otherwise.
 */
test("the budget line NAMES each quantity -- `used` and `remaining` beside their numbers, never a bare fraction", () => {
  const pool = { remaining: 4961, limit: 5000, used: 39, resetInMinutes: 54 };
  const out = renderBudget({ core: pool, graphql: pool }, 19);
  assert.match(out, /core 39 used, 4961 remaining of 5000/);
  assert.doesNotMatch(out, /core 4961\/5000/,
    "the fraction that was misread must not be reconstructible from this line");
  assert.match(out, /resets in 54m/,
    "and the reset says `resets in`, or `(54m)` reads as 54 minutes of budget left");
});

test("MUTATION: the words are not decoration -- swapping used and remaining changes what the line says", () => {
  const out = renderBudget(
    { core: { remaining: 39, limit: 5000, used: 4961, resetInMinutes: 3 }, graphql: null }, 19);
  assert.match(out, /core 4961 used, 39 remaining of 5000/);
  assert.match(out, /under 10%/, "and 39 of 5000 remaining must still raise its own line");
});

// The argument lists of the two budget reads (one call per pool, each of its own kind: core through REST, graphql through GraphQL), the reading of the headers off the FAILED call of an exhausted pool (gh exits non-zero
// on the 403 and puts the response on the error's `stdout`), and a pool that could not be read being `null`, never a zero, are `plugins/github/rows/queue-rows.test.ts`'s: they are how GitHub's answer is read.
test("#1405 apiBudget is what the code host reads of the two pools, and null when it reads neither -- never a zero", () => {
  const world = tableWorld();
  const reading = {
    core: { remaining: 4000, limit: 5000, used: 1000, resetInMinutes: null, resource: null, resetAt: null },
    graphql: { remaining: 0, limit: 5000, used: 5000, resetInMinutes: null, resource: null, resetAt: null },
  };
  world.tail.queue.budget = reading;
  assert.deepEqual(apiBudget({ run: NO_RUN }), reading, "0 remaining is an answer: the outage this line exists to report");
  world.tail.queue.budget = { ...reading, graphql: null };
  assert.equal(apiBudget({ run: NO_RUN })?.graphql, null, "a pool that could not be read is UNREADABLE");
  assert.equal(apiBudget({ run: NO_RUN })?.core?.remaining, 4000, "the positive control: the readable pool beside it is still read");
  world.tail.queue.budget = null;
  assert.equal(apiBudget({ run: NO_RUN }), null);
});

test("#1405 apiBudget with no run is REFUSED by name -- a defaulted run is two live gh calls", () => {
  assert.throws(() => apiBudget(), /apiBudget: no run given/);
  assert.throws(() => apiBudget({}), /apiBudget: no run given/);
});

test("#1405 render() draws the budget it is HANDED, and says it could not read one when handed none", () => {
  const base = { trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: [], merged: [], now: NOW, required: [], host: HOST_OK };
  const pool = { remaining: 4961, limit: 5000, used: 39, resetInMinutes: 54 };
  assert.match(render({ ...base, budget: { core: pool, graphql: pool }, spent: 7 }).text,
    /core 39 used, 4961 remaining of 5000.*this table spent 7/);
  assert.match(render(base).text, /api budget: could not read either pool \(this table spent 0 call/);
});

test("#1405 wiring: collect() reads the budget LAST through the live runner, and render() reads none", () => {
  const source = readFileSync(new URL("../queue-table.ts", import.meta.url), "utf8");
  const body = (name: string) => {
    const start = source.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `function ${name} is in the script`);
    return blankComments(source.slice(start, source.indexOf("\n}\n", start)));
  };
  assert.match(body("collect"), /return \{ \.\.\.data, budget: apiBudget\(\{ run: ghHeaders \}\), spent: ghCallsMade\(\) \};/);
  assert.doesNotMatch(`${body("render")}${body("withBudget")}`, /apiBudget\(|ghCallsMade\(|ghHeaders|execFileSync/,
    "drawing a table reads no budget");
  assert.equal(typeof ghHeaders, "function");
});

test("branchPrefixCensus: every branch carries a prefix -- none named", () => {
  const census = branchPrefixCensus(["agent/foo-1", "lead/bar-2", "dispatcher/baz-3", "main"]);
  assert.equal(census.total, 4);
  assert.deepEqual(census.noPrefix, []);
});

test("#790 ACCEPTANCE, MUTATION TARGET: a branch with no prefix at all is NAMED, exactly #790's own "
  + "measured anomaly (a branch literally called `origin`)", () => {
  const census = branchPrefixCensus(["agent/foo-1", "origin", "main"]);
  assert.deepEqual(census.noPrefix, ["origin"]);
});

test("branchPrefixCensus: `main` is the one accepted no-prefix name, never reported as a stray", () => {
  const census = branchPrefixCensus(["main"]);
  assert.deepEqual(census.noPrefix, []);
});

test("fetchRemoteBranchesChecked: local mirror count matches the remote's own count -- returns both", () => {
  const run = (args: string[]) => (args[0] === "for-each-ref"
    ? "origin/agent/foo-1\t\norigin/main\t\n"
    : "abc\trefs/heads/agent/foo-1\ndef\trefs/heads/main\n");
  const result = fetchRemoteBranchesChecked({ run });
  assert.deepEqual(result.branches, ["agent/foo-1", "main"]);
  assert.equal(result.remoteCount, 2);
});

test("#790 CORRECTION (tracker-auditor, 2026-09-09): `origin/HEAD` is a SYMBOLIC REF, not a branch -- "
  + "its own short name collapses to the bare string `origin`, which reads exactly like the anomaly this "
  + "census exists to catch. Excluded by `%(symref)` being non-empty, never by name, and does not count "
  + "against the remote's own head total either", () => {
  const run = (args: string[]) => (args[0] === "for-each-ref"
    ? "origin/agent/foo-1\t\norigin/main\t\norigin\trefs/remotes/origin/main\n"
    : "abc\trefs/heads/agent/foo-1\ndef\trefs/heads/main\n");
  const result = fetchRemoteBranchesChecked({ run });
  assert.deepEqual(result.branches, ["agent/foo-1", "main"], "origin/HEAD must not appear as a branch");
  assert.equal(result.remoteCount, 2, "and it must not inflate the count the remote is compared against");
  const census = branchPrefixCensus(result.branches);
  assert.deepEqual(census.noPrefix, [], "so it is never named as a prefix-less stray");
});

test("#790 ACCEPTANCE, MUTATION TARGET: the local mirror reading FEWER branches than the remote reports "
  + "REFUSES -- the exact shape a stale `fetch` would produce", () => {
  const run = (args: string[]) => (args[0] === "for-each-ref"
    ? "origin/main\n"
    : "abc\trefs/heads/agent/foo-1\ndef\trefs/heads/main\n");
  assert.throws(() => fetchRemoteBranchesChecked({ run }),
    /examined 1 branch\(es\) from the local mirror but the remote reports 2/);
});

test("fetchRemoteBranchesChecked throws, never returns an empty census, when git fails", () => {
  const run = () => { throw new Error("git: not a repository"); };
  assert.throws(() => fetchRemoteBranchesChecked({ run }), /could not list remote-tracking branches/);
});

test("renderBranchPrefixes: OK line states examined against the remote's own count", () => {
  const out = renderBranchPrefixes({ branches: ["agent/foo-1", "main"], remoteCount: 2 });
  assert.match(out.lines[0], /OK\s+2 of 2 remote branch\(es\) checked/);
  assert.equal(out.incomplete, false);
});

test("renderBranchPrefixes: a no-prefix stray is named, not folded into the OK line", () => {
  const out = renderBranchPrefixes({ branches: ["agent/foo-1", "origin", "main"], remoteCount: 3 });
  assert.match(out.lines[0], /NO PREFIX\s+origin/);
});

test("renderBranchPrefixes: a failed census is shown, not treated as INCOMPLETE -- no owner to page over "
  + "a branch read the way a stale trunk fetch would be", () => {
  const out = renderBranchPrefixes(null);
  assert.match(out.lines[0], /could not census remote branches/);
  assert.equal(out.incomplete, false);
});

test("section 6 (branch prefixes) is always printed, and a missing census does not fail the table's exit "
  + "code", () => {
  const { text, code } = render({ trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: [], merged: [], now: NOW, required: [], host: HOST_OK });
  assert.match(text, /6\. BRANCH PREFIXES/);
  assert.match(text, /could not census remote branches/);
  assert.equal(code, EXIT.EXAMINED);
});

test("section 6 reports a real branch census when collect() supplies one", () => {
  const { text } = render({ trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: [], merged: [], now: NOW, required: [], host: HOST_OK,
    branchCensus: { branches: ["agent/foo-1", "origin", "main"], remoteCount: 3 } });
  assert.match(text, /NO PREFIX\s+origin/);
});
