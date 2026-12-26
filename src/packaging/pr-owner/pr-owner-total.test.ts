// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure: `decide` and `withPrOwners` over in-memory rows and pull requests; the stamp reader is handed a stubbed `git` and a stubbed stamp file, so nothing here reaches `gh`, `git` or the network
/**
 * #2941: A RED PULL REQUEST HAS AN OWNER BY A TOTAL FUNCTION. #2912 routed an unlabelled red PR to the session its closed row
 * names and left every PR with NO row going to `product-manager`, who does not fix code. The class is "a red PR whose owner the
 * gate cannot name", so this DERIVES the population -- every shape of PR from a generated grid -- and asserts the answer
 * for each cell rather than for the three the author thought of.
 *
 * THE ORDER (`ownerOfPr`): label, the live session holding the row it closes, the live session holding the row its branch suffix
 * names, a live session the head ref names, a live session that stamped its worktree, else -- #4644 -- `product-manager` for a PR whose
 * label names an ENDED session and whose every row is closed or open and UNCLAIMED -- #4808, or that closes no row at all -- #5115 (`owner-gone`), else `ceo`. The ORACLE below is written
 * out here, from that sentence, and not derived from the implementation -- a grid compared with the code it tests agrees by
 * construction.
 *
 * POSITIVE CONTROLS: the first two tests are #2921's shape (a labelled draft) and a PR with no label, no row and an `agent/` branch,
 * each landing on the session the order says; the all-empty cell lands on `ceo`. The grid asserts its own CELL COUNT, so a grid
 * that shrinks to nothing is red rather than green (`.claude/rules/guards-and-assertions.md`).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { decide } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { withPrOwners } from "../../work-gate/pr-owners.ts";
import { readWorktreeStamps, stampLookup } from "../../work-gate/causes/pr-reviews.ts";
import { ownerOfPr, UNOWNED_PR_SESSION } from "../../work-gate/pr-orders/pr-gate-readings.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { Order, PullRequestFields } from "./pr-owner-total.types.ts";

const RED = [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE", startedAt: "2026-10-01T14:40:00Z" }];
const GREEN = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }];
const NOT_CONVINCED = [{ author: { login: "reviewer-2880" }, createdAt: "2026-10-01T15:00:00Z", body: "Re-read of `24b0e94f` -- **not convinced**." }];

const row = (number: number, ...labels: string[]) => ({ number, labels: labels.map((name) => ({ name })) });
const claimed = (number: number, session: string) => row(number, "in-progress", `session:${session}`);

/**
 * The rows every cell shares: who is LIVE is a fact about the org, not about a cell, so it does not vary across the grid, and live means holding a claim (`isLiveSession` is not asked at gate load, #2174).
 * Rows 11 and 12 are the rows a PR may close, held by two sessions so that closing both is a split; row 14 is the one a `-14` suffix names, held, and row 15 the one a `-15` suffix names, released because its label outlived `in-progress`.
 * Rows 210, 310 and 7 are the sessions a head ref, a worktree stamp and a PR's label can name; the label's own session wins whether it is live or not.
 */
const ROWS = [
  claimed(11, "worker-11"), claimed(12, "worker-12"),
  claimed(14, "worker-14"),
  row(15, "session:worker-15"),
  claimed(210, "worker-21"),
  claimed(310, "worker-31"),
  claimed(7, "worker-7"),
];

const prOf = (head: string, over: PullRequestFields = {}) => ({
  number: 2880, headRefOid: "24b0e94f00000000", isDraft: false, statusCheckRollup: RED, headRefName: head, labels: [],
  closingIssuesReferences: [], ...over,
});

const LABELS = { none: [], own: ["session:worker-7"], ended: ["session:worker-8"] } as const;
/** The rows a PR closes: `closed` names row 13, which is in no open row, so its claim is gone. */
const CLOSING = { none: [], live: [11], split: [11, 12], closed: [13] } as const;
const BRANCHES = {
  plain: "agent/some-slug", suffixLive: "agent/some-slug-14", suffixReleased: "agent/some-slug-15",
  sessionLive: "agent/worker-21", sessionRetired: "agent/worker-99",
} as const;
const STAMPS = { none: null, live: "worker-31", retired: "worker-98" } as const;

