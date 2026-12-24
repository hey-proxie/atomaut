// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none
/**
 * No `gh` is reached here: every case runs on the fake code host's world. An `Acceptance:` command may never use `gh`, because the acceptance job runs author-written commands under read-only, tracker-less credentials. What the real pulls API answers is not checked here; `npm run branches:stranded` checks it live. The four-hour threshold is safe because update-branch stopped PRs drifting unattended, so an old PR is genuinely abandoned rather than merely stale. A stale closure keeps its branch, since the work on it is rebuilt from the branch. A hand-written fixture row is not evidence of what the queue does, so `_source` must say whether each row is recorded or why it is constructed.
 */
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync as rawExecFileSync } from "node:child_process";
import {
  fetchPushedBranches, fetchAllPRHeadRefs, fetchOpenPRs, branchesWithNoPR, aheadCount, strandedCandidates,
  PR_LIST_LIMIT, PR_PAGE_SIZE, MAX_PR_PAGES } from "../worktree/stranded-branches.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { fakePull } from "../plugins/fakes/code-host-pulls.ts";
import { BRANCHES, currentHost, RECORDED_AHEAD, recordedRun, resetHost, runCli, seedPulls, withFixtureRepo, world } from "./stranded-branches-fixture.ts";

beforeEach(resetHost);
afterEach(() => forgetActivation());

test("CONTRACT: real git and the recording give this module the SAME answers", () => {
  withFixtureRepo(({ root }) => {
    const realRun = (cmd: string, args: string[]) =>
      rawExecFileSync(cmd, args, { cwd: root, env: sandboxGitEnv(), encoding: "utf8" });
    assert.deepEqual(fetchPushedBranches({ run: recordedRun }).sort(),
      fetchPushedBranches({ run: realRun }).sort(),
      "the recorded for-each-ref output has drifted from what git prints -- every fake below is now stale");
    for (const branch of Object.keys(RECORDED_AHEAD)) {
      assert.equal(aheadCount(branch, { run: recordedRun }), aheadCount(branch, { run: realRun }),
        `the recorded ahead-count for ${branch} has drifted`);
    }
  });
});

test("fetchPushedBranches lists agent/* and lead/* branches, origin/ prefix stripped, main excluded", () => {
  const branches = fetchPushedBranches({ run: recordedRun });
  assert.deepEqual(branches.sort(), [BRANCHES.empty, BRANCHES.squash, BRANCHES.stranded].sort());
  assert.ok(!branches.includes("main"), "main itself must never be reported as a pushed feature branch");
});

test("MUTATION: git itself failing is a thrown error, never an empty (= nothing-pushed-reading) list", () => {
  const run = () => { throw new Error("git: not a repository"); };
  assert.throws(() => fetchPushedBranches({ run }), /could not list pushed branches/);
});

test("fetchAllPRHeadRefs reads the head refs of the pull requests the code host holds into a Set", () => {
  fakePull(world(), 1, { headRefName: "agent/x" });
  fakePull(world(), 2, { headRefName: "lead/y" });
  const { refs, calls, prs } = fetchAllPRHeadRefs();
  assert.ok(refs.has("agent/x"));
  assert.ok(refs.has("lead/y"));
  assert.equal(refs.size, 2);
  assert.equal(calls, 1, "the cost is REPORTED, not inferred by the caller from the count");
  assert.equal(prs, 2);
});

test("a pull request in ANY state has a head ref: open, merged and closed alike are the branch's PR", () => {
  fakePull(world(), 1, { headRefName: "agent/open" });
  fakePull(world(), 2, { headRefName: "agent/merged", merged: true, mergedAt: "2026-09-09T10:00:00Z" });
  fakePull(world(), 3, { headRefName: "agent/closed", closedAt: "2026-09-09T11:00:00Z" });
  assert.deepEqual([...fetchAllPRHeadRefs().refs].sort(), ["agent/closed", "agent/merged", "agent/open"]);
});

test("ROWS AND REFS ARE DIFFERENT NUMBERS -- a branch reused across two PRs is two rows, one ref", () => {
  fakePull(world(), 1, { headRefName: "agent/x" });
  fakePull(world(), 2, { headRefName: "agent/x" });
  fakePull(world(), 3, { headRefName: "lead/y" });
  const { refs, prs } = fetchAllPRHeadRefs();
  assert.equal(prs, 3, "PRs counted as rows");
  assert.equal(refs.size, 2, "head refs collapsed");
});

test("PAGINATES TO THE END: a full page is followed by another request, and a short page ends the walk", () => {
  seedPulls(2 * PR_PAGE_SIZE + 2);
  const { refs, calls } = fetchAllPRHeadRefs();
  assert.equal(refs.size, 202, "402-PR-shaped walk: two full pages and a short one");
  assert.equal(calls, 3);
});

