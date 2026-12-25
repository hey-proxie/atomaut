// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: lookupClosingIssues
/**
 * Nothing here reaches GitHub: the command cases run its entry here over a `gh` answered in this process; the one that reads two trackers from a host file of its own is in the end-to-end file. A claimed row's own pull request cannot declare `Closes: none` to keep the row open, since one row is one deliverable.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  claimedBranchReport, claimedBranchStep, claimedBranchVerdict, closesVerdictOf, lookupClaimedRowsOfTrackers, lookupConsumerFile, lookupOpenClaimedRows, lookupPrHead,
  main, trackerReposFor,
} from "./closes-mismatch-check.ts";
import type { ClosesFacts } from "./closes-mismatch-check.types.ts";
import type { ClaimedRow, PrHead } from "./closes-mismatch/claimed-branch-reads.types.ts";
import { lookupClosingIssues, lookupRecentClosesPrs } from "./merge-guard/lookups.ts";
import { CLAIM_LABEL } from "./claims/claim-labels.ts";
import { forgetActivation, substituteCodeHost } from "./plugins/active.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";
import { fakeRow } from "./plugins/fakes/code-host-rows.ts";
import { homeProjectDeclaration } from "./project/project-config.ts";
import { claimRecordComment } from "./row-claim.ts";
import { REPO } from "./project/project-identity.ts";
import type { ClosesDeclaration } from "./acceptance-commands/command-classes-and-declarations.ts";
import { temporaryDirectory } from "./lib/tmp-fixture.ts";
import { answeringPrograms } from "./lib/stand-in-programs.test.support.ts";
import type { StandIn } from "./lib/stand-in-programs.test.support.types.ts";
import { asProgram, inProcess } from "./lib/in-process-command.test.support.ts";
import { BRANCH, AT, comment, claim, row, OTHER, OTHER_BRANCH, OTHER_ROWS, ROWS, FIXTURE, FIXTURE_DECLARATION } from "./closes-mismatch-check.test.support.ts";

const NONE: ClosesDeclaration = { kind: "none", reason: "the follow-up is another row" };
const CLOSES: ClosesDeclaration = { kind: "closes", numbers: [4770] };

const release = () => comment(claimRecordComment({ session: "worker-4770", released: true }), "2026-10-10T10:00:00Z");
const head = (branch: string, { fork = false }: { fork?: boolean } = {}): PrHead => ({ branch, fork });


test("#4770: `Closes: none` on a claimed row's own branch is REFUSED, naming the row and the split instruction", () => {
  const report = claimedBranchReport(NONE, head(BRANCH), { rows: ROWS });
  assert.equal(report.ok, false);
  const text = report.ok === false ? report.reasons.join("\n") : "";
  assert.match(text, /claimed branch of open row #4770/);
  assert.match(text, /declare `Closes #4770`/);
  assert.match(text, /file what remains .* as its own row/);
});

test("#4770: the same PR declaring `Closes #n` passes, and the direction has nothing to say", () => {
  const report = claimedBranchReport(CLOSES, head(BRANCH), { rows: ROWS });
  assert.deepEqual(report, { ok: true, note: null });
  assert.equal(claimedBranchVerdict(report), null);
});

test("#4770: a PR on a branch no row claimed passes with `Closes: none`, and says why", () => {
  const report = claimedBranchReport(NONE, head("dependabot/npm_and_yarn/left-pad-1.3.1"), { rows: ROWS });
  assert.equal(report.ok, true);
  const verdict = claimedBranchVerdict(report);
  assert.equal(verdict?.exit, 0);
  assert.match(verdict?.lines.join("\n") ?? "", /is no open row's claimed branch/);
});

test("#4770: the comparison is by REF -- a PR number equal to a row's number is not a match", () => {
  const report = claimedBranchReport(NONE, head("agent/an-unrelated-change-4770"), { rows: ROWS });
  assert.equal(report.ok, true);
});

test("#4770: a RELEASED claim no longer holds its old branch (newest record wins)", () => {
  const released = [row(4770, [claim(BRANCH), release()])];
  assert.equal(claimedBranchReport(NONE, head(BRANCH), { rows: released }).ok, true);
  const reclaimed = [row(4770, [claim(BRANCH), release(), claim(BRANCH)])];
  assert.equal(claimedBranchReport(NONE, head(BRANCH), { rows: reclaimed }).ok, false);
});

test("#4770: the row named is the tracker's, in full form when the PR is in another repository", () => {
  const report = claimedBranchReport(NONE, head(BRANCH), { rows: ROWS, prRepo: "a11ign/agent-org" });
  const text = report.ok === false ? report.reasons.join("\n") : "";
  assert.match(text, new RegExp(`open row ${REPO.replace(/[./]/g, "\\$&")}#4770`));
  assert.match(text, new RegExp(`declare \`Closes ${REPO.replace(/[./]/g, "\\$&")}#4770\``));
});

test("#4770: a fork's branch is nobody's claim, even under a claimed name", () => {
  assert.equal(claimedBranchReport(NONE, head(BRANCH, { fork: true }), { rows: ROWS }).ok, true);
});

test("#4770: an unreadable head, an unreadable row list and a row whose record lies beyond the window are SKIPPED with the reason, never passed as clean", () => {
  const noHead = claimedBranchReport(NONE, null, { rows: ROWS });
  assert.equal(noHead.ok, null);
  assert.match(noHead.ok === null ? noHead.reason : "", /head branch/);
  const noRows = claimedBranchReport(NONE, head(BRANCH), { rows: null });
  assert.equal(noRows.ok, null);
  assert.match(noRows.ok === null ? noRows.reason : "", /claim records/);
  const partial = claimedBranchReport(NONE, head(BRANCH), { rows: [row(4001, [comment("late")], { unreadable: true })] });
  assert.equal(partial.ok, null);
  assert.match(partial.ok === null ? partial.reason : "", /#4001 lies beyond the comments read/);
  const verdict = claimedBranchVerdict(partial);
  assert.equal(verdict?.exit, 0, "a skip does not refuse: the check's two other directions still run");
  assert.match(verdict?.lines.join("\n") ?? "", /skipped the claimed-branch comparison/);
});

test("#4770: a row that does name the branch is refused even when ANOTHER row's record is unreadable", () => {
  const report = claimedBranchReport(NONE, head(BRANCH), { rows: [row(4001, [], { unreadable: true }), ...ROWS] });
  assert.equal(report.ok, false, "a positive match decides; only the absence of one is unprovable");
});

test("#744: `Closes: none` on a branch a claim record of the OTHER tracker names is REFUSED, the row named in full and the split instruction given", () => {
  const report = claimedBranchReport(NONE, head(OTHER_BRANCH), { rows: { rows: [...ROWS, ...OTHER_ROWS], unreadTrackers: [] } });
  assert.equal(report.ok, false);
  const text = report.ok === false ? report.reasons.join("\n") : "";
  assert.ok(text.includes(`claimed branch of open row ${OTHER}#744`), text);
  assert.ok(text.includes(`declare \`Closes ${OTHER}#744\``), "a bare #744 would name an issue of the PR's own repository (#2995)");
  assert.match(text, /file what remains .* as its own row/);
});

test("#744: the same holds for a PR of that tracker's own repository, which still names the row in full", () => {
  const report = claimedBranchReport(NONE, head(OTHER_BRANCH), { rows: OTHER_ROWS, prRepo: OTHER });
  assert.ok(report.ok === false && report.reasons[1].includes(`declare \`Closes ${OTHER}#744\``));
});

test("#744: a branch no tracker's claim names passes `Closes: none -- <reason>`, with both trackers read", () => {
  const report = claimedBranchReport(NONE, head("agent/an-unrelated-change-9"), { rows: { rows: [...ROWS, ...OTHER_ROWS], unreadTrackers: [] } });
  assert.deepEqual(report, { ok: true, note: "agent/an-unrelated-change-9 is no open row's claimed branch" });
});

test("#744: an unreadable tracker is `could not tell`, named, and never `no claim`", () => {
  const report = claimedBranchReport(NONE, head("agent/an-unrelated-change-9"), { rows: { rows: ROWS, unreadTrackers: [OTHER] } });
  assert.equal(report.ok, null);
  assert.ok(report.ok === null && report.reason.includes(`could not read the open claimed rows of ${OTHER}`), JSON.stringify(report));
  const verdict = claimedBranchVerdict(report);
  assert.equal(verdict?.exit, 0, "a skip does not refuse: CI asks again, and a pull request that finishes no row is not stopped by a blip");
});

test("#744: a match in a readable tracker refuses even when another tracker could not be read", () => {
  const report = claimedBranchReport(NONE, head(BRANCH), { rows: { rows: ROWS, unreadTrackers: [OTHER] } });
  assert.equal(report.ok, false, "a positive match decides; only the absence of one is unprovable");
});

test("#744: `trackerReposFor` is the tracker of the PR's own key first, then every declared tracker, once each", () => {
  const declaration = {
    tracker: [{ key: "", repo: "o/main", board: { owner: "o", number: 1 } }, { key: "tool", repo: "o/tool", board: { owner: "o", number: 2 } }],
    code: [{ key: "", repo: "o/main" }, { key: "tool", repo: "o/tool" }, { key: "lib", repo: "o/lib" }],
  };
  assert.deepEqual(trackerReposFor("o/tool", declaration), ["o/tool", "o/main"]);
  assert.deepEqual(trackerReposFor("o/main", declaration), ["o/main", "o/tool"]);
  assert.deepEqual(trackerReposFor("o/lib", declaration), ["o/main", "o/tool"], "a repository with no tracker of its own files into the primary, and every tracker is still read");
  assert.deepEqual(trackerReposFor("o/elsewhere", declaration), ["o/main", "o/tool"]);
});

test("#744: `lookupClaimedRowsOfTrackers` keeps one tracker's rows when another's read failed, and names the failed one", () => {
  const read = (repo: string) => (repo === "o/down" ? null : [row(1, [claim("agent/x-1")], { repo })]);
  const got = lookupClaimedRowsOfTrackers(["o/up", "o/down"], read);
  assert.deepEqual(got.unreadTrackers, ["o/down"]);
  assert.deepEqual(got.rows.map((r) => r.repo), ["o/up"]);
  assert.deepEqual(lookupClaimedRowsOfTrackers([], read), { rows: [], unreadTrackers: [] });
});

test("#4770 step: asks GitHub only for a `none` declaration", () => {
  let asked = 0;
  const reads = { head: () => { asked++; return head(BRANCH); }, rows: () => { asked++; return ROWS; } };
  assert.equal(claimedBranchStep(CLOSES, { prNumber: 9, prRepo: REPO }, reads), null);
  assert.equal(asked, 0, "a well-formed `Closes #n` costs nothing extra");
  const verdict = claimedBranchStep(NONE, { prNumber: 9, prRepo: REPO }, reads);
  assert.equal(verdict?.exit, 1);
  assert.equal(asked, 2);
  assert.match(verdict?.lines[0] ?? "", /REFUSED/);
});

afterEach(() => forgetActivation());

/**
 * The comments of a claimed row as the world keeps them, in order.
 * @param comments the comments of the claimed row, as the claim reads them
 */