type Cell = { label: keyof typeof LABELS, closing: keyof typeof CLOSING, branch: keyof typeof BRANCHES, stamp: keyof typeof STAMPS };

/** Every cell of the grid, generated from the dimensions above and not listed by hand. */
const CELLS: Cell[] = Object.keys(LABELS).flatMap((label) => Object.keys(CLOSING).flatMap((closing) =>
  Object.keys(BRANCHES).flatMap((branch) => Object.keys(STAMPS).map((stamp) => ({ label, closing, branch, stamp }))))) as Cell[];

/** What `main` hands `withPrOwners`: worker-8 is absent from herdr AND recorded by a teardown, so its label is dead (#3093); worker-7's stands. */
const ENDED = { agents: () => [] as string[], ended: () => new Map([["worker-8", 1]]), say: () => {} };

/**
 * Asserts the one failing-checks order of a grid cell and returns the session it names.
 * @param cell the grid cell to check
 * @returns the session the order is for
 */
function assertGridCellOwner(cell: Cell): string {
  const [order, ...rest] = ordersFor(pullRequestFor(cell), STAMPS[cell.stamp]);
  const where = JSON.stringify(cell);
  assert.equal(rest.length, 0, `${where}: exactly one failing-checks order`);
  assert.equal(order.cause, "pr-checks-failing", where);
  assert.equal(order.session, expectedOwner(cell), where);
  if (order.session === "product-manager") assert.notEqual(cell.label, "own", `${where}: a live label is never product-manager's (#4644, #5201)`);
  assert.equal(order.causeKey.startsWith(`${order.session}/pr-checks-failing/`), true, `${where}: the dedupe key moves with the session`);
  return order.session;
}

/**
 * Asserts that a NOT CONVINCED order in a grid cell goes to the cell's owner.
 * @param cell the grid cell to check
 */
function assertNotConvincedOwner(cell: Cell): void {
  const pr = pullRequestFor(cell, { statusCheckRollup: GREEN, comments: NOT_CONVINCED });
  const orders = ordersFor(pr, STAMPS[cell.stamp]).filter((o) => o.cause === "verdict-not-convinced");
  assert.equal(orders.length, 1, JSON.stringify(cell));
  assert.equal(orders[0].session, expectedOwner(cell), JSON.stringify(cell));
}

/**
 * Asserts that a PR at one rung of the owner order is named by that rung's session.
 * @param source the rung the PR is left at
 * @param pr the PR with the rungs above it stripped
 * @param session the session the rung must name
 */
function assertRungServes(source: string, pr: PullRequestFields, session: string): void {
  const [order] = ordersFor(pr, source === "ceo" ? null : "worker-31");
  assert.equal(order.session, session, source);
  assert.equal(ownerOfPr(withPrOwners([pr], ROWS, { stampOf: () => (source === "ceo" ? null : "worker-31"), io: ENDED })[0]).source, source);
}

/**
 * The declared order, written out. A split is a question, so it skips the two row rungs and the order goes on below them. A DEAD label is no label
 * (#3093). #4644, #4808: every row the PR names is held by NOBODY -- closed (`13`) or open and unclaimed (`15`, whose `session:` label outlived its
 * `in-progress`) -- makes the dead owner's PR `product-manager`'s, below every rung that can name a live session.
 *
 * @param cell the grid cell whose owner is wanted
 * @param cell.label the PR's label: none, its own live session, or an ended one
 * @param cell.closing which rows the PR closes: none, one held row, two held rows, or a closed row
 * @param cell.branch the branch name's shape: plain, a suffix naming a held or a released row, or a live or retired session
 * @param cell.stamp the worktree stamp: none, a live session, or a retired one
 */
function expectedOwner({ label, closing, branch, stamp }: Cell): string {
  if (label === "own") return "worker-7";
  if (closing === "live") return "worker-11";
  if (closing !== "split" && branch === "suffixLive") return "worker-14";
  if (branch === "sessionLive") return "worker-21";
  if (stamp === "live") return "worker-31";
  return deadOwnersPr({ label, closing, branch }) ? "product-manager" : "ceo";
}

