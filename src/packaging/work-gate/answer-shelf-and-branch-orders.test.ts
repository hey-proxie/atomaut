/** Rows shelved for an answer label, and the orders for a branch on origin that no row claims. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { readWorktreeStamps } from "../../work-gate/causes/pr-reviews.ts";
import { GH_READS, GIT_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { readRowBranches } from "../../work-gate/reads.ts";
import { answersOwed, answerOrders, withAnswerLabel } from "../../work-gate/causes/rows-answers.ts";
import { ANSWER_PREFIX } from "../../holds/waiting-condition.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import type { NumberedRow } from "./index.types.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

/**
 * A ready row that carries an `answer:` label, so no path offers it to a session while its answer is owed.
 * @param n the row's issue number
 * @param session the session the `answer:` label names as owing the answer
 */
const answerRow = (n: number, session: string) =>
  ({ number: n, labels: [{ name: "ready" }, { name: `${ANSWER_PREFIX}${session}` }] });

test("#2005 done-when 4: the answer-owed wake is UNCHANGED -- this holds the row, it does not quieten "
  + "the question", () => {
  const held = answerRow(2002, "ceo");
  assert.deepEqual(withAnswerLabel([held]).map((r: NumberedRow) => r.number), [2002]);
  assert.deepEqual(answersOwed([held]).keys().toArray(), ["ceo"]);
  const orders = answerOrders([held]);
  assert.equal(orders.length, 1, "still exactly one order, at the session that owes the answer");
  assert.deepEqual([orders[0].session, orders[0].cause, orders[0].causeKey], ["ceo", "answer-owed", "ceo/answer-owed/row-2002"]);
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