const commentsOf = (comments: ClaimedRow["comments"]) => comments.map((c, i) => ({ id: i + 1, body: String(c.body), createdAt: String(c.createdAt), author: c.author?.login }));

test("#4770 step on the code host: `Closes: none` on a claimed row's own branch is refused, with the default reads of the step and no reader injected", () => {
  const { pull } = claimedWorld();
  pull(4801, BRANCH);
  const verdict = claimedBranchStep(NONE, { prNumber: 4801, prRepo: REPO });
  assert.equal(verdict?.exit, 1);
  assert.match(verdict?.lines.join("\n") ?? "", /claimed branch of open row #4770/);
});

test("#4770 step on the code host: a branch no claimed row names passes, and a released claim does not hold its branch", () => {
  const { pull, world } = claimedWorld();
  pull(4801, "dependabot/pnpm/yaml-2.8.0");
  assert.match(claimedBranchStep(NONE, { prNumber: 4801, prRepo: REPO })?.lines.join("\n") ?? "", /claimed branch ok -- dependabot\/pnpm\/yaml-2\.8\.0 is no open row's claimed branch/);
  pull(4802, BRANCH);
  world.rows.get(4770)?.comments.push({ id: 99, body: release().body, createdAt: release().createdAt, author: "a11ign-ai-workers" });
  assert.equal(claimedBranchStep(NONE, { prNumber: 4802, prRepo: REPO })?.exit, 0, "CONTROL: the same branch is refused until the row's claim is released");
});

test("#4770 step on the code host: a claim record beyond the comments read is `could not tell`, named, and never `no claim`", () => {
  const { pull, world } = claimedWorld();
  pull(4801, "agent/an-unrelated-change-9");
  world.rows.get(4770)!.comments = [{ id: 1, body: claim(BRANCH).body, createdAt: AT, author: "a11ign-ai-workers" },
    ...Array.from({ length: 150 }, (_, i) => ({ id: 1000 + i, body: `noise ${i}`, createdAt: AT, author: "someone" }))];
  const verdict = claimedBranchStep(NONE, { prNumber: 4801, prRepo: REPO });
  assert.equal(verdict?.exit, 0);
  assert.match(verdict?.lines.join("\n") ?? "", /the claim record of #4770 lies beyond the comments read/);
});

test("#4770 step on the code host: claimed rows the host could not read are `could not tell`, not `no claim`; a head it could not read is no verdict at all", () => {
  const { pull, world } = claimedWorld();
  pull(4801, BRANCH);
  world.failures.set("claimedRowsWithComments", new Error("HTTP 502"));
  const verdict = claimedBranchStep(NONE, { prNumber: 4801, prRepo: REPO });
  assert.equal(verdict?.exit, 0);
  assert.match(verdict?.lines.join("\n") ?? "", /skipped the claimed-branch comparison -- could not read the open claimed rows of /);
  world.failures.delete("claimedRowsWithComments");
  world.failures.set("headBranchAndForkOf", new Error("HTTP 502"));
  assert.equal(lookupPrHead(4801, REPO), null, "a failed head read is null, never a branch");
});

test("#4770: `lookupOpenClaimedRows` returns the claimed open rows of the tracker with their comments, and null for more rows than one page holds", () => {
  const { world } = claimedWorld();
  world.rows.set(5000, fakeRow(world, 5000, { state: "CLOSED", labels: [CLAIM_LABEL] }));
  world.rows.set(5001, fakeRow(world, 5001, { labels: ["ready"] }));
  const got = lookupOpenClaimedRows(REPO);
  assert.deepEqual(got?.map((r) => [r.number, r.repo, r.comments.length, r.unreadable]), [[4770, REPO, 2, false], [4800, REPO, 1, false]], "open and claimed only: a closed row and an unclaimed one are not in it");
  for (let number = 6000; number < 6101; number++) world.rows.set(number, fakeRow(world, number, { labels: [CLAIM_LABEL] }));
  assert.equal(lookupOpenClaimedRows(REPO), null, "a page that is not the whole population is a failed read, not a short list");
});

test("#4770: `lookupPrHead` is the pull request's head branch, and whether it is a fork's", () => {
  const { pull } = claimedWorld();
  pull(4801, BRANCH);
  pull(4802, "someone/fix", { isCrossRepository: true });
  assert.deepEqual(lookupPrHead(4801, REPO), { branch: BRANCH, fork: false });
  assert.deepEqual(lookupPrHead(4802, REPO), { branch: "someone/fix", fork: true });
  assert.equal(lookupPrHead(4999, REPO), null, "a pull request the host does not hold is a read that failed");
});

test("agent-org#873/#839: `lookupConsumerFile` reads one file of the consumer's default branch, or as a commit left it, and is null for a file it cannot read", () => {
  const host = createFakeCodeHost();
  host.rowsWorld.tail.closing.consumerFiles.set("o/consumer:routing.json", '{"routing":{"question":true}}');
  host.rowsWorld.tail.closing.consumerFiles.set(`o/consumer:routing.json@${"a".repeat(40)}`, '{"routing":{}}');
  substituteCodeHost(host);
  assert.equal(lookupConsumerFile("o/consumer", "routing.json"), '{"routing":{"question":true}}');
  assert.equal(lookupConsumerFile("o/consumer", "routing.json", "a".repeat(40)), '{"routing":{}}');
  assert.equal(lookupConsumerFile("o/consumer", "absent.json"), null, "could not read is null, never an empty file");
});


const linesOf = (verdict: { lines: string[] }) => verdict.lines.join("\n");

test("#4770 comparison on the code host: `Closes: none` on a claimed row's own branch exits 1 and prints the refusal", () => {
  const verdict = comparedOn(claimedWorld(), { branch: BRANCH, body: "Closes: none -- the rest is a later step" });
  assert.equal(verdict.exit, 1);
  assert.match(verdict.lines[0], /^CLOSES MISMATCH: REFUSED -- a claimed row's own pull request cannot keep the row open:/);
  assert.match(linesOf(verdict), /claimed branch of open row #4770/);
});

test("#4770 comparison on the code host: the same branch declaring `Closes #4770` goes on to the existing comparison and passes", () => {
  const agreed = comparedOn(claimedWorld(), { branch: BRANCH, body: "Closes #4770", closes: [{ number: 4770, labels: [] }] });
  assert.equal(agreed.exit, 0);
  assert.match(linesOf(agreed), /declared and resolved agree/);
  assert.equal(comparedOn(claimedWorld(), { branch: BRANCH, body: "Closes #4770" }).exit, 1, "CONTROL: the same declaration that GitHub does not resolve is not agreement");
});

test("#4770 comparison on the code host: a branch no row claimed passes with `Closes: none`", () => {
  const verdict = comparedOn(claimedWorld(), { branch: "dependabot/pnpm/yaml-2.8.0", body: "Closes: none -- dependency update" });
  assert.equal(verdict.exit, 0);
  assert.match(linesOf(verdict), /claimed branch ok -- dependabot\/pnpm\/yaml-2\.8\.0 is no open row's claimed branch/);
  assert.match(linesOf(verdict), /declared and resolved agree/);
});

test("#4770 comparison on the code host: an unreadable claim record is skipped with its reason, and the other directions still run", () => {
  const setup = claimedWorld();
  setup.world.failures.set("claimedRowsWithComments", new Error("HTTP 502"));
  const verdict = comparedOn(setup, { branch: BRANCH, body: "Closes: none -- the rest is a later step" });
  assert.equal(verdict.exit, 0);
  assert.match(linesOf(verdict), /skipped the claimed-branch comparison -- could not read the open claimed rows/);
  assert.match(linesOf(verdict), /declared and resolved agree/);
});

const twoTrackerVerdict = (body: string) => cliVerdict(body, { prRepo: FIXTURE.repo, declaration: { tracker: FIXTURE_DECLARATION.tracker, code: FIXTURE_DECLARATION.code } });
/**
 * The reads of the CLI (`cliFacts`), composed from the module's own default lookups: the pull request is #4800 of `prRepo`, the comparison is `closesVerdictOf`, and `declaration` names the trackers read.
 * @param body the pull request's body
 * @param options the repository of the pull request and the project whose trackers are read
 * @param options.prRepo the repository the pull request is in
 * @param options.declaration the project declaration whose trackers are read
 */
function cliVerdict(body: string, { prRepo = REPO, declaration = homeProjectDeclaration() }: { prRepo?: string; declaration?: Parameters<typeof trackerReposFor>[1] } = {}) {
  const facts: ClosesFacts = {
    resolved: () => lookupClosingIssues(4800, prRepo),
    claimed: { head: lookupPrHead, rows: (repo) => lookupClaimedRowsOfTrackers(trackerReposFor(repo, declaration)) },
    acceptance: () => ({ text: "", named: "the body" }),
    consumerFile: lookupConsumerFile,
    recent: () => lookupRecentClosesPrs(),
  };
  return closesVerdictOf(body, 4800, { prRepo: prRepo, facts: facts });
}
const onTwoTrackers = (setup: ReturnType<typeof twoTrackerWorld>, branch: string, body: string) => comparedOn(setup, { branch, body, ask: twoTrackerVerdict });
/**
 * A project of nobody's, with a default tracker and a second one; the second tracker's rows are the world's foreign rows.
 */
function twoTrackerWorld() {
  const setup = claimedWorld();
  setup.world.repo = FIXTURE.repo;
  setup.world.foreignRows.set(`${FIXTURE.other}#744`, fakeRow(setup.world, 744, { labels: [CLAIM_LABEL], comments: commentsOf(OTHER_ROWS[0].comments) }));
  return setup;
}

/**
 * The fake code host the default reads ask: the tracker's repository is `REPO`, and each seeded claimed row carries the claim label and its comments in order.
 * @param rows the claimed rows the host holds
 */
function claimedWorld(rows: ClaimedRow[] = ROWS) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = REPO;
  for (const { number, comments } of rows) world.rows.set(number, fakeRow(world, number, { labels: [CLAIM_LABEL], comments: commentsOf(comments) }));
  const pull = (number: number, headRefName: string, over: object = {}) => world.pulls.set(number, { number, body: "", headRefName, labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: AT, comments: [], ...over });
  substituteCodeHost(host);
  return { host, world, pull };
}

/**
 * Pull request #4800 on `branch` (with the rows GitHub resolves it as closing, `closes`) in the world of `setup`, compared as `main` does for `body`.
 * @param setup the fake world the pull request is set in
 * @param options the pull request's head branch and body, the rows GitHub resolves it as closing, and the comparison to ask
 * @param options.branch the pull request's head branch
 * @param options.body the pull request's body
 * @param options.closes the rows GitHub resolves the pull request as closing
 * @param options.ask the comparison to ask, `cliVerdict` by default
 */
function comparedOn(setup: Pick<ReturnType<typeof claimedWorld>, "pull">, { branch, body, closes = [], ask = cliVerdict }: { branch: string; body: string; closes?: { number: number; labels: string[] }[]; ask?: typeof cliVerdict }) {
  setup.pull(4800, branch, { closes });
  return ask(body);
}

test("#744 comparison on the code host: `Closes: none` on a branch the OTHER tracker's claim record names exits 1, naming that row in full", () => {
  const verdict = onTwoTrackers(twoTrackerWorld(), OTHER_BRANCH, "Closes: none -- the rest is a later step");
  assert.equal(verdict.exit, 1);
  assert.match(verdict.lines[0], /^CLOSES MISMATCH: REFUSED -- a claimed row's own pull request cannot keep the row open:/);
  assert.ok(linesOf(verdict).includes(`claimed branch of open row ${FIXTURE.other}#744`), linesOf(verdict));
});

test("#744 comparison on the code host: a branch neither tracker's claim names passes `Closes: none`, with both trackers read", () => {
  const verdict = onTwoTrackers(twoTrackerWorld(), "dependabot/pnpm/yaml-2.8.0", "Closes: none -- dependency update");
  assert.equal(verdict.exit, 0);
  assert.match(linesOf(verdict), /is no open row's claimed branch/);
});

test("#744 comparison on the code host: an unreadable other tracker is skipped with its name, never passed as `no claim`", () => {
  const setup = twoTrackerWorld();
  const readClaimed = setup.host.rows!.claimedRowsWithComments;
  setup.host.rows!.claimedRowsWithComments = (request) => {
    if (request.repo === FIXTURE.other) throw new Error("HTTP 502");
    return readClaimed(request);
  };
  const verdict = onTwoTrackers(setup, "agent/an-unrelated-change-9", "Closes: none -- finishes no row");
  assert.equal(verdict.exit, 0);
  assert.ok(linesOf(verdict).includes(`skipped the claimed-branch comparison -- could not read the open claimed rows of ${FIXTURE.other}`), linesOf(verdict));
});

const CHECK_CLI = new URL("./closes-mismatch-check.ts", import.meta.url);

/** A `gh` that answers only what the command must read about a pull request on `headRef` with the claimed `rows`, and no `git` repository. */
const claimedGh = (headRef: string, rows: ClaimedRow[] | "fail"): StandIn => ({ file, args }) => {
  if (file === "git") return { status: 128, stderr: "fatal: not a git repository\n" };
  if (file !== "gh") return undefined;
  const asked = args.join(" ");
  if (asked.includes("pulls/")) return { stdout: JSON.stringify({ head: { ref: headRef, repo: { full_name: REPO } }, base: { repo: { full_name: REPO } } }) };
  return asked.includes("issues(states") ? rowsSaid(rows) : { stdout: JSON.stringify({ data: { repository: { pullRequest: { closingIssuesReferences: { nodes: [] } } } } }) };
};

/** What `gh` says of one tracker's claimed rows: the `list`, or a failure when it cannot be read. */
function rowsSaid(list: ClaimedRow[] | "fail") {
  if (list === "fail") return { status: 1 };
  const nodes = list.map((row) => ({ number: row.number, comments: { totalCount: row.comments.length, nodes: row.comments } }));
  return { stdout: JSON.stringify({ data: { repository: { issues: { totalCount: list.length, nodes } } } }) };
}

/**
 * The command's entry run here over that `gh`.
 * @param world the pull request's head branch, and the claimed rows of the tracker
 * @param world.headRef the pull request's head branch
 * @param world.rows the claimed rows of the pull request's tracker, or "fail" when the read fails
 * @param body the pull request's body
 */
async function runCheck({ headRef, rows }: { headRef: string; rows: ClaimedRow[] | "fail" }, body: string) {
  const entry = asProgram(CHECK_CLI, ["4800"], () => main());
  const ran = await answeringPrograms(claimedGh(headRef, rows), () => inProcess(entry, { PR_BODY: body }, temporaryDirectory("closes-claimed-branch-")));
  return { status: ran.status, out: ran.stdout };
}

test("#4770 CLI: `Closes: none` on the claimed branch exits 1 and prints the refusal", async () => {
  const { status, out } = await runCheck({ headRef: BRANCH, rows: ROWS }, "Closes: none -- the rest is a later step");
  assert.equal(status, 1);
  assert.match(out, /^CLOSES MISMATCH: REFUSED -- a claimed row's own pull request cannot keep the row open:/);
  assert.match(out, /claimed branch of open row #4770/);
});

test("#4770 CLI: an unreadable claim record is skipped with its reason, and the other directions still run", async () => {
  const { status, out } = await runCheck({ headRef: BRANCH, rows: "fail" }, "Closes: none -- the rest is a later step");
  assert.equal(status, 0);
  assert.match(out, /skipped the claimed-branch comparison -- could not read the open claimed rows/);
  assert.match(out, /declared and resolved agree/);
});