/**
 * A PR whose named rows NOBODY holds is product-manager's (#4644, #4808): the closing row `13` (closed), or -- when it closes none --
 * the number a branch ends in, which `rowsNamedBy` reads as a row whether or not the branch was a row's (`agent/worker-99` names row 99, closed;
 * `agent/some-slug-15` names row 15, open and unclaimed). That holds with a DEAD label, and with NO label at all (#5201): a label-less PR names its
 * row by its closing reference or branch, and nobody holds it. A split names two HELD rows, so it is nobody's to flag. A plain branch names none, and
 * a PR that closes none with a plain branch is the no-row shape: with a dead label it is product-manager's (#5115), with no label it is still `ceo`
 * (the no-label shape names no row, so nothing says whose it is). (A branch ending in `14` names a HELD row, which answers before this is asked.)
 *
 * @param cell the grid cell to judge
 * @param cell.label the PR's label: none, its own live session, or an ended one
 * @param cell.closing which rows the PR closes: none, one held row, two held rows, or a closed row
 * @param cell.branch the branch name's shape: plain, a suffix naming a held or a released row, or a live or retired session
 */
function deadOwnersPr({ label, closing, branch }: Pick<Cell, "label" | "closing" | "branch">): boolean {
  if (label === "own" || closing === "split" || closing === "live") return false;
  return closing === "closed" || branch === "sessionRetired" || branch === "suffixReleased" || (label === "ended" && closing === "none" && branch === "plain");
}

const pullRequestFor = (cell: Cell, over: PullRequestFields = {}) => prOf(BRANCHES[cell.branch], {
  labels: LABELS[cell.label].map((name) => ({ name })),
  closingIssuesReferences: CLOSING[cell.closing].map((number) => ({ number })), ...over,
});

/**
 * The orders a tick builds for this PR, through the SAME wiring `main` uses (`withPrOwners`).
 *
 * @param pr the pull request as the tick reads it, with its labels and closing references
 * @param stamp the session that stamped the PR's worktree, or null when none did
 */
function ordersFor(pr: PullRequestFields, stamp: string | null = null): Order[] {
  return decide({ prs: withPrOwners([pr], ROWS, { stampOf: () => stamp, io: ENDED }), readyRows: [], openRows: ROWS });
}

test("POSITIVE CONTROL: #2921's shape, a LABELLED DRAFT, goes to the session its label names", () => {
  const [order, ...rest] = ordersFor(prOf("agent/an-unnamed-branch", { isDraft: true, labels: [{ name: "session:worker-7" }] }));
  assert.equal(rest.length, 0);
  assert.equal(order.session, "worker-7");
  assert.equal(order.causeKey, "worker-7/pr-checks-failing/pr-2880/24b0e94f");
});

test("POSITIVE CONTROL: no label, no row and an `agent/` branch naming a live session lands on that session; the all-empty PR lands on ceo", () => {
  const [named, ...rest] = ordersFor(prOf("agent/worker-21"));
  assert.equal(rest.length, 0);
  assert.equal(named.session, "worker-21");
  assert.match(named.prompt, /its branch `agent\/worker-21` names you/);
  const [empty] = ordersFor(prOf("agent/some-slug"));
  assert.equal(empty.session, "ceo");
  assert.equal(empty.causeKey, "ceo/pr-checks-failing/pr-2880/24b0e94f");
});

test("the grid: ownerOfPr names a session for EVERY cell, product-manager only for a dead owner's PR whose rows nobody holds, and the one the order says", () => {
  assert.equal(CELLS.length, 3 * 4 * 5 * 3, "the grid is the product of its dimensions: a shrunken one is red, not green");
  assert.equal(new Set(CELLS.map((c) => JSON.stringify(c))).size, CELLS.length, "and no cell is a duplicate");
  const reached = new Set<string>();
  for (const cell of CELLS) reached.add(assertGridCellOwner(cell));
  assert.deepEqual([...reached].toSorted(compareCodeUnits), ["ceo", "product-manager", "worker-11", "worker-14", "worker-21", "worker-31", "worker-7"]);
});

test("the same grid for the NOT CONVINCED order: it has an owner in every cell too, and the same one", () => {
  for (const cell of CELLS) assertNotConvincedOwner(cell);
});

