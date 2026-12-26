// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/** Answers owed on closed rows and by pull requests, including those owed by a session that has ended. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { forgetActivation } from "../../plugins/active.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { ownerOfPr } from "../../work-gate/pr-orders/pr-gate-readings.ts";
import { answerOrders, withAnswerLabel, rowsOwingAnswers, readClosedAnswerRows, withoutEndedAnswerSessions, endedSessionLabels } from "../../work-gate/causes/rows-answers.ts";
import { withEndedLabels, withPrOwners } from "../../work-gate/pr-owners.ts";
import { ANSWER_PREFIX } from "../../holds/waiting-condition.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { workGateSource } from "../../lib/source-reading/work-gate-source.ts";
import { seedHost, seedWorld, noGh, RED, draft, owedRow, openPr, decide } from "./gate-builders-fixture.ts";
import type { NumberedRow } from "./index.types.ts";
import type { AnswerOrder, CauseAndKey, CauseAndSession, CauseSessionKey, EndingsScenario, OrderKey, PromptedOrder, RowsWithClosedRead, SessionAndSubject } from "./closed-and-ended-answers.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

const closedOwedRow = (n: number, session: string) => ({ number: n, state: "CLOSED",
  labels: [{ name: `${ANSWER_PREFIX}${session}` }] });

test("#2202 DONE-WHEN 3: a CLOSED row still wearing answer:<session> wakes that session, and says the row is closed", () => {
  const [order] = answerOrders([closedOwedRow(1936, "orchestrator")]) as AnswerOrder[];
  assert.deepEqual([order.session, order.cause], ["orchestrator", "answer-owed"]);
  assert.match(order.prompt, /THE ROW IS CLOSED/);
  assert.match(order.prompt, /remove its `answer:orchestrator` label/);
  const [open] = answerOrders([owedRow(1936, "orchestrator")]) as PromptedOrder[];
  assert.doesNotMatch(open.prompt, /THE ROW IS CLOSED/, "an open row is not told it is closed -- the control");
});

test("#2202: decide wakes the session for a closed row given as `answerOwed`, before every other cause", () => {
  const orders = decide({ prs: [], readyRows: [], promotableRows: [],
    answerOwed: [closedOwedRow(2034, "product-manager")] }) as CauseAndSession[];
  assert.deepEqual(orders.map((o) => [o.cause, o.session]), [["answer-owed", "product-manager"]]);
});

test("#2202: readClosedAnswerRows returns the CLOSED rows carrying the repo's own answer labels -- driven with a CLOSED row, not by the shape of an argv", () => {
  const world = seedWorld();
  world.rows.set(1936, fakeRow(world, 1936, { state: "CLOSED", labels: ["answer:orchestrator"] }));
  world.rows.set(8, fakeRow(world, 8, { state: "CLOSED", labels: ["backlog"] }));
  world.rows.set(9, fakeRow(world, 9, { labels: ["answer:ceo"] }));
  world.rows.set(10, fakeRow(world, 10, { state: "CLOSED", labels: ["answered"] }));
  const rows = readClosedAnswerRows(noGh);
  assert.deepEqual(rows?.map((r: NumberedRow) => r.number), [1936], "only the row that carries an answer: label, and only a CLOSED one");
});

test("#2202: readClosedAnswerRows refuses rather than reporting nobody owes anything, and asks nothing with no labels", () => {
  const host = seedHost();
  const world = host.rowsWorld;
  world.rows.set(1, fakeRow(world, 1, { state: "CLOSED", labels: ["answer:ceo"] }));
  world.failures.set("labelNamesWithPrefix", new Error("HTTP 502"));
  assert.equal(readClosedAnswerRows(noGh), null);
  world.failures.clear();
  (host.rows as RowsWithClosedRead).closedRowsCarryingLabels = () => null;
  assert.equal(readClosedAnswerRows(noGh), null, "a read answering something that is not the connection is a refusal, never an empty tracker, and a partial answer of \"who owes\" is not the whole list (#5050)");
  const bare = seedHost();
  bare.rows!.closedRowsCarryingLabels = () => { throw new Error("no search with no labels"); };
  assert.deepEqual(readClosedAnswerRows(noGh), [], "no answer: label exists, so nothing can owe -- and no search is made");
});