test("CONTROL: an exactly-full LAST page costs one more call and terminates, rather than being guessed at", () => {
  seedPulls(PR_PAGE_SIZE);
  const { refs, calls } = fetchAllPRHeadRefs();
  assert.equal(refs.size, PR_PAGE_SIZE);
  assert.equal(calls, 2, "asking again costs one call and answers definitely; guessing costs the audit");
});

test("MUTATION (#321, moved not deleted): a walk still receiving full pages at the runaway bound REFUSES", () => {
  seedPulls(MAX_PR_PAGES * PR_PAGE_SIZE + 500);
  assert.throws(() => fetchAllPRHeadRefs(),
    /still receiving full pages after \d+ of \d+ -- refusing to guess/);
});

test("MUTATION: the code host failing is a thrown error, never an empty Set -- that would OVER-report every pushed branch as stranded", () => {
  world().failures.set("pullHeadRefsPageOf", new Error("gh: authentication required"));
  assert.throws(() => fetchAllPRHeadRefs(), /could not list PRs/);
});

test("MUTATION: a page failing PART WAY THROUGH the walk is refused, never the pages already collected", () => {
  seedPulls(PR_PAGE_SIZE + 1);
  let asked = 0;
  const base = currentHost().rows!;
  substituteCodeHost({ ...currentHost(), rows: { ...base, pullHeadRefsPageOf: (request) => {
    asked += 1;
    if (asked === 2) throw new Error("gh: HTTP 403 rate limit exceeded");
    return base.pullHeadRefsPageOf(request);
  } } });
  assert.throws(() => fetchAllPRHeadRefs(), /page 2.*refusing to guess/s,
    "a partial walk is CANNOT-ASK; returning page 1's refs would manufacture stranded branches from "
    + "every PR on the pages never read");
});

test("MUTATION: a page the code host cannot read is a thrown error carrying its words, never a silent empty Set", () => {
  seedPulls(3);
  for (const words of ["gh's PR list (page 1) was not JSON -- refusing to guess. First 200 chars: not json at all", "gh's PR list (page 1) was not an array -- refusing to guess. Got: {}", "PR entry 0 on page 1 has no head ref -- refusing to guess. Got: {\"ref\":null}"]) {
    world().tail.pullwork.unreadablePages.set(1, words);
    assert.throws(() => fetchAllPRHeadRefs(), (error: Error) => error.message === `stranded-branches: ${words}`);
  }
});

test("CONTROL: genuinely zero PRs anywhere is accepted as a real, empty Set", () => {
  const { refs, calls } = fetchAllPRHeadRefs();
  assert.equal(refs.size, 0);
  assert.equal(calls, 1);
});

test("MUTATION (#321): fetchOpenPRs landing EXACTLY at the limit is refused, not read as 'a lot of open PRs'", () => {
  seedPulls(PR_LIST_LIMIT);
  assert.throws(() => fetchOpenPRs(), /exactly \d+ OPEN PRs.*cannot tell whether/s);
});

test("CONTROL: one open PR short of the limit is a real, trustworthy count -- the guard must not fire early", () => {
  seedPulls(PR_LIST_LIMIT - 1);
  assert.equal(fetchOpenPRs().length, PR_LIST_LIMIT - 1);
});

test("fetchOpenPRs lists only the OPEN pull requests: a merged and a closed one are not swept", () => {
  fakePull(world(), 1, { headRefName: "agent/open" });
  fakePull(world(), 2, { headRefName: "agent/merged", merged: true, mergedAt: "2026-09-09T10:00:00Z" });
  fakePull(world(), 3, { headRefName: "agent/closed", closedAt: "2026-09-09T11:00:00Z" });
  assert.deepEqual(fetchOpenPRs().map((pr) => pr.headRefName), ["agent/open"]);
});

test("branchesWithNoPR keeps only branches absent from the PR head-ref set", () => {
  const pushed = ["agent/a", "agent/b", "lead/c"];
  const prHeadRefs = new Set(["agent/a"]);
  assert.deepEqual(branchesWithNoPR(pushed, prHeadRefs), ["agent/b", "lead/c"]);
});

test("branchesWithNoPR: a branch with ANY PR state (open, closed, merged) is excluded -- the caller decides which states go into the Set, this function only subtracts", () => {
  const pushed = ["agent/squash-merged"];
  const prHeadRefs = new Set(["agent/squash-merged"]);
  assert.deepEqual(branchesWithNoPR(pushed, prHeadRefs), []);
});

