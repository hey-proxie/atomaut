// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none
/**
 * No `gh` is reached here: every case runs on the fake code host's world. An `Acceptance:` command may never use `gh`, because the acceptance job runs author-written commands under read-only, tracker-less credentials. What the real pulls API answers is not checked here; `npm run branches:stranded` checks it live. The four-hour threshold is safe because update-branch stopped PRs drifting unattended, so an old PR is genuinely abandoned rather than merely stale. A stale closure keeps its branch, since the work on it is rebuilt from the branch. A hand-written fixture row is not evidence of what the queue does, so `_source` must say whether each row is recorded or why it is constructed.
 */
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, execFileSync as rawExecFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, realpathSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import {
  fetchPushedBranches, fetchAllPRHeadRefs, fetchOpenPRs, branchesWithNoPR, aheadCount, strandedCandidates,
  PR_LIST_LIMIT, PR_PAGE_SIZE, MAX_PR_PAGES, decideForPR, staleClosureComment, sweepPullRequests, prForDecision,
  EXIT, main as strandedMain } from "../stranded-branches.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakePull } from "../plugins/fakes/code-host-pulls.ts";

/** The fake code host in place, with its world: the pull requests the cases below seed are what the tool's reads of GitHub answer. */
let host = createFakeCodeHost();
beforeEach(() => { host = createFakeCodeHost(); substituteCodeHost(host); });
afterEach(() => forgetActivation());
const world = () => host.rowsWorld;
/**
 * Seeds `count` pull requests, oldest first, each from `agent/x<offset + i>`; `over` is laid on each.
 * @param count how many pull requests to seed
 * @param offset the number the first one starts from
 * @param over the fields laid on each, given its index
 */
function seedPulls(count: number, offset = 0, over: (index: number) => Parameters<typeof fakePull>[2] = () => ({})) {
  for (let i = 0; i < count; i += 1) fakePull(world(), offset + i + 1, { headRefName: `agent/x${offset + i}`, createdAt: new Date(Date.UTC(2026, 8, 1) + (offset + i) * 1000).toISOString(), ...over(offset + i) });
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env: sandboxGitEnv(), encoding: "utf8" });

/**
 * Builds a real repository with a bare remote as `origin`, since `for-each-ref` on `refs/remotes/origin/*` needs a real remote-tracking namespace, which a purely local repo lacks.
 */
function buildFixtureRepo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "a11y-stranded-fixture-")));
  git(root, "init", "--quiet", "-b", "main");
  git(root, "config", "user.email", "t@example.invalid");
  git(root, "config", "user.name", "Fixture");
  writeFileSync(join(root, "base.txt"), "base\n");
  git(root, "add", "base.txt");
  git(root, "commit", "-q", "-m", "base");
  const baseSha = git(root, "rev-parse", "HEAD").trim();

  const bareRoot = realpathSync(mkdtempSync(join(tmpdir(), "a11y-stranded-bare-")));
  git(bareRoot, "init", "--quiet", "--bare", "-b", "main");
  git(root, "remote", "add", "origin", bareRoot);
  git(root, "push", "-q", "origin", "main");

  const strandedBranch = "agent/no-pr-stranded";
  pushedWork(root, baseSha, { branch: strandedBranch, file: "stranded.txt", text: "genuinely stranded work\n", message: "work nobody proposed" });

  const emptyBranch = "agent/no-pr-empty";
  git(root, "checkout", "-q", "-b", emptyBranch, baseSha);
  git(root, "push", "-q", "origin", emptyBranch);

  const squashBranch = "agent/squash-merged";
  pushedWork(root, baseSha, { branch: squashBranch, file: "squashed.txt", text: "landed via a real PR, squash-merged\n", message: "will get a PR in the mocked run()" });

  git(root, "checkout", "-q", "main");
  git(root, "fetch", "-q", "origin");
  return { root, bareRoot, strandedBranch, emptyBranch, squashBranch };
}