test("#2202: main feeds the closed-row read into `answerOwed` beside the open one, through the helper that SAYS a refusal", () => {
  const source = workGateSource();
  assert.match(source, /answerOwed: rowsOwingAnswers\(\{ openRows: allOpen, openPrs, closedRows: closedAnswerRows\(closedRows\) \}\)/,
    "a closed row owing an answer must reach `decide` -- the open read alone is the defect");
  assert.match(source, /closedRows: readClosedAnswerRows\(read, listWorkspaces === undefined \? null : \(\) => endedAnswerSessionTest\(agents, ended\)\),/, "the closed-row read is still made, as one of the follow-ups asked together (#3566)");
  assert.match(source, /function closedAnswerRows\(rows[^)]*\)[^{]* \{[^]*?NOTE: could not read the closed rows/,
    "a refused read is a line on stderr, never a silent empty list");
});

const ENDED_AT = Date.parse("2026-09-26T05:00:00Z");

/** Runs `withoutEndedAnswerSessions` over `rows` with `live` workspaces and `ended` evidence; returns the orders and what was said. */
const settleAnswers = (rows: unknown[], live: string[] | null, ended: Record<string, number> | Error) => {
  const said: string[] = [];
  const kept = withoutEndedAnswerSessions(rows, { agents: () => live,
    ended: () => {
      if (Error.isError(ended)) throw ended;
      return new Map(Object.entries(ended));
    },
    say: (line: string) => { said.push(line); } });
  return { orders: answerOrders(withAnswerLabel(kept)) as SessionAndSubject[], said };
};

test("#2609 DONE-WHEN 1+4: a closed row's answer: for an ENDED session (absent from herdr, teardown recorded) orders nobody, "
  + "and the line says GONE rather than busy", () => {
  const { orders, said } = settleAnswers([closedOwedRow(2116, "worker-8")], ["ceo"], { "worker-8": ENDED_AT });
  assert.deepEqual(orders, []);
  assert.equal(said.length, 1);
  assert.match(said[0], /SKIPPED answer-owed for worker-8 on closed row #2116: that session has ENDED/);
  assert.doesNotMatch(said[0], /busy/i, "names the session as gone, not as busy");
});

test("#2609 DONE-WHEN 3+4: the LIVE session's closed-row question still wakes it, even when the ledger says it ended once", () => {
  const { orders, said } = settleAnswers([closedOwedRow(1936, "worker-8")], ["worker-8"], { "worker-8": ENDED_AT });
  assert.deepEqual(orders.map((o) => o.session), ["worker-8"], "live wins: a reused label is not gone");
  assert.deepEqual(said, []);
  const standing = settleAnswers([closedOwedRow(2034, "product-manager")], ["product-manager"], {});
  assert.deepEqual(standing.orders.map((o) => o.session), ["product-manager"]);
});

test("#2609 DONE-WHEN 2+4: ABSENT IS NOT ENDED -- a session that has not started, and a herdr that does not answer, skip nothing", () => {
  const notStarted = settleAnswers([closedOwedRow(2500, "reviewer-2500")], ["ceo"], { "worker-8": ENDED_AT });
  assert.deepEqual(notStarted.orders.map((o) => o.session), ["reviewer-2500"], "absent with no teardown record keeps its order");
  const blip = settleAnswers([closedOwedRow(2116, "worker-8")], null, { "worker-8": ENDED_AT });
  assert.deepEqual(blip.orders.map((o) => o.session), ["worker-8"], "herdr silent classifies nothing");
  assert.match(blip.said.join(""), /herdr did not answer/);
  const unreadable = settleAnswers([closedOwedRow(2116, "worker-8")], ["ceo"], new Error("EACCES: permission denied"));
  assert.deepEqual(unreadable.orders.map((o) => o.session), ["worker-8"], "evidence that cannot be read drops nothing");
  assert.match(unreadable.said.join(""), /could not be read \(EACCES/);
});

test("#2609: only the ended session's label is taken off a row that carries two, and the `engineers` pool is never gone", () => {
  const row = { number: 7, state: "CLOSED", labels: [{ name: "answer:worker-8" }, { name: "answer:ceo" }, { name: "lane:any" }] };
  const { orders } = settleAnswers([row], ["ceo"], { "worker-8": ENDED_AT });
  assert.deepEqual(orders.map((o) => o.session), ["ceo"]);
  assert.deepEqual(settleAnswers([closedOwedRow(8, "engineers")], [], { engineers: ENDED_AT }).orders.map((o) => o.session), ["engineers"]);
});

/** Stands in for a read that the quiet tracker must never make. */
const boom = () => { throw new Error("must not be asked"); };

test("#2609: a quiet tracker pays nothing -- no closed row wearing an answer: label asks herdr or the ledgers at all", () => {
  const rows = [{ number: 1, state: "CLOSED", labels: [{ name: "lane:any" }] }];
  assert.equal(withoutEndedAnswerSessions(rows, { agents: boom, ended: boom, say: boom }), rows);
});

test("#2609: `endedSessionLabels` reads a teardown's record, and a label that STARTED AGAIN is not ended", () => {
  const directory = realpathSync(temporaryDirectory("a11y-ended-labels-"));
  writeFileSync(join(directory, "spare-cycles"), [JSON.stringify({ role: "worker-8", at: ENDED_AT }), "not json",
    JSON.stringify({ role: "worker-9", at: ENDED_AT })].join("\n") + "\n");
  writeFileSync(join(directory, "reviewer-endings"), `${JSON.stringify({ session: "reviewer-2401", at: at(ENDED_AT) })}\n`);
  writeFileSync(join(directory, "spare-instances.json"), JSON.stringify({ "worker-9": { spawnedAt: ENDED_AT } }));
  const ended = endedSessionLabels({ dir: directory });
  assert.deepEqual(ended.keys().toArray().toSorted(compareCodeUnits), ["reviewer-2401", "worker-8"],
    "worker-9 started at the ending's own instant (>=), so it is a later instance and is not ended");
  writeFileSync(join(directory, "spare-instances.json"), JSON.stringify({ "worker-9": { spawnedAt: ENDED_AT - 1 } }));
  assert.ok(endedSessionLabels({ dir: directory }).has("worker-9"), "THE CONTROL: a registry entry OLDER than the ending leaves it ended");
  assert.equal(endedSessionLabels({ dir: join(directory, "nowhere") }).size, 0, "no ledgers is no evidence, not an error");
  writeFileSync(join(directory, "spare-instances.json"), "{ torn");
  assert.throws(() => endedSessionLabels({ dir: directory }), "an unreadable registry is a lost reading and THROWS -- nothing is dropped on it");
});

test("#2609: `closedAnswerRows` runs the ended-session filter on what `readClosedAnswerRows` returned", () => {
  const source = workGateSource();
  assert.match(source, /function closedAnswerRows\(rows[^)]*\)[^{]* \{[^]*?return withoutEndedAnswerSessions\(rows\);/);
});

/**
 * The instant a teardown is recorded at, as the ledger text spells it.
 * @param ms the instant, in milliseconds since the epoch
 */
const at = (ms: number) => new Date(ms).toISOString();

/**
 * Runs `withPrOwners` over one PR through the same seams `main` wires, with `live` workspaces and `ended` evidence.
 * @param options the pull request, the evidence and the rows to read owners from
 * @param options.pr the pull request being owned
 * @param options.live the workspaces still live, or null when unread
 * @param options.ended the sessions that ended with their end times, or an error
 * @param options.rows the open rows to read owners from
 */
const ownerAfterEndings = ({ pr, live, ended, rows = [] }: EndingsScenario) => {
  const said: string[] = [];
  const [settled] = withPrOwners([pr], rows, { stampOf: () => null, io: { agents: () => live,
    ended: () => {
      if (Error.isError(ended)) throw ended;
      return new Map(Object.entries(ended));
    },
    say: (line: string) => { said.push(line); } } });
  return { owner: ownerOfPr(settled), said, settled };
};

const PR_55 = { number: 55, repoKey: "a11ign/agent-org", headRefName: "agent/some-branch", labels: [{ name: "session:worker-3064" }] };

test("#3093: a PR labelled for an ENDED session (absent from herdr, teardown recorded) is ordered to ceo, never to the dead seat", () => {
  const { owner, settled } = ownerAfterEndings({ pr: PR_55, live: ["ceo"], ended: { "worker-3064": ENDED_AT } });
  assert.deepEqual(owner, { session: "ceo", source: "ceo" });
  assert.equal(settled.labelEnded, true);
});

test("#3093: an ended label falls to the LOWER rungs first -- a live row owner is named, with source closing-row", () => {
  const rows = [{ number: 3064, labels: [{ name: "in-progress" }, { name: "session:worker-3070" }] }];
  const pr = { ...PR_55, closingIssuesReferences: [{ number: 3064 }] };
  assert.deepEqual(ownerAfterEndings({ pr, live: ["ceo"], ended: { "worker-3064": ENDED_AT }, rows }).owner, { session: "worker-3070", source: "closing-row" });
});

test("#3093 POSITIVE CONTROLS: a live label, an absent session with NO teardown record, a silent herdr and an unreadable ledger all KEEP the label", () => {
  const kept = { session: "worker-3064", source: "label" };
  assert.deepEqual(ownerAfterEndings({ pr: PR_55, live: ["worker-3064"], ended: { "worker-3064": ENDED_AT } }).owner, kept, "live wins: a reused label is not gone");
  assert.deepEqual(ownerAfterEndings({ pr: PR_55, live: ["ceo"], ended: { "worker-8": ENDED_AT } }).owner, kept, "absent without a record is not ended");
  const blip = ownerAfterEndings({ pr: PR_55, live: null, ended: { "worker-3064": ENDED_AT } });
  assert.deepEqual(blip.owner, kept, "herdr silent classifies nothing");
  assert.match(blip.said.join(""), /herdr did not answer/);
  const unreadable = ownerAfterEndings({ pr: PR_55, live: ["ceo"], ended: new Error("EACCES: permission denied") });
  assert.deepEqual(unreadable.owner, kept, "evidence that cannot be read classifies nothing");
  assert.match(unreadable.said.join(""), /could not be read \(EACCES/);
});

test("#3093: the `engineers` pool is never ended, and a PR with no label pays neither herdr nor the ledgers", () => {
  assert.deepEqual(ownerAfterEndings({ pr: { ...PR_55, labels: [{ name: "session:engineers" }] }, live: [], ended: { engineers: ENDED_AT } }).owner,
    { session: "engineers", source: "label" });
  const unlabelled = [{ ...PR_55, labels: [] }];
  assert.equal(withEndedLabels(unlabelled, { agents: boom, ended: boom, say: boom }), unlabelled);
});

test("#3093: a caller that names no source is not answered by this host -- withPrOwners without `io` classifies nothing", () => {
  const [pr] = withPrOwners([PR_55], [], { stampOf: () => null });
  assert.equal(pr.labelEnded, undefined);
  assert.equal(ownerOfPr(pr).source, "label");
});

test("#3093: `main` hands withPrOwners the LIVE herdr and ledger readers", () => {
  const source = workGateSource();
  assert.match(source, /withPrOwners\([^\n]*stampOf: stampLookup\(\), io: \{ agents: liveWorkspaceLabels, ended: endedSessionLabels \} \}\)/);
});

test("#3093: the order for an ended-label PR goes to ceo, and says the label names an ENDED session and asks to re-lane or close", () => {
  const [pr] = withPrOwners([{ ...draft(55, RED), isDraft: false, labels: [{ name: "session:worker-3064" }] }], [], { stampOf: () => null, io: { agents: () => ["ceo"], ended: () => new Map([["worker-3064", ENDED_AT]]) } });
  const [order] = decide({ prs: [pr], readyRows: [], ownerlessAsk: false });
  assert.equal(order.session, "ceo");
  for (const pattern of [/its `session:` label names `worker-3064`, which has ENDED/, /Re-lane it .*or close it/]) {
    assert.match(order.prompt, pattern);
  }
  assert.doesNotMatch(order.prompt, /It carries your session label/);
  const untouched = decide({ prs: [{ ...draft(55, RED), isDraft: false, labels: [{ name: "session:worker-3064" }] }], readyRows: [], ownerlessAsk: false });
  assert.equal(untouched[0].session, "worker-3064", "THE CONTROL: with the label not ended, the same PR still orders to its owner");
});

/**
 * PR #2376 as `readPrs` returns one: `isDraft` and `headRefOid` present, `state` absent (it asks `--state open`).
 * @param names label names to attach
 */
const prWithLabels = (...names: string[]) => ({ number: 2376, isDraft: false, isCrossRepository: false, headRefOid: "abc123",
  labels: names.map((name) => ({ name })) });

test("#2492 DONE-WHEN 1: a PR carrying answer:worker-tooling emits ONE order, worker-tooling/answer-owed/row-<n>, through decide", () => {
  const orders = decide({ prs: [], readyRows: [], promotableRows: [],
    answerOwed: withAnswerLabel([prWithLabels(`${ANSWER_PREFIX}worker-tooling`)]) }) as
    CauseSessionKey[];
  assert.deepEqual(orders.map((o) => [o.cause, o.session, o.causeKey]),
    [["answer-owed", "worker-tooling", "worker-tooling/answer-owed/row-2376"]]);
});

test("#2492 DONE-WHEN 2: the same PR WITHOUT the label emits none, and the same label on an ISSUE still emits exactly one", () => {
  const unlabelledPr = withAnswerLabel([prWithLabels("in-progress")]);
  assert.deepEqual(answerOrders(unlabelledPr), [],
    "the negative control: a PR owing nobody wakes nobody");
  const issue = answerOrders([owedRow(2377, "worker-tooling")]) as OrderKey[];
  assert.deepEqual(issue.map((o) => o.causeKey), ["worker-tooling/answer-owed/row-2377"],
    "an issue owing an answer is unchanged");
  const both = answerOrders([owedRow(2377, "worker-tooling"), prWithLabels(`${ANSWER_PREFIX}worker-tooling`)]) as
    OrderKey[];
  assert.deepEqual(both.map((o) => o.causeKey).toSorted(compareCodeUnits),
    ["worker-tooling/answer-owed/row-2376", "worker-tooling/answer-owed/row-2377"],
    "one number is one thing: an issue and a PR are two orders, never one each twice");
});

test("#2492 DONE-WHEN 3: the prompt says pull request for a PR and row for an issue, and a PR with no `state` reads as open", () => {
  const [pr] = answerOrders([prWithLabels(`${ANSWER_PREFIX}ceo`)]) as PromptedOrder[];
  assert.match(pr.prompt, /^#2376 IS A PULL REQUEST WAITING ON AN ANSWER FROM YOU/);
  assert.match(pr.prompt, /ANSWER ON THE PULL REQUEST, then remove its `answer:ceo` label/);
  assert.doesNotMatch(pr.prompt, /THE ROW IS CLOSED|that row's/, "a PR from `readPrs` is open, and is not called a row");
  const [row] = answerOrders([owedRow(2377, "ceo")]) as PromptedOrder[];
  assert.match(row.prompt, /^#2377 IS WAITING ON AN ANSWER FROM YOU/);
  assert.match(row.prompt, /ANSWER ON THE ROW, then remove its `answer:ceo` label/);
  assert.doesNotMatch(row.prompt, /pull request/i, "the control: an issue is never called a pull request");
});

test("#2492 DONE-WHEN 4: the PR half feeds the SAME answerOwed input, so answer-owed still orders before every other cause", () => {
  const orders = decide({ prs: [openPr(5, "")], readyRows: [], promotableRows: [],
    answerOwed: [...withAnswerLabel([owedRow(2377, "ceo")]), ...withAnswerLabel([prWithLabels(`${ANSWER_PREFIX}ceo`)])] }) as
    CauseAndKey[];
  assert.deepEqual(orders.slice(0, 2).map((o) => [o.cause, o.causeKey]),
    [["answer-owed", "ceo/answer-owed/row-2377"], ["answer-owed", "ceo/answer-owed/row-2376"]]);
});

test("#2492: rowsOwingAnswers carries a labelled PR beside the open and closed rows, and a PR without the label adds nothing", () => {
  const reads = { openRows: [owedRow(2377, "ceo")], closedRows: [closedOwedRow(1936, "orchestrator")] };
  const numbers = (openPrs: unknown[]) => (rowsOwingAnswers({ ...reads, openPrs }) as NumberedRow[]).map((r) => r.number);
  assert.deepEqual(numbers([prWithLabels(`${ANSWER_PREFIX}worker-tooling`)]), [2377, 2376, 1936]);
  assert.deepEqual(numbers([prWithLabels("in-progress")]), [2377, 1936], "the negative control: the label decides, not the PR");
  assert.deepEqual(numbers([]), [2377, 1936]);
});