test("each rung SERVES a cell of its own: strip the rungs one at a time and the owner moves down the order", () => {
  const everything = prOf("agent/worker-21-14", {
    labels: [{ name: "session:worker-7" }], closingIssuesReferences: [{ number: 11 }],
  });
  const steps: [string, PullRequestFields, string][] = [
    ["label", everything, "worker-7"],
    ["closing-row", { ...everything, labels: [] }, "worker-11"],
    ["branch-row", { ...everything, labels: [], closingIssuesReferences: [] }, "worker-14"],
    ["branch-name", { ...everything, labels: [], closingIssuesReferences: [], headRefName: "agent/worker-21" }, "worker-21"],
    ["stamp", { ...everything, labels: [], closingIssuesReferences: [], headRefName: "agent/some-slug" }, "worker-31"],
    ["ceo", { ...everything, labels: [], closingIssuesReferences: [], headRefName: "agent/some-slug" }, "ceo"],
  ];
  for (const [source, pr, session] of steps) assertRungServes(source, pr, session);
});

test("the last rung is `ceo` and says WHICH PR, WHICH check and HOW LONG: the PR number, the red check and its age", () => {
  assert.equal(UNOWNED_PR_SESSION, "ceo");
  const [order] = ordersFor(prOf("agent/some-slug"));
  assert.match(order.prompt, /^#2880 at `24b0e94f` has FAILING checks and is blocked\. NOBODY COULD BE NAMED/);
  assert.match(order.prompt, /#2880 is red on gate since 2026-10-01T14:40:00Z \(\d+ min ago\)/);
  assert.match(order.prompt, /session:<name>/, "and the remedy is named: re-lane it, or close it");
});

test("a live session HOLDING NO CLAIM is not named by its branch or its stamp: the limit #2912 kept, and the PR falls to ceo", () => {
  assert.equal(ordersFor(prOf("agent/worker-99"))[0].session, "product-manager");
  assert.equal(ordersFor(prOf("agent/some-slug"), "worker-98")[0].session, "ceo");
});

test("a PR with its own label is never looked up: neither a row nor a stamp is read for it", () => {
  let reads = 0;
  const [labelled] = withPrOwners([prOf("agent/worker-21", { labels: [{ name: "session:worker-7" }] })], ROWS, { stampOf: () => { reads += 1; return "worker-31"; } });
  assert.equal(reads, 0);
  assert.equal("branchOwner" in labelled || "stampOwner" in labelled, false);
});

test("the stamp read is LAZY AND ONCE: not at all when every PR is owned, one `git worktree list` when one is not", () => {
  let reads = 0;
  const lookup = stampLookup(() => { reads += 1; return new Map([["agent/some-slug", "worker-31"]]); });
  withPrOwners([prOf("agent/worker-21"), prOf("x", { labels: [{ name: "session:worker-7" }] })], ROWS, { stampOf: lookup });
  assert.equal(reads, 0, "every PR already had an owner: the host was never asked");
  withPrOwners([prOf("agent/some-slug"), prOf("agent/other-slug"), prOf("agent/third-slug")], ROWS, { stampOf: lookup });
  assert.equal(reads, 1, "three PRs reached the stamp rung and the host was read once");
});

test("readWorktreeStamps reads the branch each worktree has checked out and who stamped it; a refused git names nobody", () => {
  const porcelain = [
    "worktree /home/agent/repos/a11y-witness\nHEAD aaaa\nbranch refs/heads/main",
    "worktree /home/agent/repos/wt-31\nHEAD bbbb\nbranch refs/heads/agent/some-slug",
    "worktree /home/agent/repos/wt-unstamped\nHEAD cccc\nbranch refs/heads/agent/unstamped",
    "worktree /home/agent/repos/wt-detached\nHEAD dddd\ndetached",
  ].join("\n\n") + "\n";
  const stamps = readWorktreeStamps(() => porcelain, (path: string) => (path.endsWith("wt-31") ? "worker-31" : null));
  assert.deepEqual([...stamps!], [["agent/some-slug", "worker-31"]]);
  assert.equal(readWorktreeStamps(() => { throw new Error("fatal: not a git repository"); }), null);
  assert.equal(stampLookup(() => null)("agent/some-slug"), null, "an unreadable host is not a stamp");
});
