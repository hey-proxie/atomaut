// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every read is the fake code host's rows (a world of issues and pull requests held in memory); the `run` the reader takes is one that throws, and nothing reaches `gh`
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readClosedAnswerRows, withoutEndedAnswerSessions, rowsOwingAnswers, answerOrders } from "../../work-gate/causes/rows-answers.ts";
import { GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { ANSWER_PREFIX } from "../../holds/waiting-condition.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import type { FakeGitHubOptions, OwedOrder, PromptOrder, RecordedAsk, Row, SessionPromptOrder, Subject } from "./closed-pr-answer-owed.types.ts";

afterEach(() => forgetActivation());

const refusingRun = (): string => {
  throw new Error("the fake code host acts on its own state: no gh is run");
};

const issue = (number: number, state: Subject["state"], ...labels: string[]): Subject => ({ kind: "issue", number, state, labels });
const pr = (number: number, state: Subject["state"], ...labels: string[]): Subject => ({ kind: "pr", number, state, labels });

/**
 * The fake code host holding `subjects`, and a `run` that throws (nothing reaches `gh`). `calls` names every read made of the rows, in order: `label list`, `issues`, `pullRequests`. `refuse` makes one of
 * the three reads throw, as GitHub refuses one. A reader that never asks about pull requests gets no merged PR back, so the negative test fails for the defect and not for a mismatched argv.
 * @param subjects the issues and pull requests the fake holds, each with its number, state and labels
 * @param options the switches for the reads the fake refuses or answers unfiltered
 * @param options.refuse the one of the three reads to make throw, or none when empty
 * @param options.ignoreLabelSearch switches off the label filter, so the reader's local label check is tested apart from the server's
 */
function fakeGitHub(subjects: Subject[], { refuse = "", ignoreLabelSearch = false }: FakeGitHubOptions = {}) {
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  world.labelsCreated.push(...new Set(subjects.flatMap((s) => s.labels)));
  for (const subject of subjects) {
    if (subject.kind === "issue") world.rows.set(subject.number, fakeRow(world, subject.number, { title: `t${subject.number}`, state: subject.state === "OPEN" ? "OPEN" : "CLOSED", labels: subject.labels }));
    else world.pulls.set(subject.number, { number: subject.number, title: `t${subject.number}`, body: "", headRefName: `pr-${subject.number}`, labels: subject.labels, isDraft: false, armed: false, merged: subject.state === "MERGED",
      mergedAt: subject.state === "MERGED" ? "2026-10-01T00:00:00Z" : null, ...(subject.state === "CLOSED" ? { closedAt: "2026-10-01T00:00:00Z" } : {}), createdAt: "2026-09-01T00:00:00Z", comments: [] });
  }
  world.gate.closedRowsUnfiltered = ignoreLabelSearch;
  if (refuse === "label") world.failures.set("labelNamesWithPrefix", new Error("HTTP 502 on label list"));
  else if (refuse === "issue") world.failures.set("closedRowsCarryingLabels issues", new Error("HTTP 502 on issues"));
  else if (refuse === "pr") world.failures.set("closedRowsCarryingLabels pullRequests", new Error("HTTP 502 on pullRequests"));
  return withRecordedReads(host, world);
}

/**
 * Records the reads the closed answer read makes of `host`'s rows, and installs it as the process's code host. The token-less acceptance job refuses `gh`, so the run throws instead of reaching it.
 * @param host the fake code host whose reads are recorded
 * @param world the host's rows world, returned for the test to seed
 */
function withRecordedReads(host: ReturnType<typeof createFakeCodeHost>, world: ReturnType<typeof createFakeCodeHost>["rowsWorld"]) {
  const rows = host.rows!;
  const calls: string[] = [];
  const asks: RecordedAsk[] = [];
  const labels = rows.labelNamesWithPrefix;
  rows.labelNamesWithPrefix = (request) => { calls.push("label list"); return labels(request); };
  const carrying = rows.closedRowsCarryingLabels;
  rows.closedRowsCarryingLabels = (request) => { calls.push(request.kind); asks.push({ kind: request.kind, names: request.names }); return carrying(request); };
  substituteCodeHost(host);
  return { run: refusingRun, calls, asks, world };
}

const ordered = (rows: unknown[] | null) =>
  (answerOrders(rows as Row[]) as OwedOrder[])
    .map((o) => [o.session, o.discriminator]);

test("#2641 DONE-WHEN 1+2: a MERGED pull request carrying answer:ceo yields an answer-owed order for ceo, saying it is a merged PR", () => {
  const { run } = fakeGitHub([pr(2640, "MERGED", "answer:ceo", "session:worker-2636")]);
  const rows = readClosedAnswerRows(run);
  assert.deepEqual(ordered(rows), [["ceo", "2640"]]);
  const [order] = answerOrders(rows as Row[]) as PromptOrder[];
  assert.match(order.prompt, /#2640 IS A PULL REQUEST WAITING ON AN ANSWER/, "the reader looks at a pull request");
  assert.match(order.prompt, /THE PULL REQUEST IS MERGED/, "and is told it merged, not that 'a merge closed the row'");
  assert.doesNotMatch(order.prompt, /THE ROW IS CLOSED/);
});

test("#2641 DONE-WHEN 1: a pull request CLOSED UNMERGED is read too, and is told it was closed", () => {
  const { run } = fakeGitHub([pr(2500, "CLOSED", "answer:orchestrator")]);
  const [order] = answerOrders(readClosedAnswerRows(run) as Row[]) as SessionPromptOrder[];
  assert.equal(order.session, "orchestrator");
  assert.match(order.prompt, /THE PULL REQUEST IS CLOSED: it was closed while your answer was still owed/);
});

test("#2641 DONE-WHEN 1: the whole path -- a merged PR reaches `answerOwed` through the shipped `rowsOwingAnswers`", () => {
  const { run } = fakeGitHub([pr(2640, "MERGED", "answer:ceo")]);
  const closedRows = withoutEndedAnswerSessions(readClosedAnswerRows(run) as Row[],
    { agents: () => ["ceo"], ended: () => new Map(), say: () => undefined });
  assert.deepEqual(ordered(rowsOwingAnswers({ openRows: [], openPrs: [], closedRows })), [["ceo", "2640"]]);
});

test("#2641 DONE-WHEN 3a: an OPEN issue and a CLOSED issue are ordered exactly as before, beside a merged PR", () => {
  const subjects = [issue(10, "OPEN", "answer:ceo"), issue(11, "CLOSED", "answer:product-manager"),
    pr(12, "MERGED", "answer:ceo")];
  const { run } = fakeGitHub(subjects);
  const openRows = [{ number: 10, labels: [{ name: "answer:ceo" }] }];
  const closedRows = readClosedAnswerRows(run) as Row[];
  assert.deepEqual(closedRows.map((r) => r.number).toSorted((a, b) => a - b), [11, 12], "the open issue is not the closed read's -- the open read has it");
  const all = rowsOwingAnswers({ openRows, openPrs: [], closedRows });
  assert.deepEqual(ordered(all).toSorted((a, b) => compareCodeUnits(a.join(","), b.join(","))), [["ceo", "10"], ["ceo", "12"], ["product-manager", "11"]]);
  const closedIssue = (answerOrders(closedRows.filter((r) => r.number === 11)) as PromptOrder[])[0];
  assert.match(closedIssue.prompt, /THE ROW IS CLOSED: a merge closed it/, "a closed ISSUE reads as before");
  assert.match(closedIssue.prompt, /A closed row takes a comment/);
});

test("#2641 DONE-WHEN 3b: a merged PR carrying NO answer: label is NOT ordered -- the test does not pass for a reader that orders every PR", () => {
  const { run } = fakeGitHub([pr(2640, "MERGED", "session:worker-2636"), pr(2641, "MERGED", "lane:any"),
    pr(2642, "MERGED", "answer:ceo")]);
  assert.deepEqual(ordered(readClosedAnswerRows(run)), [["ceo", "2642"]], "only the labelled one");
  const sloppy = fakeGitHub([pr(2640, "MERGED", "session:worker-2636"), pr(2642, "MERGED", "answer:ceo")], { ignoreLabelSearch: true });
  assert.deepEqual((readClosedAnswerRows(sloppy.run) as Row[]).map((r) => r.number), [2642],
    "even when the search hands back every merged PR, the local filter keeps only the labelled one (`answerOrders` would drop the rest anyway, so the READ is what is asserted)");
  const nothing = fakeGitHub([pr(2640, "MERGED", "session:worker-2636"), issue(1, "CLOSED", "backlog")]);
  assert.deepEqual(readClosedAnswerRows(nothing.run), [], "no answer: label in the repo at all: nothing owes, and the list is empty, not null");
  assert.equal(nothing.calls.length, 1, "and only the label list was asked");
});

test("#472: a repository with no answer: label is 'none' (not a refusal), and a label list that is refused, garbled or not a list is still null", () => {
  const empty = fakeGitHub([issue(1, "CLOSED", "backlog")]);
  assert.deepEqual(readClosedAnswerRows(empty.run), [], "no answer: label in the repository is no labels, not a refusal");
  assert.deepEqual(empty.calls, ["label list"], "and nothing further is asked");
  const notAList = fakeGitHub([issue(1, "CLOSED", "answer:ceo")]);
  notAList.world.gate.labelListNotAList = true;
  assert.equal(readClosedAnswerRows(notAList.run), null, "a non-array is still a refusal");
  const garbled = fakeGitHub([issue(1, "CLOSED", "answer:ceo")]);
  garbled.world.failures.set("labelNamesWithPrefix", new SyntaxError("Unexpected token 'o', \"not json\" is not valid JSON"));
  assert.equal(readClosedAnswerRows(garbled.run), null, "text that does not parse is still a refusal");
  const refusedLabels = fakeGitHub([issue(1, "CLOSED", "answer:ceo")], { refuse: "label" });
  assert.equal(readClosedAnswerRows(refusedLabels.run), null, "a thrown gh is still a refusal");
  const populated = fakeGitHub([issue(7, "CLOSED", "answer:ceo")]);
  assert.deepEqual((readClosedAnswerRows(populated.run) as Row[]).map((r) => r.number), [7],
    "POSITIVE CONTROL: the same reader still returns a row when the label list is populated");
});

test("#2641: an OPEN pull request carrying the label is not this read's -- `readPrs` has it, and it would otherwise be ordered twice", () => {
  const { run } = fakeGitHub([pr(2376, "OPEN", "answer:worker-tooling"), pr(2640, "MERGED", "answer:ceo")]);
  assert.deepEqual((readClosedAnswerRows(run) as Row[]).map((r) => r.number), [2640]);
});

test("#2641 DONE-WHEN 4: a merged PR labelled for an ENDED session is not ordered, by the one function the closed issues go through", () => {
  const { run } = fakeGitHub([pr(2640, "MERGED", "answer:worker-8", "answer:ceo"), issue(2116, "CLOSED", "answer:worker-8")]);
  const said: string[] = [];
  const kept = withoutEndedAnswerSessions(readClosedAnswerRows(run) as Row[], { agents: () => ["ceo"],
    ended: () => new Map([["worker-8", Date.parse("2026-09-26T05:00:00Z")]]), say: (line: string) => { said.push(line); } });
  assert.deepEqual(ordered(kept.filter((r: Row) => r.labels.length > 0)).toSorted((a, b) => compareCodeUnits(a.join(","), b.join(","))), [["ceo", "2640"]],
    "worker-8's label is off BOTH the issue and the merged PR; ceo's on the PR still orders");
  assert.equal(said.length, 2, "one line for the closed issue and one for the merged pull request -- one classifier");
  const live = withoutEndedAnswerSessions(readClosedAnswerRows(run) as Row[], { agents: () => ["ceo", "worker-8"],
    ended: () => new Map([["worker-8", Date.parse("2026-09-26T05:00:00Z")]]), say: () => undefined });
  assert.deepEqual(ordered(live).map(([s]) => s).toSorted(compareCodeUnits), ["ceo", "worker-8", "worker-8"], "a LIVE session's question on a merged PR still wakes it");
});

test("#2641 DONE-WHEN 1: a refused read of EITHER half is `null`, never `[]` -- 'could not ask' is not 'nobody owes anything'", () => {
  const subjects = [issue(11, "CLOSED", "answer:ceo"), pr(12, "MERGED", "answer:ceo")];
  for (const refuse of ["label", "issue", "pr"] as const) {
    assert.equal(readClosedAnswerRows(fakeGitHub(subjects, { refuse }).run), null, `${refuse} refused`);
  }
  const notWhole = fakeGitHub(subjects);
  notWhole.world.gate.closedRowsNotWhole.add("pullRequests");
  assert.equal(readClosedAnswerRows(notWhole.run), null, "a PR read answering something that is not a connection is a refusal");
  const garbled = fakeGitHub(subjects);
  garbled.world.failures.set("closedRowsCarryingLabels pullRequests", new SyntaxError("Unexpected token 'o', \"not json\" is not valid JSON"));
  assert.equal(readClosedAnswerRows(garbled.run), null);
  assert.deepEqual((readClosedAnswerRows(fakeGitHub(subjects).run) as Row[]).map((r) => r.number).toSorted((a, b) => a - b), [11, 12], "POSITIVE CONTROL: the same world unbroken answers both");
});

test("#2641 DONE-WHEN 5: the reader makes ONE more read than before (three, not two), and GH_READS names it", () => {
  const { run, calls } = fakeGitHub([pr(12, "MERGED", "answer:ceo")]);
  readClosedAnswerRows(run);
  assert.deepEqual(calls, ["label list", "issues", "pullRequests"],
    "one label list shared by both reads -- NOT a second one for the pull requests -- then the closed issues and the closed pull requests, as two connection reads (#5050), in that order");
  assert.equal(GH_READS.unconditional.filter((r: string) => r.includes("readClosedAnswerRows")).length, 3,
    "the label list, the closed-issue read and the pull-request read are each named");
  assert.ok(GH_READS.unconditional.some((r: string) => r.startsWith("api graphql repository { a<n>: pullRequests(") && r.includes("readClosedAnswerRows")));
});

test("#2641 DONE-WHEN 5: the PR read asks for the same label NAMES as the issue read, one alias each (the connection's argument list is the plugin's: gate-pull-reads.test.ts)", () => {
  const { run, asks } = fakeGitHub([pr(12, "MERGED", "answer:ceo", "answer:worker-9")]);
  readClosedAnswerRows(run);
  assert.deepEqual(asks.map(({ kind }) => kind), ["issues", "pullRequests"]);
  assert.deepEqual(asks[1].names, asks[0].names, "the same label names for the two reads");
  assert.deepEqual(asks[1].names, ["answer:ceo", "answer:worker-9"], "one alias per answer label, each asked for by its exact name: no newest-N window over all merged PRs");
  assert.ok(asks[1].names.includes(`${ANSWER_PREFIX}ceo`));
});