/**
 * Cuts `branch` at `baseSha`, commits `file` on it and pushes it to origin.
 * @param root the fixture repository's directory
 * @param baseSha the commit the branch is cut from
 * @param spec the branch to push and the one commit it gets
 * @param spec.branch the branch's name
 * @param spec.file the file the commit writes
 * @param spec.text what the file is written with
 * @param spec.message the commit message
 */
function pushedWork(root: string, baseSha: string, spec: { branch: string, file: string, text: string, message: string }): void {
  git(root, "checkout", "-q", "-b", spec.branch, baseSha);
  writeFileSync(join(root, spec.file), spec.text);
  git(root, "add", spec.file);
  git(root, "commit", "-q", "-m", spec.message);
  git(root, "push", "-q", "origin", spec.branch);
}

function cleanup(root: string, bareRoot: string) {
  rmSync(root, { recursive: true, force: true });
  rmSync(bareRoot, { recursive: true, force: true });
}

const BRANCHES = { stranded: "agent/no-pr-stranded", empty: "agent/no-pr-empty", squash: "agent/squash-merged" };

/**
 * What the module's own `for-each-ref` prints for that topology. Its pattern names only the `agent` and `lead` refs, so `origin/HEAD` and `main` never appear and the parsing has nothing to exclude.
 */
const RECORDED_FOR_EACH_REF = `origin/${BRANCHES.empty}\norigin/${BRANCHES.stranded}\n`
  + `origin/${BRANCHES.squash}\n`;

/**
 * Exactly what `git rev-list --count origin/main..origin/<branch>` prints, per branch. Squash merges leave `rev-list --count` ahead of main, so a commit count alone cannot find stranded work.
 */
const RECORDED_AHEAD: Record<string, string> =
  { [BRANCHES.stranded]: "1\n", [BRANCHES.empty]: "0\n", [BRANCHES.squash]: "1\n" };

/**
 * A `run` that answers from the recording instead of spawning git. It refuses anything unrecorded rather than returning "", since an unknown command answering empty is how a mocked seam silently stops testing. The recording is pinned by the CONTRACT test, which runs the module against real git, so a drifted ref fails there.
 * @param cmd the program the module would run
 * @param args the arguments it runs the program with
 */
function recordedRun(cmd: string, args: string[]): string {
  if (cmd === "git" && args[0] === "for-each-ref") return RECORDED_FOR_EACH_REF;
  if (cmd === "git" && args[0] === "rev-list") {
    const branch = String(args[args.length - 1]).replace("origin/main..origin/", "");
    const out = RECORDED_AHEAD[branch];
    if (out === undefined) throw new Error(`recordedRun: no recording for rev-list of ${branch}`);
    return out;
  }
  throw new Error(`recordedRun: no recording for ${cmd} ${args.join(" ")}`);
}