test("aheadCount reads commits ahead of main for a genuinely stranded branch", () => {
  assert.equal(aheadCount(BRANCHES.stranded, { run: recordedRun }), 1);
});

test("aheadCount reads ZERO for a pushed branch whose tip already equals main's", () => {
  assert.equal(aheadCount(BRANCHES.empty, { run: recordedRun }), 0);
});

test("MUTATION: aheadCount throws rather than guessing when git cannot answer", () => {
  const run = () => { throw new Error("git: unknown revision"); };
  assert.throws(() => aheadCount("agent/does-not-exist", { run }), /could not compute how far/);
});

test("strandedCandidates keeps only branches with a POSITIVE ahead-count", () => {
  const noPR = ["agent/stranded", "agent/empty"];
  const counts = new Map([["agent/stranded", 3], ["agent/empty", 0]]);
  assert.deepEqual(strandedCandidates(noPR, counts), [{ branch: "agent/stranded", aheadCount: 3 }]);
});

test("strandedCandidates treats a missing map entry as zero, not as a crash", () => {
  const noPR = ["agent/never-looked-up"];
  const counts = new Map();
  assert.deepEqual(strandedCandidates(noPR, counts), []);
});

test("THE TWO-STAGE FILTER: a squash-merged branch is excluded by stage 1, before stage 2's rev-list-count would have wrongly flagged it", () => {
  withFixtureRepo(({ root, strandedBranch, emptyBranch, squashBranch }) => {
    const run = (cmd: string, args: string[]) => rawExecFileSync(cmd, args, { cwd: root, env: sandboxGitEnv(), encoding: "utf8" });
    const pushed = fetchPushedBranches({ run });
    const prHeadRefs = new Set([squashBranch]);
    const noPR = branchesWithNoPR(pushed, prHeadRefs);
    assert.ok(!noPR.includes(squashBranch), "a branch with a PR of ANY state must never reach stage 2");
    assert.ok(noPR.includes(strandedBranch));
    assert.ok(noPR.includes(emptyBranch));

    const counts = new Map(noPR.map((b) => [b, aheadCount(b, { run })]));
    const candidates = strandedCandidates(noPR, counts);
    assert.deepEqual(candidates.map((c) => c.branch), [strandedBranch],
      "the empty-tip branch and the squash-merged branch must both be absent -- only genuinely ahead, PR-less work is a candidate");
  });
});

test("the CLI exits 2, CANNOT ASK, when the code host cannot list PRs -- never a clean sweep over an unread board", () => {
  withFixtureRepo(({ root }) => {
    world().failures.set("pullHeadRefsPageOf", new Error("stub: no GitHub here"));
    const cli = runCli(root);
    assert.equal(cli.status, 2, cli.stderr);
    assert.match(cli.stderr, /COULD NOT AUDIT: stranded-branches: could not list PRs .*\(page 1\)/);
    assert.match(cli.stderr, /stub: no GitHub here/, "with the code host's own words");
  });
});

test("the CLI exits 1 and NAMES the one branch that is ahead of main with no PR ever opened", () => {
  withFixtureRepo(({ root, strandedBranch, emptyBranch, squashBranch }) => {
    fakePull(world(), 1, { headRefName: squashBranch, merged: true, mergedAt: "2026-09-09T10:00:00Z" });
    const cli = runCli(root);
    assert.deepEqual(cli.pages, [1], "one short page is the end of the walk");
    assert.equal(cli.status, 1, cli.stderr);
    assert.match(cli.stdout, /PR listing: 1 PR\(s\), 1 distinct head ref\(s\), over 1 REST call\(s\)/);
    assert.match(cli.stdout, new RegExp(`^CANDIDATE  ${strandedBranch}  \\+1 commit\\(s\\) ahead of main`, "m"));
    assert.doesNotMatch(cli.stdout, new RegExp(`CANDIDATE  (${emptyBranch}|${squashBranch})`),
      "the empty-tip branch and the branch with a PR are never candidates");
  });
});

test("the CLI exits 0 when every pushed branch has a PR or nothing main lacks", () => {
  withFixtureRepo(({ root, strandedBranch, squashBranch }) => {
    fakePull(world(), 1, { headRefName: squashBranch, merged: true, mergedAt: "2026-09-09T10:00:00Z" });
    fakePull(world(), 2, { headRefName: strandedBranch });
    const cli = runCli(root);
    assert.deepEqual(cli.pages, [1]);
    assert.equal(cli.status, 0, cli.stderr);
    assert.match(cli.stdout, /^OK {2}3 pushed branch\(es\) examined, none are stranded-branch candidates/m);
  });
});
