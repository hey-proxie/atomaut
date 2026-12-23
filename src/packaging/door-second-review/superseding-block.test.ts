
/**
 * agent-org#514: an approval may supersede the same account's standing CHANGES_REQUESTED at an equal patch, when it names the block.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { type Scenario, NEEDS_JQ, EXIT_SECOND_REVIEW, EXIT_UNDETERMINED, FIRST, AFTER_MERGE_OF_MAIN, NEW_WORK, openerAt, type Review, reviewAt, posted, runDoor } from "./second-review-fixture.ts";
import { verdictAmong } from "../../review/review-verdict.ts";

const BLOCK_ID = 4210512001;
/**
 * The standing block, with an id of the length a real review has, so a number in the body cannot meet it by chance.
 *
 * @param commit the commit the block was written at
 * @param when the time the block was submitted
 */
const blockAt = (commit: string, when = "2026-10-09T14:41:48Z"): Review => ({ ...reviewAt({ commit, state: "CHANGES_REQUESTED", when }), id: BLOCK_ID });
const NAMES_BY_ID = `Supersedes review ${BLOCK_ID}: it was read against the head commit's parent, not \`main\`.`;
/**
 * A naming line that quotes the standing review's opener. It counts only after the verdict line, so the default verdict file's own opener, which quotes the same review, does not.
 *
 * @param commit the commit the named review was written at
 */
const NAMES_BY_OPENER = (commit: string) => `Supersedes: Review of #7 at \`${commit.slice(0, 8)}\` (CHANGES_REQUESTED), which misread the diff.`;
const READ_ACCOUNT = (calls: string[]) => calls.filter((c) => c.startsWith("api user"));

function assertSameStateRefused(body: string | undefined): void {
  const { status, calls, stderr } = runDoor({ head: FIRST, reviews: [blockAt(FIRST)], verdict: "not-convinced", body });
  assert.equal(status, EXIT_SECOND_REVIEW, stderr);
  assert.deepEqual(posted(calls), [], "NOTHING was posted");
  assert.deepEqual(READ_ACCOUNT(calls), [], "a same-state repeat is refused before the account is read");
}

test("514 (1) CONTROL, same state: a CHANGES_REQUESTED over the account's own CHANGES_REQUESTED at an equal patch still refuses, naming it or not", { skip: NEEDS_JQ }, () => {
  for (const body of [undefined, NAMES_BY_ID, NAMES_BY_OPENER(FIRST)]) assertSameStateRefused(body);
});

function assertApproveSupersedes(body: string): void {
  const { status, calls, stderr } = runDoor({ head: FIRST, reviews: [blockAt(FIRST)], body });
  assert.equal(status, 0, stderr);
  assert.equal(posted(calls).length, 1, "the correction was posted once");
  assert.match(posted(calls)[0], /--approve/);
  assert.match(stderr, /superseding CHANGES_REQUESTED at 2026-10-09T14:41:48Z/, "and the door says what it superseded");
  assert.ok(calls.some((c) => c.includes("/statuses/")), "and it was attributed, as every posted review is");
  assert.deepEqual(calls.filter((c) => /dismissals/.test(c)), [], "no review was dismissed by anyone");
}

test("514 (2) POSITIVE: an APPROVE over the account's own standing CHANGES_REQUESTED at the SAME head, naming it by id or by opener, posts", { skip: NEEDS_JQ }, () => {
  for (const body of [NAMES_BY_ID, NAMES_BY_OPENER(FIRST), `${NAMES_BY_ID}\n${NAMES_BY_OPENER(FIRST)}`]) assertApproveSupersedes(body);
});

test("514 (2) POSITIVE: the same at an equal patch on ANOTHER commit (a merge of main since the block), all checks green", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({ head: AFTER_MERGE_OF_MAIN, reviews: [blockAt(FIRST)], body: NAMES_BY_OPENER(FIRST) });
  assert.equal(status, 0, stderr);
  assert.equal(posted(calls).length, 1);
  assert.equal(calls.filter((c) => c.includes("/compare/")).length, 2, "the case IS in the equal-patch population: both diffs were compared and equal");
});

function assertApprovedNotSuperseded(approved: Review, body: string | undefined): void {
  const { status, calls, stderr } = runDoor({ head: FIRST, reviews: [approved], verdict: "not-convinced", body });
  assert.equal(status, EXIT_SECOND_REVIEW, stderr);
  assert.deepEqual(posted(calls), []);
}

test("514 (3) NEGATIVE, state: a CHANGES_REQUESTED over a standing APPROVED refuses, even naming it", { skip: NEEDS_JQ }, () => {
  const approved: Review = { ...reviewAt({ commit: FIRST, state: "APPROVED", when: "2026-10-09T14:41:48Z" }), id: BLOCK_ID };
  for (const body of [undefined, NAMES_BY_ID, NAMES_BY_OPENER(FIRST)]) assertApprovedNotSuperseded(approved, body);
});

test("514 (3b) NEGATIVE, state: an APPROVE over a standing APPROVED refuses, even naming it: only a block is superseded", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({ head: FIRST, reviews: [{ ...reviewAt({ commit: FIRST, state: "APPROVED", when: "2026-10-09T14:41:48Z" }), id: BLOCK_ID }], body: NAMES_BY_ID });
  assert.equal(status, EXIT_SECOND_REVIEW, stderr);
  assert.deepEqual(posted(calls), []);
  assert.deepEqual(READ_ACCOUNT(calls), []);
});