test("CONTRACT: real git and the recording give this module the SAME answers", () => {
  const { root, bareRoot } = buildFixtureRepo();
  try {
    const realRun = (cmd: string, args: string[]) =>
      rawExecFileSync(cmd, args, { cwd: root, env: sandboxGitEnv(), encoding: "utf8" });
    assert.deepEqual(fetchPushedBranches({ run: recordedRun }).sort(),
      fetchPushedBranches({ run: realRun }).sort(),
      "the recorded for-each-ref output has drifted from what git prints -- every fake below is now stale");
    for (const branch of Object.keys(RECORDED_AHEAD)) {
      assert.equal(aheadCount(branch, { run: recordedRun }), aheadCount(branch, { run: realRun }),
        `the recorded ahead-count for ${branch} has drifted`);
    }
  } finally { cleanup(root, bareRoot); }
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
  const base = host.rows!;
  substituteCodeHost({ ...host, rows: { ...base, pullHeadRefsPageOf: (request) => {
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
  const { root, bareRoot, strandedBranch, emptyBranch, squashBranch } = buildFixtureRepo();
  try {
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
  } finally { cleanup(root, bareRoot); }
});

const SCRIPT = fileURLToPath(new URL("../stranded-branches.ts", import.meta.url));

/**
 * `main` over the fixture repo's git, with what it printed on each stream and the pages of pull requests it asked the code host for.
 * @param cwd the directory `main` runs its git in
 */
function runCli(cwd: string) {
  const out: string[] = [];
  const err: string[] = [];
  const pages: number[] = [];
  const base = host.rows!;
  substituteCodeHost({ ...host, rows: { ...base, pullHeadRefsPageOf: (request) => { pages.push(request.page); return base.pullHeadRefsPageOf(request); } } });
  const run = (cmd: string, args: string[]) => rawExecFileSync(cmd, args, { cwd, env: sandboxGitEnv(), encoding: "utf8" });
  const status = strandedMain([], { run, out: (line) => { out.push(line); }, err: (line) => { err.push(line); } });
  return { status, stdout: out.join(""), stderr: err.join(""), pages };
}

test("the CLI exits 2, CANNOT ASK, when the code host cannot list PRs -- never a clean sweep over an unread board", () => {
  const { root, bareRoot } = buildFixtureRepo();
  try {
    world().failures.set("pullHeadRefsPageOf", new Error("stub: no GitHub here"));
    const cli = runCli(root);
    assert.equal(cli.status, 2, cli.stderr);
    assert.match(cli.stderr, /COULD NOT AUDIT: stranded-branches: could not list PRs .*\(page 1\)/);
    assert.match(cli.stderr, /stub: no GitHub here/, "with the code host's own words");
  } finally { cleanup(root, bareRoot); }
});

test("the CLI exits 1 and NAMES the one branch that is ahead of main with no PR ever opened", () => {
  const { root, bareRoot, strandedBranch, emptyBranch, squashBranch } = buildFixtureRepo();
  try {
    fakePull(world(), 1, { headRefName: squashBranch, merged: true, mergedAt: "2026-09-09T10:00:00Z" });
    const cli = runCli(root);
    assert.deepEqual(cli.pages, [1], "one short page is the end of the walk");
    assert.equal(cli.status, 1, cli.stderr);
    assert.match(cli.stdout, /PR listing: 1 PR\(s\), 1 distinct head ref\(s\), over 1 REST call\(s\)/);
    assert.match(cli.stdout, new RegExp(`^CANDIDATE  ${strandedBranch}  \\+1 commit\\(s\\) ahead of main`, "m"));
    assert.doesNotMatch(cli.stdout, new RegExp(`CANDIDATE  (${emptyBranch}|${squashBranch})`),
      "the empty-tip branch and the branch with a PR are never candidates");
  } finally { cleanup(root, bareRoot); }
});

test("the CLI exits 0 when every pushed branch has a PR or nothing main lacks", () => {
  const { root, bareRoot, strandedBranch, squashBranch } = buildFixtureRepo();
  try {
    fakePull(world(), 1, { headRefName: squashBranch, merged: true, mergedAt: "2026-09-09T10:00:00Z" });
    fakePull(world(), 2, { headRefName: strandedBranch });
    const cli = runCli(root);
    assert.deepEqual(cli.pages, [1]);
    assert.equal(cli.status, 0, cli.stderr);
    assert.match(cli.stdout, /^OK {2}3 pushed branch\(es\) examined, none are stranded-branch candidates/m);
  } finally { cleanup(root, bareRoot); }
});

test("THE BOUNDARY: 3h59m is spared and 4h01m is closed — the row's own mutation", () => {
  const spared = decideForPR({ number: 1, ageHours: 3 + 59 / 60 }, { maxAgeHours: 4 });
  const closed = decideForPR({ number: 2, ageHours: 4 + 1 / 60 }, { maxAgeHours: 4 });
  assert.equal(spared.action, "keep");
  assert.equal(closed.action, "close");
  assert.match(spared.why, /3h59m/);
  assert.match(closed.why, /4h01m/);
});

test("A DRAFT IS NEVER CLOSED BY THE CLOCK — it was never offered for merge", () => {
  const decision = decideForPR({ number: 3, ageHours: 30, isDraft: true }, { maxAgeHours: 4 });
  assert.equal(decision.action, "keep");
  assert.match(decision.why, /draft/);
});

test("`blocked` OUTRANKS THE CLOCK — a person refused it, and a sweep does not overrule a person", () => {
  const decision = decideForPR({ number: 4, ageHours: 30, labels: ["blocked"] }, { maxAgeHours: 4 });
  assert.equal(decision.action, "keep", "the auto-arm sweep already skips `blocked` for this reason; a sweep "
    + "that closes must honour it at least as strictly as one that merely arms");
});

test("GREEN AND BEHIND IS THE TRAIN'S, waiting its turn — B3's interaction, decided here", () => {
  const queued = decideForPR({ number: 5, ageHours: 9, checksGreen: true, behind: 12 }, { maxAgeHours: 4 });
  assert.equal(queued.action, "keep");
  assert.match(queued.why, /waiting its turn/);
  const abandoned = decideForPR({ number: 6, ageHours: 9, checksGreen: false, behind: 12 }, { maxAgeHours: 4 });
  assert.equal(abandoned.action, "close");
});

test("THE CLOSURE COMMENT SAYS STALE, NAMES THE BRANCH, AND SAYS IT IS KEPT", () => {
  const comment = staleClosureComment({ number: 7, headRefName: "agent/example-row" }, "9h00m old");
  assert.match(comment, /STALE by the lifetime sweep, not rejected/);
  assert.match(comment, /agent\/example-row/, "the comment must name the branch somebody has to rebuild from");
  assert.match(comment, /is kept/);
  assert.doesNotMatch(comment, /reject(ed|ing) (this|the) work/i);
});

/**
 * The sweep's clock. `seedStale` makes stale open pull requests 10 hours older than it, with nothing waiting on them.
 */
const SWEEP_NOW = new Date("2026-09-08T10:00:00Z");
const seedStale = (numbers: number[]) => numbers.forEach((number) => fakePull(world(), number, { headRefName: `agent/old-${number}`, createdAt: "2026-09-08T00:00:00Z", mergeStateStatus: "DIRTY" }));

test("THE SWEEP IS DRY BY DEFAULT — closing is a thing somebody types", () => {
  seedStale([9]);
  const closing = sweepPullRequests({ now: SWEEP_NOW });
  assert.equal(closing.length, 1, "a 10h-old PR nothing is waiting on is past the line");
  assert.deepEqual(world().calls, [], "dry by default: one listing, and no close and no comment");
  assert.equal(world().pulls.get(9)?.closedAt ?? null, null, "nothing may be closed without --close");
  assert.deepEqual(world().pulls.get(9)?.comments, []);
});

test("WITH --close IT COMMENTS FIRST, CLOSES SECOND, AND LEAVES THE BRANCH TO THE PLUGIN'S `pr close` (no --delete-branch: plugins/github/rows/pullwork-rows.test.ts)", () => {
  seedStale([9]);
  sweepPullRequests({ now: SWEEP_NOW, close: true });
  assert.deepEqual(world().calls, ["commentOnCheckoutPull #9", "closeCheckoutPull #9"],
    "the comment must land BEFORE the close, or a reader finds a closed PR with no explanation");
  const stale = prForDecision({ number: 9, headRefName: "agent/old-9", createdAt: "2026-09-08T00:00:00Z", isDraft: false, labels: [], mergeStateStatus: "DIRTY" }, SWEEP_NOW);
  assert.deepEqual(world().pulls.get(9)?.comments, [staleClosureComment(stale, decideForPR(stale, { maxAgeHours: 4 }).why)], "the comment says it is stale, why, and that the branch is kept");
  assert.notEqual(world().pulls.get(9)?.closedAt ?? null, null, "and the pull request is closed");
});

test("checksGreen is NOT read from statusCheckRollup — that field unions superseded runs", () => {
  const now = new Date("2026-09-08T10:00:00Z");
  const behind = prForDecision({ number: 1, headRefName: "b", createdAt: "2026-09-08T00:00:00Z",
    isDraft: false, labels: [], mergeStateStatus: "BEHIND" }, now);
  assert.equal(behind.checksGreen, true);
  assert.equal(decideForPR(behind, { maxAgeHours: 4 }).action, "keep");
  const dirty = prForDecision({ number: 2, headRefName: "d", createdAt: "2026-09-08T00:00:00Z",
    isDraft: false, labels: [], mergeStateStatus: "DIRTY" }, now);
  assert.equal(dirty.checksGreen, false, "DIRTY is the PR's own problem; the train will not touch it");
});

test("THE FIXTURE: every decision, against recorded gh output committed beside this test", () => {
  const fixture = JSON.parse(readFileSync(
    fileURLToPath(new URL("./fixtures/open-prs-lifetime.json", import.meta.url)), "utf8"));
  const now = new Date(fixture._now);
  const decided = new Map<number, ReturnType<typeof decideForPR>>(fixture.prs
    .map((pr: { number: number }) => [pr.number, decideForPR(prForDecision(pr, now), { maxAgeHours: 4 })]));

  assert.equal(decided.size, 8, "the fixture must carry all eight rows");

  assert.equal(decided.get(901)?.action, "keep", "3h59m is under the line");
  assert.equal(decided.get(902)?.action, "close", "4h01m is over it");
  assert.equal(decided.get(903)?.action, "keep", "a 30h draft was never offered for merge");
  assert.equal(decided.get(904)?.action, "keep", "a person labelled it `blocked`; a clock does not overrule that");
  assert.equal(decided.get(905)?.action, "keep", "green and behind is the train's, waiting its turn");
  assert.equal(decided.get(906)?.action, "close", "25h and DIRTY -- nothing is coming for it (#172's shape)");
  assert.equal(decided.get(486)?.action, "keep");
  assert.equal(decided.get(485)?.action, "keep");
});

test("the fixture says which rows are RECORDED and which are CONSTRUCTED", () => {
  const fixture = JSON.parse(readFileSync(
    fileURLToPath(new URL("./fixtures/open-prs-lifetime.json", import.meta.url)), "utf8"));
  for (const pr of fixture.prs) {
    const source = String(pr._source ?? "");
    const classified = source === "recorded"
      || (source.startsWith("constructed") && source.length > "constructed — ".length + 10);
    assert.ok(classified,
      `PR ${pr.number}'s _source is ${JSON.stringify(source)} -- it must be exactly "recorded", or `
      + "\"constructed — <why this case is not in the live queue>\"");
  }
  assert.ok(fixture.prs.some((pr: { _source: string }) => pr._source === "recorded"),
    "at least one row must be real recorded output, or this is a hand-written set wearing a fixture's name");
  assert.match(fixture._recordedAt, /^\d{4}-\d{2}-\d{2}T/, "a recording without a date cannot be aged");
});

const FIRST_PR = 9;
const SECOND_PR = 10;

/**
 * `main --close` over two stale PRs; the one call that throws is named `"<verb> <number>"` (`list`, `comment 9`, `close 10`), or none. A throw that escaped `main` would exit 1, the code for candidates, so the failure is caught and given its own exit code.
 * @param failAt the call that throws, named as above, or null when none does
 */
function driveClose(failAt: string | null) {
  host = createFakeCodeHost();
  substituteCodeHost(host);
  seedStale([FIRST_PR, SECOND_PR]);
  const calls: string[] = [];
  const errs: string[] = [];
  let code: number | undefined;
  let thrown: unknown = null;
  if (failAt === "list") world().failures.set("openPullsForSweep", new Error("Command failed: gh pr list"));
  calls.push("list");
  world().tail.pullwork.onWrite = (line) => {
    const call = line.replace("commentOnCheckoutPull #", "comment ").replace("closeCheckoutPull #", "close ");
    calls.push(call);
    if (call === failAt) throw new Error(`Command failed: gh pr ${call}`);
  };
  try {
    code = strandedMain(["--close"], { out: () => {}, err: (line: string) => { errs.push(line); } });
  } catch (error) {
    thrown = error;
  }
  return { code, thrown, calls, errs };
}

test("#1480 ACCEPTANCE: a close that FAILS after its comment landed exits LANDED_THEN_FAILED, naming what closed and what is still open", () => {
  const driven = driveClose("close 10");
  assert.equal(driven.thrown, null, "the failure is caught, never left to Node's uncaught-throw exit");
  assert.equal(driven.code, EXIT.LANDED_THEN_FAILED);
  assert.ok(![EXIT.OK, EXIT.CANDIDATES, EXIT.CANNOT_ASK].includes(EXIT.LANDED_THEN_FAILED), "a code no other outcome uses");
  assert.deepEqual(driven.calls, ["list", "comment 9", "close 9", "comment 10", "close 10"]);
  assert.equal(driven.errs.length, 1, "one report");
  assert.match(driven.errs[0], /^LANDED, THEN FAILED: `gh pr close 10` failed/);
  assert.match(driven.errs[0], /Closed with a comment, branch kept: #9\./, "it names the PR that closed");
  assert.match(driven.errs[0], /#10 has its closure comment but is still OPEN\. Run only `gh pr close 10`/,
    "and the one command that finishes the job without a second comment");
  assert.match(driven.errs[0], /Command failed: gh pr close 10/, "with the failure's own message");
});

test("#1480: a COMMENT that fails after an earlier close exits LANDED_THEN_FAILED and says re-running --close is safe", () => {
  const driven = driveClose("comment 10");
  assert.equal(driven.thrown, null);
  assert.equal(driven.code, EXIT.LANDED_THEN_FAILED);
  assert.deepEqual(driven.calls, ["list", "comment 9", "close 9", "comment 10"], "no PR is closed without its comment");
  assert.match(driven.errs[0], /branch kept: #9\. Nothing was written to #10\. Re-running --close once the cause below is gone is safe/);
});

test("#1480: the FIRST close failing exits LANDED_THEN_FAILED too -- its comment had landed", () => {
  const driven = driveClose("close 9");
  assert.equal(driven.code, EXIT.LANDED_THEN_FAILED);
  assert.deepEqual(driven.calls, ["list", "comment 9", "close 9"]);
  assert.match(driven.errs[0], /branch kept: none\. #9 has its closure comment but is still OPEN/);
});

test("#1480 CONTROL: a failure before anything landed exits CANNOT_ASK; a --close where every call succeeds exits OK", () => {
  const list = driveClose("list");
  assert.equal(list.thrown, null);
  assert.equal(list.code, EXIT.CANNOT_ASK);
  assert.deepEqual(list.calls, ["list"], "no comment and no close after a failed listing");
  assert.match(list.errs[0], /^COULD NOT SWEEP: Command failed/);
  const first = driveClose("comment 9");
  assert.equal(first.code, EXIT.CANNOT_ASK);
  assert.deepEqual(first.calls, ["list", "comment 9"]);
  assert.match(first.errs[0], /^COULD NOT SWEEP: `gh pr comment 9` failed before any PR was commented on or closed -- nothing was changed/);
  const clean = driveClose(null);
  assert.equal(clean.thrown, null);
  assert.equal(clean.code, EXIT.OK);
  assert.deepEqual(clean.errs, []);
  assert.deepEqual(clean.calls, ["list", "comment 9", "close 9", "comment 10", "close 10"]);
});

test("#1480: the script's header documents every exit code, each on its own line", () => {
  const text = readFileSync(SCRIPT, "utf8");
  const header = text.slice(0, text.indexOf("\nimport "));
  for (const code of Object.values(EXIT)) {
    assert.match(header, new RegExp(`^//\\s+${code}\\s+\\S`, "m"), `exit ${code} has its own line in the header`);
  }
});
