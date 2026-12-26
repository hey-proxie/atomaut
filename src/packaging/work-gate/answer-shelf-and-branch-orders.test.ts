// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/** Rows shelved for an answer label, and the orders for a branch on origin that no row claims. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { readWorktreeStamps } from "../../work-gate/causes/pr-reviews.ts";
import { GH_READS, GIT_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { readPromotableRows, readRowBranches } from "../../work-gate/reads.ts";
import { CAUSES } from "../../failures/cause-declaration.ts";
import { stalledOrder, openRowState, waitingBreakdown } from "../../work-gate/orders.ts";
import { partitionUnclaimed, rowBranchOrders } from "../../work-gate/causes/rows-claims.ts";
import { answersOwed, answerOrders, withAnswerLabel } from "../../work-gate/causes/rows-answers.ts";
import { ANSWER_PREFIX } from "../../holds/waiting-condition.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { workGateSource } from "../../lib/source-reading/work-gate-source.ts";
import { connectionOf } from "../row-state/rows-by-label-fixtures.ts";
import { readyRow, decide } from "./gate-builders-fixture.ts";
import type { NumberedRow, OrderedCause, OrderSubject } from "./index.types.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

/**
 * A ready row that carries an `answer:` label, so no path offers it to a session while its answer is owed.
 * @param n the row's issue number
 * @param session the session the `answer:` label names as owing the answer
 */
const answerRow = (n: number, session: string) =>
  ({ number: n, labels: [{ name: "ready" }, { name: `${ANSWER_PREFIX}${session}` }] });

test("#2005: a READY row carrying answer:<session> is SHELVED, and the shelf line names who owes it", () => {
  const { offerable, blocked } = partitionUnclaimed([answerRow(2002, "ceo")], []);
  assert.deepEqual(offerable, [], "one turn from claiming a row whose point was that it must not run yet");
  assert.equal(blocked.length, 1, "shelved, never silently dropped -- a row that vanishes is the defect");
  assert.match(blocked[0].reason, /waiting on ceo to answer .*clears itself/,
    "the line must NAME the session: unlike a date, this condition is cleared by a person, so a reason "
    + "that only says 'waiting' is the referent-less claim #1768 spent a row getting away from");
  assert.equal(blocked[0].number, 2002);
});

test("#2005 done-when 3: removing the label restores the row, with no other action", () => {
  const held = answerRow(2002, "ceo");
  const answered = { number: 2002, labels: [{ name: "ready" }] };
  assert.deepEqual(partitionUnclaimed([held], []).offerable, []);
  assert.deepEqual(partitionUnclaimed([answered], []).offerable.map((r: NumberedRow) => r.number),
    [2002], "the ONLY change is the label, so nothing else can be what restored it");
  assert.deepEqual(partitionUnclaimed([answered], []).blocked, []);

  const withLabel = decide({ prs: [], readyRows: [held] });
  assert.deepEqual(withLabel.filter((o: OrderedCause) => o.cause === "ready-row-unclaimed"), []);
  const without = decide({ prs: [], readyRows: [answered] });
  assert.deepEqual(without.filter((o: OrderedCause) => o.cause === "ready-row-unclaimed")
    .map((o: OrderSubject) => o.subject), ["row-2002"],
    "and the positive control: with the question answered, the row is offered exactly as before");
});

test("#2005 done-when 4: the answer-owed wake is UNCHANGED -- this holds the row, it does not quieten "
  + "the question", () => {
  const held = answerRow(2002, "ceo");
  assert.deepEqual(withAnswerLabel([held]).map((r: NumberedRow) => r.number), [2002]);
  assert.deepEqual(answersOwed([held]).keys().toArray(), ["ceo"]);
  const orders = answerOrders([held]);
  assert.equal(orders.length, 1, "still exactly one order, at the session that owes the answer");
  assert.deepEqual([orders[0].session, orders[0].cause, orders[0].causeKey], ["ceo", "answer-owed", "ceo/answer-owed/row-2002"]);
});

test("#2005: the OFFER path and the PROMOTION path now answer from one reader, so they cannot disagree", () => {
  const row = { number: 2002, labels: [{ name: "backlog" }, { name: `${ANSWER_PREFIX}ceo` }] };
  const promotable = readPromotableRows(() => connectionOf([row]));
  assert.deepEqual(promotable, [], "not promotable -- done-when 1");
  assert.deepEqual(partitionUnclaimed([{ ...row, labels: [{ name: "ready" }, { name: `${ANSWER_PREFIX}ceo` }] }],
    []).offerable, [], "and not offerable -- done-when 2, from the same predicate");

  const gate = workGateSource();
  const body = /export function readPromotableRows\([\s\S]*?\n\}/.exec(gate)?.[0] ?? "";
  assert.ok(body.length > 0, "readPromotableRows must still be found, or this guard reads nothing");
  assert.ok(!/withAnswerLabel|ANSWER_PREFIX/.test(body),
    "it must ask `waitingOn` and nothing else; a prefix read of its own is the drift that caused #2005");
});

test("#2005's open-check: a row HELD BY the session that owes the answer leaves before the question is "
  + "asked, so nothing had to express 'not offered to anyone but the holder'", () => {
  const heldByOwner = { number: 1948, labels: [{ name: "ready" }, { name: "in-progress" },
    { name: "session:worker-tooling" }, { name: `${ANSWER_PREFIX}worker-tooling` }] };
  const { offerable, blocked } = partitionUnclaimed([heldByOwner], []);
  assert.deepEqual(offerable, [], "a claimed row is offered to nobody, which is stronger than the rule "
    + "the open-check proposed");
  assert.deepEqual(blocked, [], "and it is not SHELVED either -- it is being worked, not waiting");
});

test("#2005: waitingBreakdown groups answers by session, and no group is reported with an absent referent", () => {
  const rows = [answerRow(2002, "ceo"), answerRow(1889, "ceo"), answerRow(1878, "orchestrator"),
    { number: 7, blockedBy: { nodes: [{ number: 1772, state: "OPEN" }] } },
    { number: 8, body: "Not-before: 2099-01-01" }, { number: 9 }];
  const breakdown = waitingBreakdown(rows, "2026-09-23");
  assert.deepEqual(breakdown.answers,
    [{ session: "ceo", numbers: [2002, 1889] }, { session: "orchestrator", numbers: [1878] }],
    "grouped by session and sorted by it, for the reason dates are grouped by date: '3 rows are waiting "
    + "on ceo' is the fact a reader acts on");
  assert.deepEqual(breakdown.blocked, [{ number: 7, on: [1772] }],
    "an answer-waiting row must NOT land in the row-blocker group with an absent `on`");
  assert.equal(breakdown.total, 5, "three answers, one blocker, one date -- and #9 is not waiting");
  assert.equal(openRowState(rows, "2026-09-23")?.reachable, 1,
    "only #9 could move; counting three parked rows as reachable is the switch crying wolf in reverse");
});

test("#2005: the org-stalled prompt NAMES the session, because that group is the one a reader clears", () => {
  const waiting = waitingBreakdown([answerRow(2002, "ceo"), answerRow(1889, "ceo")], "2026-09-23");
  const order = stalledOrder({ orders: [], openRows: 1, waiting });
  assert.ok(order !== null, "one reachable row and no orders is still a stall");
  assert.match(order.prompt, /2 on a session's answer: 2 waiting on ceo to answer \(#2002 #1889\)/);
  assert.match(order.prompt, /REMOVING THE LABEL IS THE ACT OF ANSWERING/);
});

/**
 * #2031: A READY ROW WHOSE WORK IS ALREADY PUSHED WAS STILL OFFERED AS A FRESH START.
 *
 * #2014 bought the interception at CLAIM time, and it says nothing to anyone who never attempts a claim
 * -- the work gate, which is what actually offers rows to the org, was one of those readers. Measured
 * 2026-09-22 on #2000: `agent/worktree-prune-unit-2000` was pushed at 21:02:36Z; the row read `ready`,
 * no `session:`, no `in-progress`, until 21:22Z; `gh pr list --head <branch> --state all` returned `[]`
 * for that whole window. The gate offered #2000 as `ready-row-unclaimed` throughout, because `ready`
 * with no `session:` label was the ENTIRE question it asked, and a second session was routed into the
 * same three Region paths at 21:06Z.
 *
 * THE CAUSE OF THE STALENESS IS WHY THE DETECTION MUST NOT SPEND THE POOL. Opening the pull request is
 * the act that makes a row look claimed, and that act spends GraphQL: #1996's PR was never opened
 * because the shared 5,000-point pool was exhausted until 21:20:11Z. So the board goes stale precisely
 * when the pool is gone, and a detector that spent the pool would be blind in the same outage that
 * produces the defect. `git ls-remote --heads origin` spends none, and the test below pins the BINARY
 * the seam spawns rather than trusting the comment.
 */
const BRANCH_2000 = "agent/worktree-prune-unit-2000";

const SHA_2000 = "1f4e9c7a3b5d8e2016243c5f7a9b0d1e2f3a4b5c";

const LISTING = `${SHA_2000}\trefs/heads/${BRANCH_2000}\n`
  + `9999999999999999999999999999999999999999\trefs/heads/main\n`;

test("#2031: a Ready row whose branch is on origin gets its own cause, and is no longer offered fresh", () => {
  const rows = [readyRow(2000), readyRow(2001)];
  const branches = [{ branch: BRANCH_2000, head: SHA_2000, row: 2000 }];
  const orders = decide({ prs: [], readyRows: rows, rowBranches: branches });
  const mine = orders.filter((o) => o.cause === "row-branch-unshipped");
  assert.equal(mine.length, 1, "one order, for the one row origin holds a branch for");
  assert.equal(mine[0].subject, "row-2000");
  assert.ok(mine[0].prompt.includes(`git log --oneline origin/main..origin/${BRANCH_2000}`),
    "the cause NAMES the branch in the history command -- done-when 1");
  assert.ok(mine[0].prompt.includes(`git diff origin/main...origin/${BRANCH_2000}`),
    "and in the diff command: both are pasteable, and both spend no API pool");
  assert.ok(mine[0].prompt.includes(SHA_2000.slice(0, 12)),
    "and its head sha, so the reader can tell which push this is about");
  assert.deepEqual(orders.filter((o) => o.cause === "ready-row-unclaimed").map((o) => o.subject),
    ["row-2001"], "#2000 is withheld and #2001 is not");
  assert.ok(CAUSES.includes("row-branch-unshipped"),
    "it must be in CAUSES or worker-profile refuses it at run time");
});

test("#3010: a branch an OPEN PR is on gets the order that names the PR and --adopt, not 'open its pull request'", () => {
  const rows = [readyRow(2000)];
  const branches = [{ branch: BRANCH_2000, head: SHA_2000, row: 2000 }];
  const pr = { number: 2987, headRefName: BRANCH_2000, labels: [{ name: "session:worker-2000" }] };
  const orders = decide({ prs: [pr], readyRows: rows, rowBranches: branches });
  const mine = orders.filter((o) => o.cause === "row-branch-unshipped");
  assert.equal(mine.length, 1, "still ONE order: the row is not silently dropped");
  assert.ok(!/open its pull request/.test(mine[0].prompt), "the plain #2031 advice is wrong when a PR is open");
  assert.ok(!/delete the branch on `origin`/.test(mine[0].prompt), "and so is the exit that would close the PR");
  assert.ok(mine[0].prompt.includes("OPEN pull request #2987"), "it names the PR");
  assert.ok(mine[0].prompt.includes(`--branch=${BRANCH_2000}`) && mine[0].prompt.includes("--adopt=worker-2000"),
    "it names --adopt, the one route that resumes the tree, with the holder off the PR's session label");
  assert.notEqual(mine[0].causeKey, rowBranchOrders(rows, { rowBranches: branches })[0].causeKey,
    "the PR is in the key, so an order already spent for the bare branch does not suppress this one");
});

test("#3010: POSITIVE CONTROL -- a branch with NO open PR (or one on another branch) still gets #2031's order unchanged", () => {
  const rows = [readyRow(2000)];
  const branches = [{ branch: BRANCH_2000, head: SHA_2000, row: 2000 }];
  const elsewhere = { number: 7, headRefName: "agent/other-1", labels: [] };
  for (const prs of [[], [elsewhere]]) assertStillNamesTheExits(rows, branches, prs);
});

function assertStillNamesTheExits(rows: Parameters<typeof rowBranchOrders>[0], branches: NonNullable<Parameters<typeof rowBranchOrders>[1]>["rowBranches"],
  prs: NonNullable<Parameters<typeof rowBranchOrders>[1]>["openPrs"]) {
  const [order] = rowBranchOrders(rows, { rowBranches: branches, openPrs: prs });
  assert.ok(/open its pull request/.test(order.prompt), "the three exits are still named");
  assert.ok(!order.prompt.includes("--adopt"), "and --adopt is not");
  assert.equal(order.causeKey, rowBranchOrders(rows, { rowBranches: branches })[0].causeKey, "the key is #2031's");
}

test("#2031: the withheld row is SHELVED with its reason, never silently dropped", () => {
  const { offerable, blocked } = partitionUnclaimed([readyRow(2000), readyRow(2001)], [],
    { rowBranches: [{ branch: BRANCH_2000, head: SHA_2000, row: 2000 }] });
  assert.deepEqual(offerable.map((r: NumberedRow) => r.number), [2001]);
  assert.equal(blocked.length, 1, "a row that vanishes silently is the failure `blocked` already is");
  assert.ok(blocked[0].reason.includes(BRANCH_2000), "the `SHELVED row #N:` line names the branch");
  assert.ok(/NOT a claim that the work is finished/.test(blocked[0].reason),
    "it states existence and concludes nothing");
});

test("#2031: the detection makes NO `gh` call -- the pool is gone in the outage it exists for", () => {
  const calls: [string, string[]][] = [];
  const found = readRowBranches((command: string, commandArguments: string[]) => {
    calls.push([command, commandArguments]);
    return LISTING;
  });
  assert.deepEqual(calls, [["git", ["-C", HOME_CHECKOUT, "ls-remote", "--heads", "origin"]]],
    "one local git call, and `gh` is never spawned -- a detector that spent GraphQL would be blind in "
    + "the exhausted-pool outage that produces the staleness it detects");
  assert.deepEqual(found, [{ branch: BRANCH_2000, head: SHA_2000, row: 2000 }],
    "`main` is not a row branch: the trailing `-<digits>` is the whole match");
  assert.equal(GH_READS.unconditional.length, 14, "#2031 adds NO gh read -- it is a local git call");
  assert.ok(GIT_READS.unconditional.some((r: string) => r.includes("ls-remote")),
    "and the free read is COUNTED rather than left out because it is free -- `GH_READS`'s own header "
    + "records what happened last time a read went unwritten-down");
});

test("#3091: the row-branch scan asks the PROJECT's origin, so a branch only the tool repository holds shelves nothing", () => {
  const seen: string[][] = [];
  const projectOrigin = (_command: string, commandArguments: string[]) => {
    seen.push(commandArguments);
    return commandArguments[0] === "-C" && commandArguments[1] === HOME_CHECKOUT ? LISTING : `${SHA_2000.replaceAll(/./g, "f")}\trefs/heads/agent/tool-only-3064\n`;
  };
  assert.deepEqual(readRowBranches(projectOrigin),
    [{ branch: BRANCH_2000, head: SHA_2000, row: 2000 }],
    "positive control: a branch on the PROJECT's origin is still listed");
  assert.deepEqual(seen[0].slice(0, 2), ["-C", HOME_CHECKOUT], "git is pointed at the project checkout before it asks");
  const toolOnly = readRowBranches((_command: string, commandArguments: string[]) => (commandArguments[0] === "-C" ? "" : `${SHA_2000}\trefs/heads/agent/tool-only-3064\n`));
  assert.deepEqual(toolOnly, [], "a branch only the tool repository holds is not the project's, so nothing is shelved");
});

test("#3091: the worktree-stamp read has the same defect and the same remedy -- the tool's `worktree list` names the tool's trees", () => {
  const asked: string[][] = [];
  readWorktreeStamps((_command: string, commandArguments: string[]) => {
    asked.push(commandArguments);
    return "";
  });
  assert.deepEqual(asked, [["-C", HOME_CHECKOUT, "worktree", "list", "--porcelain"]]);
});

test("#2031: a refused listing is `null`, and the gate then behaves exactly as it did before", () => {
  assert.equal(readRowBranches(() => { throw new Error("fatal: could not read from remote repository"); }),
    null, "a refused read is `null`, never an empty listing");
  const rows = [readyRow(2000)];
  for (const rowBranches of [null, undefined]) {
    assert.deepEqual(decide({ prs: [], readyRows: rows, rowBranches }).map((o) => o.cause),
      ["ready-row-unclaimed"],
      "not asked and refused are the same thing here: no cause invented, and no row withheld");
  }
  assert.deepEqual(rowBranchOrders(rows, { rowBranches: null }), [], "and the emitter says nothing on its own");
});

test("#2031: a CLAIMED row is not this cause's business -- `claimed-row-amended` speaks to a holder", () => {
  const branches = [{ branch: BRANCH_2000, head: SHA_2000, row: 2000 }];
  const claimed = readyRow(2000, { labels: [{ name: "ready" }, { name: "in-progress" },
    { name: "session:worker-capture" }] });
  assert.deepEqual(rowBranchOrders([claimed], { rowBranches: branches }), [],
    "a row somebody holds is not offered as a fresh start either, so there is nothing to withhold");
  const sessionOnly = readyRow(2000, { labels: [{ name: "ready" }, { name: "session:worker-capture" }] });
  assert.deepEqual(rowBranchOrders([sessionOnly], { rowBranches: branches }), [],
    "`session:` is the label the done-when names, and it holds on its own");
});

test("#2031: the order is keyed on the SHA, so a push is a new question and a re-read is not", () => {
  const rows = [readyRow(2000)];
  const at = (head: string) => rowBranchOrders(rows, { rowBranches: [{ branch: BRANCH_2000, head, row: 2000 }] })[0];
  const first = at(SHA_2000);
  assert.equal(first.causeKey, at(SHA_2000).causeKey,
    "an unchanged branch mints the identical key on every tick and the wake ledger drops it -- this is "
    + "a JUDGMENT cause, and 'abandoned, leave it' is an answer that does not change the state");
  assert.notEqual(first.causeKey, at("0".repeat(40)).causeKey,
    "a PUSH to that branch is a different fact and must reach the owner");
  assert.ok(first.causeKey.includes(SHA_2000), "the sha is IN the key, not merely in the prompt");
});

test("#2031: it routes to the lane owner, else `product-manager` -- never to the engineer pool", () => {
  const branches = [{ branch: BRANCH_2000, head: SHA_2000, row: 2000 }];
  assert.equal(rowBranchOrders([readyRow(2000)], { rowBranches: branches })[0].session, "product-manager");
  const laned = readyRow(2000, { labels: [{ name: "ready" }, { name: "lane:ceo" }] });
  assert.equal(rowBranchOrders([laned], { rowBranches: branches })[0].session, "ceo",
    "a laned row's owner is the one who can act on it");
});

test("#2031: a branch whose trailing number is a COINCIDENCE is named as one, not asserted as work", () => {
  const order = rowBranchOrders([readyRow(2000)],
    { rowBranches: [{ branch: "release-v1-2000", head: SHA_2000, row: 2000 }] })[0];
  assert.ok(order.prompt.includes("NOT a claim that the work is finished"),
    "it must never assert the row is done -- #2031's own 'what this will NOT fix'");
  for (const exit of ["FINISHED", "ABANDONED", "COINCIDENCE"]) {
    assert.ok(order.prompt.includes(exit),
      `all three exits are offered and none is chosen -- the gate cannot tell them apart (${exit})`);
  }
});