function assertUnnamedBlockRefused(what: string, body: string | undefined): void {
  const { status, calls, stderr } = runDoor({ head: FIRST, reviews: [blockAt(FIRST)], body });
  assert.equal(status, EXIT_SECOND_REVIEW, `${what}: ${stderr}`);
  assert.deepEqual(posted(calls), [], what);
  assert.match(stderr, new RegExp(`name it on a line AFTER the verdict line: its id \\(${BLOCK_ID}\\)`), what);
  assert.deepEqual(READ_ACCOUNT(calls), [], `${what}: an unnamed block is refused before the account is read`);
}

test("514 (4) NEGATIVE, audit line: the APPROVE that does not name the block refuses, and the refusal says how to name it", { skip: NEEDS_JQ }, () => {
  const named: [string, string | undefined][] = [
    ["no naming line at all", undefined],
    ["another review's id", "Supersedes review 4210599999."],
    ["a different commit's opener", NAMES_BY_OPENER(NEW_WORK)],
    ["the id as a fragment of a longer number", `Supersedes review 9${BLOCK_ID}1.`],
  ];
  for (const [what, body] of named) assertUnnamedBlockRefused(what, body);
});

test("514 (4) the naming must be AFTER the verdict line: the standing opener quoted only in the first line does not count", { skip: NEEDS_JQ }, () => {
  const { status, calls } = runDoor({ head: FIRST, reviews: [blockAt(FIRST)],
    opener: `${openerAt(FIRST)} supersedes Review of #7 at \`${FIRST.slice(0, 8)}\` and review ${BLOCK_ID}` });
  assert.equal(status, EXIT_SECOND_REVIEW);
  assert.deepEqual(posted(calls), []);
});

test("514 (5) NEGATIVE, account: a CHANGES_REQUESTED another account posted is not this account's to supersede", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({ head: FIRST, reviews: [{ ...blockAt(FIRST), user: "someone-else" }], body: NAMES_BY_ID });
  assert.equal(status, EXIT_SECOND_REVIEW, stderr);
  assert.deepEqual(posted(calls), []);
  assert.match(stderr, /posted by someone-else, not by this account \(a11ign-bot\)/);
  assert.equal(READ_ACCOUNT(calls).length, 1);
});

test("514 (5) CONTROL: the account is a read, and one that fails is COULD-NOT-TELL (exit 4), never `yours`", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr } = runDoor({ head: FIRST, reviews: [blockAt(FIRST)], body: NAMES_BY_ID, failing: "user" });
  assert.equal(status, EXIT_UNDETERMINED, stderr);
  assert.deepEqual(posted(calls), []);
  assert.match(stderr, /could not tell whether #7 already has a review/);
});

function assertSupersededOnce(superseding: Review, verdict: Scenario["verdict"], body: string): void {
  const { status, calls, stderr } = runDoor({ head: FIRST, reviews: [blockAt(FIRST), superseding], verdict, body });
  assert.equal(status, EXIT_SECOND_REVIEW, `${verdict} ${body}: ${stderr}`);
  assert.deepEqual(posted(calls), []);
}

test("514 (6) a block is superseded ONCE: after the APPROVE posts, a second APPROVE naming either review, or a CHANGES_REQUESTED, refuses", { skip: NEEDS_JQ }, () => {
  const superseding: Review = { ...reviewAt({ commit: FIRST, state: "APPROVED", when: "2026-10-09T15:10:00Z", body: `${openerAt(FIRST)}\n\n${NAMES_BY_ID}` }), id: 4210512002 };
  for (const [verdict, body] of [
    ["convinced", NAMES_BY_ID],
    ["convinced", "Supersedes review 4210512002."],
    ["not-convinced", NAMES_BY_ID],
  ] as const) assertSupersededOnce(superseding, verdict, body);
});

test("514 (7) the door and the gate agree: once the APPROVE names the block, the gate reads the pull request as convinced, not as the block", () => {
  const head = FIRST;
  const block = { id: "r1", submittedAt: "2026-10-09T14:41:48Z", state: "CHANGES_REQUESTED", body: `${openerAt(head).replace(": convinced", ": not convinced")}\n\nbody` };
  const correction = { id: "r2", submittedAt: "2026-10-09T15:10:00Z", state: "APPROVED",
    body: `${openerAt(head)}\n\nSupersedes my not-convinced review r1 (\`Review of #7 at \\\`${head.slice(0, 8)}\\\`\`).` };
  const before = verdictAmong({ headRefOid: head, author: { login: "worker-9" }, reviews: [block] }, [head]);
  const after = verdictAmong({ headRefOid: head, author: { login: "worker-9" }, reviews: [block, correction] }, [head]);
  assert.equal(before.verdict, "not-convinced", "the block alone stands");
  assert.equal(after.verdict, "convinced", "the correction is the newest verdict at the head");
  assert.equal(after.id, "r2");
});

test("514 cost: the common paths read no account; only a named, same-state-different correction does, once", { skip: NEEDS_JQ }, () => {
  assert.deepEqual(READ_ACCOUNT(runDoor({ head: FIRST }).calls), [], "no review at all");
  assert.deepEqual(READ_ACCOUNT(runDoor({ head: NEW_WORK, reviews: [blockAt(FIRST)], body: NAMES_BY_ID }).calls), [], "a block at a DIFFERENT patch");
  assert.equal(READ_ACCOUNT(runDoor({ head: FIRST, reviews: [blockAt(FIRST)], body: NAMES_BY_ID }).calls).length, 1);
});
